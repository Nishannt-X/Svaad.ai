/** REST API (see docs/API.md). Hono router mounted at /v1. */
import {
  BookRequest,
  LoginRequest,
  SignupRequest,
  type AuthConfig,
  type AuthResponse,
  CreateRecipeRequest,
  CreateFeedbackRequest,
  UpdateFeedbackThemeRequest,
  ListingQuery,
  PhotoUploadRequest,
  PublishRequest,
  RecipeLedger,
  UpdateProfileRequest,
  UpdateRecipeRequest,
  type CookProfile,
  type Earnings,
  type Listing,
  type ListingDetail,
  type Photo,
  type Purchase,
  type Recipe,
  type RecipeSummary,
  type UserProfile,
} from "@svaad/contracts";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { publicDigest } from "@svaad/contracts/feedback";
import { decideFeedback, FeedbackError, getFeedbackDigest, recordFeedback } from "../feedback";
import { registerFridge } from "./fridge";
import { registerInstamart } from "./instamart";
import { authenticate, bearer, signLocalToken, type AuthUser } from "../auth";
import { coverPhoto, ensureUser, getApp, newId, newRecipeRecord, recipeAccess, withPhotoUrls } from "../app/context";
import { requestBook } from "../book/jobs";
import { listingNutrition, refreshListing } from "../health/listing";
import { nutritionFor, pickWithModel } from "../health/service";
import { CalibrateRequest, type CalibrateResponse, type CookFact } from "@svaad/contracts";
import { actorIdFor, cookMemory, measuresFor } from "../memory/store";
import { measureFact } from "../memory/facts";
import { estimateVessel } from "../memory/measure";
import { nutritionOfLedger, summarize } from "@svaad/contracts/health";
import { understanding } from "../review/story";
import { config } from "../config";
import { applyGuardrail } from "../llm/bedrock";
import { pickStt, ttsChain } from "../voice";
import type { ListingRecord, RecipeRecord } from "../store/types";

type Env = { Variables: { user: AuthUser | null } };

class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 500,
    readonly code: string,
    message: string,
    readonly hi?: string,
  ) {
    super(message);
  }
}
const bad = (m: string) => new HttpError(400, "bad_request", m);

/**
 * Amazon Bedrock Guardrails on text the whole marketplace will read (title and
 * description): no contact details, nothing hateful or unsafe, no medical
 * claims. Off when no guardrail is configured; a guardrail outage does not
 * block publishing (the text was the cook's own, already shown to her).
 */
export async function guardPublicText(parts: string[]): Promise<void> {
  const text = parts.map((p) => p.trim()).filter(Boolean).join("\n");
  const verdict = await applyGuardrail(text, "OUTPUT").catch((e) => {
    console.error("guardrail_failed", String(e));
    return { blocked: false };
  });
  if (verdict.blocked)
    throw new HttpError(
      400,
      "guardrail_blocked",
      "This title or description can't go on the marketplace. Please remove phone numbers, emails, addresses, health claims or anything unkind, and try again.",
      "यह शीर्षक या विवरण बाज़ार में नहीं जा सकता। कृपया फ़ोन नंबर, ईमेल, पता, सेहत से जुड़े दावे या कोई भी कड़वी बात हटाकर फिर से कोशिश कीजिए।",
    );
}
const notFound = (m = "not found") => new HttpError(404, "not_found", m);

function requireUser(c: Context<Env>): AuthUser {
  const u = c.get("user");
  if (!u) throw new HttpError(401, "unauthorized", "sign in required");
  return u;
}

async function body<T>(c: Context, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }): Promise<T> {
  let raw: unknown = {};
  try {
    const text = await c.req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw bad("invalid JSON");
  }
  const p = schema.safeParse(raw);
  if (!p.success) throw bad(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return p.data;
}

const PLATFORM_SHARE = 0.2;

/** Signed-out read-aloud: at most 40 newly spoken lines per address per hour. */
const anonTts = new Map<string, number[]>();
function anonTtsAllowed(ip: string, now = Date.now()) {
  const hour = 3_600_000;
  const recent = (anonTts.get(ip) ?? []).filter((t) => now - t < hour);
  if (recent.length >= 40) return false;
  recent.push(now);
  anonTts.set(ip, recent);
  if (anonTts.size > 5000) anonTts.delete(anonTts.keys().next().value!);
  return true;
}

const readAloudCache = new Map<string, Uint8Array<ArrayBuffer>>();

/** Wrap mono 16-bit PCM chunks in a WAV header so a browser can play them. */
function toWav(chunks: Uint8Array[], rate: number): Uint8Array<ArrayBuffer> {
  const size = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(44 + size);
  const view = new DataView(out.buffer);
  const tag = (at: number, t: string) => [...t].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  tag(0, "RIFF");
  view.setUint32(4, 36 + size, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, size, true);
  let at = 44;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function toRecipe(r: RecipeRecord, access: "owner" | "buyer" | "viewer"): Promise<Recipe> {
  const { media } = getApp();
  return {
    recipeId: r.recipeId,
    ownerId: r.ownerId,
    ledger: await withPhotoUrls(media, access === "owner" ? r.ledger : {
      ...r.ledger, openQuestions: r.ledger.openQuestions.filter((q) => !q.fromBuyers),
    }),
    visibility: r.visibility,
    listingId: r.listingId,
    bookStatus: r.bookStatus,
    bookUrl: r.bookStatus === "ready" && r.bookKey ? await media.getUrl(r.bookKey) : null,
    access,
    // Only the cook sees the after-session review.
    review: access === "owner" ? (r.review ?? null) : null,
    finishing: r.finishing ?? false,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function toSummary(r: RecipeRecord): Promise<RecipeSummary> {
  const { media } = getApp();
  const cover = coverPhoto(r.ledger);
  return {
    recipeId: r.recipeId,
    ownerId: r.ownerId,
    title: r.ledger.dish.name,
    status: r.ledger.status,
    coverPhoto: cover ? { ...cover, url: await media.getUrl(cover.key).catch(() => null) } : null,
    ingredientCount: r.ledger.ingredients.length,
    stepCount: r.ledger.steps.length,
    openQuestionCount: r.ledger.openQuestions.filter((q) => q.status === "open" || q.status === "asked").length,
    visibility: r.visibility,
    listingId: r.listingId,
    bookStatus: r.bookStatus,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/**
 * Listings published before nutrition existed get their card line the first
 * time they are browsed, by name matching alone (no model), and keep it.
 */
async function backfillNutrition(items: ListingRecord[]) {
  const { store } = getApp();
  await Promise.all(
    items
      .filter((l) => l.nutrition === undefined)
      .slice(0, 50)
      .map(async (l) => {
        try {
          const r = await store.getRecipe(l.recipeId);
          l.nutrition = r ? summarize(nutritionOfLedger(r.ledger)) : null;
          await store.putListing(l);
        } catch {
          l.nutrition = null;
        }
      }),
  );
}

async function toListing(l: ListingRecord): Promise<Listing> {
  const { media } = getApp();
  const { coverPhotoKey, ...rest } = l;
  return { ...rest, nutrition: l.nutrition ?? null, coverPhotoUrl: coverPhotoKey ? await media.getUrl(coverPhotoKey).catch(() => null) : null };
}

async function cookProfile(cookId: string): Promise<CookProfile> {
  const { store, media } = getApp();
  const u = await store.getUser(cookId);
  const listings = await store.listListingsByCook(cookId);
  const sales = await store.listPurchasesByCook(cookId);
  return {
    cookId,
    displayName: u?.displayName ?? "Svaad cook",
    region: u?.region ?? null,
    bio: u?.bio ?? null,
    avatarUrl: u?.avatarKey ? await media.getUrl(u.avatarKey).catch(() => null) : null,
    recipeCount: listings.filter((l) => l.visibility === "public").length,
    totalSales: sales.length,
    joinedAt: u?.createdAt ?? new Date(0).toISOString(),
  };
}

async function loadOwned(id: string, userId: string): Promise<RecipeRecord> {
  const r = await getApp().store.getRecipe(id);
  if (!r || r.ownerId !== userId) throw notFound("recipe not found");
  return r;
}

export function restApi() {
  const api = new Hono<Env>();
  api.use("*", cors({ origin: (o) => o ?? "*", allowHeaders: ["Authorization", "Content-Type"], allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"], maxAge: 600 }));
  api.use("*", async (c, next) => {
    c.set("user", await authenticate(bearer(c.req.header("Authorization"))));
    await next();
  });
  api.onError((e, c) => {
    if (e instanceof FeedbackError) {
      const code = { 400: "bad_request", 404: "not_found", 409: "conflict", 429: "rate_limited" }[e.status];
      return c.json({ error: { code, message: e.message } }, e.status);
    }
    if (e instanceof HttpError) return c.json({ error: { code: e.code, message: e.message, ...(e.hi ? { hi: e.hi } : {}) } }, e.status);
    console.error(e);
    return c.json({ error: { code: "internal", message: "internal error" } }, 500);
  });
  api.notFound((c) => c.json({ error: { code: "not_found", message: "no such route" } }, 404));

  registerFridge(api);
  registerInstamart(api);

  api.get("/health", (c) =>
    c.json({
      ok: true,
      version: process.env.APP_VERSION ?? "dev",
      providers: { llm: config.turnModel, stt: pickStt()?.name ?? "none", tts: ttsChain().name },
    }),
  );

  // ------------------------------------------- read-aloud (walkthrough, guide, book)
  // Same voice as the live conversation. The walkthrough plays before anyone
  // signs in, so signed-out visitors may use it too, within limits, because
  // every new line costs speech credits: cached lines are free, new ones must
  // be short and are capped per address per hour. Signed-in users are not capped.
  api.post("/tts", async (c) => {
    const signedIn = config.authMode === "dev" || !!c.get("user");
    const raw = (await c.req.json().catch(() => null)) as { text?: unknown; lang?: unknown } | null;
    const text = typeof raw?.text === "string" ? raw.text.trim() : "";
    const lang = raw?.lang === "en" ? "en" : raw?.lang === "hinglish" ? "hinglish" : "hi";
    if (!text || text.length > 1000) throw bad("text must be 1 to 1000 characters");
    const key = `${lang}|${text}`;
    let wav = readAloudCache.get(key);
    if (!wav && !signedIn) {
      if (text.length > 400) return c.json({ error: { code: "auth_required", message: "sign in to hear longer text" } }, 401);
      const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
      if (!anonTtsAllowed(ip)) return c.json({ error: { code: "rate_limited", message: "too many voice requests; sign in or try later" } }, 429);
    }
    if (!wav) {
      const tts = ttsChain();
      if (tts.name === "none") return c.json({ error: { code: "tts_unavailable", message: "no speech provider" } }, 503);
      const chunks: Uint8Array[] = [];
      let rate = 24000;
      try {
        await tts.synthesize(text, lang, (chunk) => ((rate = chunk.sampleRate), chunks.push(chunk.data)), AbortSignal.timeout(15_000));
      } finally {
        tts.close?.();
      }
      if (!chunks.length) return c.json({ error: { code: "tts_failed", message: "no audio" } }, 503);
      wav = toWav(chunks, rate);
      readAloudCache.set(key, wav);
      if (readAloudCache.size > 100) readAloudCache.delete(readAloudCache.keys().next().value!);
    }
    return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
  });

  // ---------------------------------------------------------------- auth (built-in fallback)
  api.get("/auth/config", (c) => {
    const cog = config.cognitoUserPoolId && config.cognitoClientId;
    const out: AuthConfig = {
      mode: config.authMode === "dev" ? "dev" : cog && config.authMode === "cognito" ? "cognito" : "local",
      cognito: cog ? { userPoolId: config.cognitoUserPoolId!, clientId: config.cognitoClientId!, region: config.awsRegion } : null,
    };
    return c.json(out);
  });
  api.post("/auth/signup", async (c) => {
    if (!config.authSecret) throw new HttpError(404, "not_found", "built-in auth is disabled");
    const req = await body(c, SignupRequest);
    const { store } = getApp();
    const email = req.email.trim().toLowerCase();
    if (await store.getCredential(email)) throw new HttpError(409, "conflict", "an account with this email exists");
    const userId = newId("usr");
    await store.putCredential({ email, userId, passwordHash: await Bun.password.hash(req.password), createdAt: new Date().toISOString() });
    const user = await ensureUser(store, userId, { name: req.displayName });
    if (req.language) await store.putUser({ ...user, language: req.language });
    const t = signLocalToken({ userId, name: req.displayName, email });
    const out: AuthResponse = { idToken: t.token, expiresAt: t.expiresAt, user: (await store.getUser(userId))! };
    return c.json(out, 201);
  });
  api.post("/auth/login", async (c) => {
    if (!config.authSecret) throw new HttpError(404, "not_found", "built-in auth is disabled");
    const req = await body(c, LoginRequest);
    const { store } = getApp();
    const cred = await store.getCredential(req.email.trim().toLowerCase());
    if (!cred || !(await Bun.password.verify(req.password, cred.passwordHash))) throw new HttpError(401, "unauthorized", "wrong email or password");
    const user = await ensureUser(store, cred.userId);
    const t = signLocalToken({ userId: cred.userId, name: user.displayName, email: cred.email });
    const out: AuthResponse = { idToken: t.token, expiresAt: t.expiresAt, user };
    return c.json(out);
  });

  // ---------------------------------------------------------------- me
  api.get("/me", async (c) => {
    const u = requireUser(c);
    return c.json(await ensureUser(getApp().store, u.userId, { name: u.name }));
  });
  api.patch("/me", async (c) => {
    const u = requireUser(c);
    const patch = await body(c, UpdateProfileRequest);
    const { store, media } = getApp();
    const cur = await ensureUser(store, u.userId, { name: u.name });
    const next: UserProfile = { ...cur, ...patch };
    next.avatarUrl = next.avatarKey ? await media.getUrl(next.avatarKey).catch(() => null) : null;
    await store.putUser(next);
    return c.json(next);
  });

  // ---------------------------------------------------------------- recipes
  api.get("/recipes", async (c) => {
    const u = requireUser(c);
    const list = await getApp().store.listRecipesByOwner(u.userId);
    return c.json({ items: await Promise.all(list.map(toSummary)), nextCursor: null });
  });
  api.post("/recipes", async (c) => {
    const u = requireUser(c);
    const req = await body(c, CreateRecipeRequest);
    const r = newRecipeRecord(u.userId);
    if (req.title) r.ledger.dish.name = req.title;
    if (req.language) r.ledger.language = req.language;
    await getApp().store.putRecipe(r);
    return c.json(await toRecipe(r, "owner"), 201);
  });
  api.get("/recipes/:id", async (c) => {
    const user = c.get("user");
    const { store } = getApp();
    const r = await store.getRecipe(c.req.param("id"));
    if (!r) throw notFound("recipe not found");
    const access = await recipeAccess(store, r, user?.userId ?? null);
    if (!access) throw notFound("recipe not found");
    return c.json(await toRecipe(r, access));
  });
  api.post("/recipes/:id/feedback", async (c) => {
    const user = requireUser(c);
    const { store } = getApp();
    const r = await store.getRecipe(c.req.param("id"));
    if (!r || !(await recipeAccess(store, r, user.userId))) throw notFound("recipe not found");
    const input = await body(c, CreateFeedbackRequest);
    const result = await recordFeedback(store, r.ledger, user.userId, input);
    return c.json(result.feedback, result.created ? 201 : 200);
  });
  api.get("/recipes/:id/feedback/digest", async (c) => {
    const r = await loadOwned(c.req.param("id"), requireUser(c).userId);
    return c.json(publicDigest(await getFeedbackDigest(getApp().store, r.ledger)));
  });
  api.post("/recipes/:id/feedback/themes/:themeId", async (c) => {
    const r = await loadOwned(c.req.param("id"), requireUser(c).userId);
    const input = await body(c, UpdateFeedbackThemeRequest);
    const { store, media } = getApp();
    const { recipe, digest } = await decideFeedback(store, r, c.req.param("themeId"), input);
    if (recipe.listingId && input.status === "answered" && r.ledger.version !== recipe.ledger.version) {
      void measuresFor(store, r.ownerId).then((m) => refreshListing(store, media, recipe.recipeId, recipe.ledger, recipe.listingId, m));
    }
    return c.json(publicDigest(digest));
  });
  api.get("/recipes/:id/nutrition", async (c) => {
    const user = c.get("user");
    const { store, media } = getApp();
    const r = await store.getRecipe(c.req.param("id"));
    if (!r) throw notFound("recipe not found");
    const access = await recipeAccess(store, r, user?.userId ?? null);
    if (!access) throw notFound("recipe not found");
    return c.json(await nutritionFor(media, r.recipeId, r.ledger, pickWithModel, await measuresFor(store, r.ownerId)));
  });
  api.get("/recipes/:id/understanding", async (c) => {
    const u = requireUser(c);
    const r = await loadOwned(c.req.param("id"), u.userId);
    return c.json(await understanding(getApp().media, r));
  });
  api.patch("/recipes/:id", async (c) => {
    const u = requireUser(c);
    const { ledger } = await body(c, UpdateRecipeRequest);
    const r = await loadOwned(c.req.param("id"), u.userId);
    if (ledger.version !== r.ledger.version) throw new HttpError(409, "conflict", `ledger version ${ledger.version} is stale (current ${r.ledger.version})`);
    const now = new Date().toISOString();
    // The client never sees the hidden suggestion tags, so keep the stored ones.
    const dish = { ...ledger.dish, meals: r.ledger.dish.meals, tastes: r.ledger.dish.tastes };
    r.ledger = RecipeLedger.parse({ ...ledger, dish, id: r.recipeId, version: r.ledger.version + 1, updatedAt: now });
    r.updatedAt = now;
    await getApp().store.putRecipe(r);
    // The card of a published recipe follows its edits.
    if (r.listingId) void measuresFor(getApp().store, r.ownerId).then((m) => refreshListing(getApp().store, getApp().media, r.recipeId, r.ledger, r.listingId, m));
    return c.json(await toRecipe(r, "owner"));
  });
  api.delete("/recipes/:id", async (c) => {
    const u = requireUser(c);
    const r = await loadOwned(c.req.param("id"), u.userId);
    const { store } = getApp();
    if (r.listingId) await store.deleteListing(r.listingId);
    await store.deleteRecipe(r.recipeId);
    return c.body(null, 204);
  });

  // ---------------------------------------------------------------- photos
  api.post("/recipes/:id/photos/upload-url", async (c) => {
    const u = requireUser(c);
    const req = await body(c, PhotoUploadRequest);
    const r = await loadOwned(c.req.param("id"), u.userId);
    const { store, media } = getApp();
    const ext = req.contentType === "image/png" ? "png" : req.contentType === "image/webp" ? "webp" : "jpg";
    const photoId = newId("ph");
    const key = `recipes/${r.recipeId}/photos/${photoId}.${ext}`;
    const stepId = req.stepId && r.ledger.steps.some((s) => s.id === req.stepId) ? req.stepId : (r.ledger.steps.at(-1)?.id ?? null);
    const photo: Photo = { id: photoId, key, url: null, stepId, caption: req.caption ?? null, source: "upload", takenAt: new Date().toISOString() };
    const step = r.ledger.steps.find((s) => s.id === stepId);
    if (step) {
      step.photos.push(photo);
      r.ledger.version += 1;
      r.ledger.updatedAt = photo.takenAt;
      r.updatedAt = photo.takenAt;
      await store.putRecipe(r);
    }
    const up = await media.getUploadUrl(key, req.contentType);
    return c.json({ photo: { ...photo, url: await media.getUrl(key) }, uploadUrl: up.url, headers: up.headers });
  });

  // ---------------------------------------------------------------- book
  api.post("/recipes/:id/book", async (c) => {
    const user = requireUser(c);
    const req = await body(c, BookRequest);
    const { store } = getApp();
    const r = await store.getRecipe(c.req.param("id"));
    if (!r) throw notFound("recipe not found");
    const access = await recipeAccess(store, r, user.userId);
    if (access !== "owner" && access !== "buyer") throw notFound("recipe not found");
    r.bookStatus = "pending";
    r.bookError = null;
    await store.putRecipe(r);
    await requestBook(r.recipeId, req.language);
    return c.json({ status: "pending", url: null, previewUrl: null, generatedAt: null, error: null }, 202);
  });
  api.get("/recipes/:id/book", async (c) => {
    const user = requireUser(c);
    const { store, media } = getApp();
    const r = await store.getRecipe(c.req.param("id"));
    if (!r) throw notFound("recipe not found");
    const access = await recipeAccess(store, r, user.userId);
    if (!access) throw notFound("recipe not found");
    const ready = r.bookStatus === "ready" && r.bookKey;
    return c.json({
      status: r.bookStatus,
      url: ready ? await media.getUrl(r.bookKey!) : null,
      previewUrl: ready ? await media.getUrl(r.bookKey!.replace(/\.pdf$/, ".html")) : null,
      generatedAt: r.bookGeneratedAt,
      error: r.bookError,
    });
  });

  // ---------------------------------------------------------------- publish & marketplace
  api.post("/recipes/:id/publish", async (c) => {
    const u = requireUser(c);
    const req = await body(c, PublishRequest);
    const r = await loadOwned(c.req.param("id"), u.userId);
    const { store } = getApp();
    if (!r.ledger.dish.name.en && !r.ledger.dish.name.hi) throw bad("the recipe needs a dish name before publishing");
    await guardPublicText([r.ledger.dish.name.en, r.ledger.dish.name.hi, req.description?.en ?? r.ledger.dish.description?.en ?? "", req.description?.hi ?? r.ledger.dish.description?.hi ?? ""]);
    const profile = await ensureUser(store, u.userId, { name: u.name });
    const now = new Date().toISOString();
    const existing = r.listingId ? await store.getListing(r.listingId) : null;
    const listing: ListingRecord = {
      listingId: existing?.listingId ?? newId("lst"),
      recipeId: r.recipeId,
      cookId: u.userId,
      cookName: r.ledger.cook.mode === "named" && r.ledger.cook.name ? r.ledger.cook.name : profile.displayName,
      title: r.ledger.dish.name,
      description: req.description ?? r.ledger.dish.description ?? null,
      region: r.ledger.dish.region,
      category: r.ledger.dish.category,
      diet: r.ledger.dish.diet,
      coverPhotoKey: coverPhoto(r.ledger)?.key ?? null,
      price: req.price,
      visibility: req.visibility,
      ingredientCount: r.ledger.ingredients.length,
      stepCount: r.ledger.steps.length,
      totalTimeMin: r.ledger.totalTimeMin,
      salesCount: existing?.salesCount ?? 0,
      publishedAt: existing?.publishedAt ?? now,
      nutrition: await listingNutrition(getApp().media, r.recipeId, r.ledger, 8000, await measuresFor(getApp().store, r.ownerId)),
    };
    await store.putListing(listing);
    r.listingId = listing.listingId;
    r.visibility = req.visibility;
    r.updatedAt = now;
    await store.putRecipe(r);
    return c.json(await toListing(listing));
  });

  api.get("/marketplace/listings", async (c) => {
    const q = ListingQuery.safeParse(c.req.query());
    if (!q.success) throw bad(q.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const f = q.data;
    let items = await getApp().store.listPublicListings();
    await backfillNutrition(items);
    if (f.health) items = items.filter((l) => l.nutrition?.tags.includes(f.health!));
    if (f.q) {
      const needle = f.q.toLowerCase();
      items = items.filter((l) => [l.title.en, l.title.hi, l.cookName, l.region ?? "", l.category ?? "", l.description?.en ?? "", l.description?.hi ?? ""].some((s) => s.toLowerCase().includes(needle)));
    }
    if (f.region) items = items.filter((l) => (l.region ?? "").toLowerCase() === f.region!.toLowerCase());
    if (f.category) items = items.filter((l) => l.category === f.category);
    if (f.diet) items = items.filter((l) => l.diet === f.diet);
    if (f.free != null) items = items.filter((l) => (l.price.amountInr === 0) === f.free);
    const sorters: Record<string, (a: ListingRecord, b: ListingRecord) => number> = {
      new: (a, b) => b.publishedAt.localeCompare(a.publishedAt),
      popular: (a, b) => b.salesCount - a.salesCount,
      price_asc: (a, b) => a.price.amountInr - b.price.amountInr,
      price_desc: (a, b) => b.price.amountInr - a.price.amountInr,
    };
    items.sort(sorters[f.sort]);
    const start = f.cursor ? Number(f.cursor) || 0 : 0;
    const page = items.slice(start, start + f.limit);
    return c.json({ items: await Promise.all(page.map(toListing)), nextCursor: start + f.limit < items.length ? String(start + f.limit) : null });
  });

  api.get("/marketplace/listings/:listingId", async (c) => {
    const user = c.get("user");
    const { store } = getApp();
    const l = await store.getListing(c.req.param("listingId"));
    if (!l || l.visibility === "private") {
      if (!l || l.cookId !== user?.userId) throw notFound("listing not found");
    }
    const r = await store.getRecipe(l.recipeId);
    const unlocked = !!user && (l.cookId === user.userId || l.price.amountInr === 0 || !!(await store.getPurchase(user.userId, l.listingId)));
    const detail: ListingDetail = {
      ...(await toListing(l)),
      cook: await cookProfile(l.cookId),
      previewIngredients: r?.ledger.ingredients.map((i) => i.name) ?? [],
      previewSteps: r?.ledger.steps.slice(0, 1).map((s) => s.action) ?? [],
      unlocked: unlocked || l.price.amountInr === 0,
    };
    return c.json(detail);
  });

  api.post("/marketplace/listings/:listingId/purchase", async (c) => {
    const u = requireUser(c);
    const { store } = getApp();
    const l = await store.getListing(c.req.param("listingId"));
    if (!l || l.visibility === "private") throw notFound("listing not found");
    if (l.cookId === u.userId) throw bad("you own this recipe");
    const prior = await store.getPurchase(u.userId, l.listingId);
    if (prior) return c.json(prior);
    const p: Purchase = {
      purchaseId: newId("pur"),
      listingId: l.listingId,
      recipeId: l.recipeId,
      buyerId: u.userId,
      cookId: l.cookId,
      title: l.title,
      amountInr: l.price.amountInr,
      demo: true,
      purchasedAt: new Date().toISOString(),
    };
    await ensureUser(store, u.userId, { name: u.name });
    // Conditional write: a double tap or two tabs create one purchase, one sale.
    if (!(await store.putPurchase(p))) return c.json((await store.getPurchase(u.userId, l.listingId))!);
    const fresh = (await store.getListing(l.listingId)) ?? l;
    await store.putListing({ ...fresh, salesCount: fresh.salesCount + 1 });
    return c.json(p, 201);
  });

  api.get("/cooks/:cookId", async (c) => {
    const cookId = c.req.param("cookId");
    const { store } = getApp();
    const listings = (await store.listListingsByCook(cookId)).filter((l) => l.visibility === "public");
    const u = await store.getUser(cookId);
    if (!u && !listings.length) throw notFound("cook not found");
    return c.json({ cook: await cookProfile(cookId), listings: await Promise.all(listings.map(toListing)) });
  });

  api.get("/purchases", async (c) => {
    const u = requireUser(c);
    return c.json({ items: await getApp().store.listPurchasesByBuyer(u.userId), nextCursor: null });
  });

  api.get("/me/earnings", async (c) => {
    const u = requireUser(c);
    const sales = await getApp().store.listPurchasesByCook(u.userId);
    const by = new Map<string, Earnings["byListing"][number]>();
    for (const s of sales) {
      const e = by.get(s.listingId) ?? { listingId: s.listingId, title: s.title, salesCount: 0, totalInr: 0 };
      e.salesCount += 1;
      e.totalInr += s.amountInr;
      by.set(s.listingId, e);
    }
    const totalInr = sales.reduce((a, s) => a + s.amountInr, 0);
    const out: Earnings = {
      totalInr,
      salesCount: sales.length,
      payoutInr: Math.round(totalInr * (1 - PLATFORM_SHARE)),
      byListing: [...by.values()].sort((a, b) => b.totalInr - a.totalInr),
      recentSales: sales.slice(0, 20),
    };
    return c.json(out);
  });

  // ---------------------------------------------------------------- cook memory (what Svaad remembers about me)
  const withFrameUrl = async (f: CookFact): Promise<CookFact> =>
    f.source.frameKey ? { ...f, source: { ...f.source, frameUrl: await getApp().media.getUrl(f.source.frameKey).catch(() => null) } } : f;

  api.get("/me/memory", async (c) => {
    const u = requireUser(c);
    const facts = await cookMemory(getApp().store).list(u.userId);
    return c.json({ items: await Promise.all(facts.map(withFrameUrl)) });
  });
  api.delete("/me/memory/:id", async (c) => {
    const u = requireUser(c);
    // Scoped to the signed-in cook: another cook's fact id is simply not found.
    if (!(await cookMemory(getApp().store).forget(u.userId, c.req.param("id")))) throw notFound("fact not found");
    return c.body(null, 204);
  });
  api.post("/me/measures/calibrate", async (c) => {
    const u = requireUser(c);
    const { unit, image } = await body(c, CalibrateRequest);
    const bytes = Uint8Array.from(Buffer.from(image, "base64"));
    if (bytes.length < 100 || bytes.length > 2_000_000) throw bad("image must be a JPEG under 2 MB");
    const res = await estimateVessel(bytes, unit);
    if (!res.ok) return c.json({ ok: false, reason: res.reason, message: res.message } satisfies CalibrateResponse);
    const { media, store } = getApp();
    let frameKey: string | null = `cooks/${actorIdFor(u.userId)}/measures/${newId("frm")}.jpg`;
    await media.put(frameKey, bytes, "image/jpeg").catch(() => (frameKey = null));
    const fact = measureFact(unit, res.estimate.ml, "camera", { sessionId: null, t: null, words: "", frameKey });
    const all = await cookMemory(store).remember(u.userId, [fact]);
    const saved = all.find((f) => f.kind === "measure" && f.value?.unit === unit) ?? fact;
    return c.json({ ok: true, estimate: res.estimate, fact: await withFrameUrl(saved) } satisfies CalibrateResponse);
  });

  // ---------------------------------------------------------------- local media (dev only)
  api.get("/media/*", async (c) => {
    // Unauthenticated local disk: only for AUTH_MODE=dev without a bucket.
    if (config.mediaBucket || config.authMode !== "dev") throw notFound();
    const key = c.req.path.replace(/^(\/v1)?\/media\//, "");
    const bytes = await getApp().media.get(key);
    if (!bytes) throw notFound();
    const type = key.endsWith(".pdf") ? "application/pdf" : key.endsWith(".html") ? "text/html; charset=utf-8" : key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg";
    return c.body(bytes as unknown as ArrayBuffer, 200, { "Content-Type": type, "Cache-Control": "private, max-age=300" });
  });
  api.put("/media/*", async (c) => {
    // Unauthenticated local disk: only for AUTH_MODE=dev without a bucket.
    if (config.mediaBucket || config.authMode !== "dev") throw notFound();
    const key = c.req.path.replace(/^(\/v1)?\/media\//, "");
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > 8_000_000) throw bad("file too large");
    await getApp().media.put(key, bytes, c.req.header("Content-Type") ?? "application/octet-stream");
    return c.body(null, 200);
  });

  return api;
}
