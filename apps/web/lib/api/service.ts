/**
 * Service adapter: talks to the realtime service's REST API (docs/API.md).
 * The fictional sample archive stays visible next to real listings so the
 * marketplace is never empty in a fresh deployment; samples keep using the
 * demo adapter for purchases.
 */
import { plateFor } from "../art";
import type {
  AuthConfig,
  AuthResponse,
  BookResponse,
  CookPage as RemoteCookPage,
  Earnings,
  Feedback,
  FeedbackDigest,
  Listing,
  ListingDetail,
  Nutrition,
  Purchase,
  Recipe,
  RecipeSummary,
  Understanding,
  UserProfile,
} from "@svaad/contracts";
import { emptyLedger, type CalibrateResponse, type CookMemory } from "@svaad/contracts";
import { bi, categories, type Book, type CookPage, type PurchaseRecord, type User } from "../model";
import { samples } from "../seeds";
import { demoClient, earningsFrom } from "./demo";
import { load, save } from "./store";
import type { AuthMode, KitchenClient, SignUpInput } from "./types";

const configured = process.env.NEXT_PUBLIC_SVAAD_API_URL?.replace(/\/$/, "") || "";
const onServer = typeof window === "undefined";
/** True when the app talks to a real backend (set at build time). */
export const serviceConfigured = !!configured;
/**
 * "self" means the API shares the web app's origin: one CloudFront domain
 * serves the pages and /v1/*, so the build does not need to know its URL.
 * Requests only run in the browser, where the origin is known.
 */
export const apiUrl = configured === "self" ? (onServer ? "" : window.location.origin) : configured;
export const wsUrl =
  process.env.NEXT_PUBLIC_SVAAD_WS_URL ||
  (configured === "self" && onServer
    ? "wss://same-origin.invalid/v1/realtime" // placeholder so server and browser render alike; never dialled
    : apiUrl
      ? apiUrl.replace(/^http/, "ws") + "/v1/realtime"
      : "");

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** The same message in Hindi, when the server sent one. */
    public hi?: string,
  ) {
    super(message);
  }
}


/** Expiry of a JWT in ms, or null when the token is not a readable JWT. */
function expiresAt(jwt: string): number | null {
  try {
    const part = jwt.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const exp = JSON.parse(atob(part)).exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

const signedInUser = () => load<User | null>("user", null);

function sameSignIn(previous: User, current: User | null): current is User {
  return !!current && previous.email === current.email &&
    (previous.refreshToken ? previous.refreshToken === current.refreshToken : previous.token === current.token);
}

let renewing: { refreshToken: string; promise: Promise<boolean> } | null = null;
/** Get a new Cognito ID token with the stored refresh token. False when the sign-in can't be renewed. */
function renewSignIn(u: User): Promise<boolean> {
  const refreshToken = u.refreshToken;
  if (!refreshToken || !sameSignIn(u, signedInUser())) return Promise.resolve(false);
  if (renewing?.refreshToken === refreshToken) return renewing.promise;
  const promise = (async () => {
    try {
      const c = await config();
      if (c.mode !== "cognito" || !c.cognito) return false;
      const r = await cognito(c.cognito.region, "InitiateAuth", {
        ClientId: c.cognito.clientId,
        AuthFlow: "REFRESH_TOKEN_AUTH",
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      });
      const idToken: string | undefined = r.AuthenticationResult?.IdToken;
      const now = load<User | null>("user", null);
      // Someone signed out or switched accounts while this was in flight.
      if (!idToken || !sameSignIn(u, now)) return false;
      save("user", { ...now, token: idToken });
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    if (renewing?.promise === promise) renewing = null;
  });
  renewing = { refreshToken, promise };
  return promise;
}

/** Forget a sign-in the server no longer accepts, and tell the app. */
function expireSignIn() {
  save("user", null);
  if (!onServer) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}
export const SIGNED_OUT_EVENT = "svaad:signed-out";

/**
 * Keep the stored sign-in usable: renew a token that expires within ten
 * minutes, and sign out one that has expired and can't be renewed, so the app
 * never shows someone as signed in while the server turns them away.
 */
export async function keepSignedIn(): Promise<User | null> {
  const u = load<User | null>("user", null);
  if (!u?.token || u.demoCookId || u.token.startsWith("dev:")) return u;
  const exp = expiresAt(u.token);
  if (exp === null || exp - Date.now() > 10 * 60_000) return u;
  const renewed = await renewSignIn(u);
  const current = signedInUser();
  if (!sameSignIn(u, current) || renewed || current.token !== u.token || exp > Date.now()) return current;
  expireSignIn();
  return null;
}

const expiredError = () =>
  new ApiError(401, "session_expired", "Your sign-in has expired. Please sign in again.", "आपका साइन-इन खत्म हो गया है। कृपया फिर से साइन इन कीजिए।");

const localRecipe = (id: string) => id.startsWith("local-") || samples.some((s) => s.id === id);

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const auth = path.startsWith("/v1/auth/");
  const previous = signedInUser();
  const user = auth ? previous : await keepSignedIn();
  if (previous?.token && !sameSignIn(previous, user)) throw expiredError();
  return sendRequest<T>(path, init, user, auth);
}

async function sendRequest<T>(path: string, init: RequestInit, user: User | null, auth: boolean, retried = false): Promise<T> {
  const t = user?.token;
  const res = await fetch(apiUrl + path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(t ? { Authorization: "Bearer " + t } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401 && user && t && !auth && !t.startsWith("dev:")) {
    const current = signedInUser();
    if (sameSignIn(user, current)) {
      if (!retried && (current.token !== t || await renewSignIn(current))) {
        const renewed = signedInUser();
        if (sameSignIn(user, renewed)) return sendRequest<T>(path, init, renewed, auth, true);
      }
      const latest = signedInUser();
      if (sameSignIn(user, latest) && latest.token === current.token) expireSignIn();
    }
    throw expiredError();
  }
  if (!res.ok) {
    let code = "http_" + res.status;
    let message = `Request failed (${res.status})`;
    let hi: string | undefined;
    try {
      const body = await res.json();
      code = body?.error?.code || code;
      message = body?.error?.message || message;
      hi = typeof body?.error?.hi === "string" ? body.error.hi : undefined;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, code, message, hi);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

async function all<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page: { items: T[]; nextCursor: string | null } = await request(
      path + (cursor ? sep + "cursor=" + encodeURIComponent(cursor) : ""),
    );
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && out.length < 500);
  return out;
}


function fromRecipe(r: Recipe, listing?: Listing): Book {
  const l = r.ledger;
  const photo = l.steps.flatMap((s) => s.photos).find((p) => p.url)?.url || undefined;
  return {
    id: r.recipeId,
    ledger: l,
    ownerId: r.ownerId,
    cookId: r.ownerId,
    cookName: bi(listing?.cookName || l.cook.name || "", listing?.cookName || l.cook.name || ""),
    region: bi(l.dish.region || ""),
    category: categories[l.dish.category || ""] || bi(l.dish.category || ""),
    visibility: r.visibility,
    price: listing?.price.amountInr || 0,
    listingId: r.listingId || undefined,
    art: plateFor(l.dish.name, l.dish.category, l.ingredients.map((i) => i.name.en || i.name.hi)),
    cover: listing?.coverPhotoUrl || photo,
    cookedCount: 0,
    salesCount: listing?.salesCount || 0,
    collections: [],
    publishedAt: listing?.publishedAt,
    access: r.access,
    unlocked: true,
    remote: true,
    review: r.review,
    // A write-up takes seconds; one stuck for minutes (a restarted server) is treated as done.
    finishing: r.finishing && Date.now() - Date.parse(r.updatedAt) < 2 * 60_000,
  };
}

function fromListing(l: Listing): Book {
  const ledger = emptyLedger(l.recipeId, l.publishedAt);
  ledger.status = "complete";
  ledger.dish = {
    name: l.title,
    region: l.region,
    category: l.category,
    diet: l.diet,
    description: l.description,
    // Listings never carry the hidden suggestion tags.
    meals: [],
    tastes: [],
  };
  ledger.totalTimeMin = l.totalTimeMin;
  return {
    health: l.nutrition,
    id: l.recipeId,
    ledger,
    ownerId: l.cookId,
    cookId: l.cookId,
    cookName: bi(l.cookName),
    region: bi(l.region || ""),
    category: categories[l.category || ""] || bi(l.category || ""),
    visibility: l.visibility,
    price: l.price.amountInr,
    listingId: l.listingId,
    art: plateFor(l.title, l.category),
    cover: l.coverPhotoUrl || undefined,
    cookedCount: 0,
    salesCount: l.salesCount,
    collections: [],
    publishedAt: l.publishedAt,
    access: "viewer",
    unlocked: l.price.amountInr === 0,
    remote: true,
  };
}

function fromDetail(d: ListingDetail): Book {
  const b = fromListing(d);
  b.unlocked = d.unlocked;
  b.ledger.ingredients = d.previewIngredients.map((name, i) => ({
    id: "pi" + i,
    name,
    quantity: { amount: null, unit: null, text: "", provenance: "missing", note: null },
    prep: null,
    optional: false,
  }));
  b.ledger.steps = d.previewSteps.map((action, i) => ({
    id: "ps" + i,
    order: i + 1,
    action,
    ingredientIds: [],
    utensilIds: [],
    durationSec: null,
    durationText: null,
    durationProvenance: "missing",
    heat: null,
    sensoryCues: [],
    photos: [],
    tips: [],
    startedAt: null,
    cueAt: null,
    timedSec: null,
  }));
  return b;
}

const toPurchase = (p: Purchase): PurchaseRecord => ({
  id: p.purchaseId,
  bookId: p.recipeId,
  listingId: p.listingId,
  buyerId: p.buyerId,
  cookId: p.cookId,
  title: p.title,
  amount: p.amountInr,
  at: p.purchasedAt,
});

let authConfig: Promise<AuthConfig> | null = null;
const config = () =>
  (authConfig ||= request<AuthConfig>("/v1/auth/config").catch(
    () => ({ mode: "dev", cognito: null }) as AuthConfig,
  ));

async function cognito(region: string, action: string, body: object) {
  const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService." + action,
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) {
    if (String(data.__type || "").endsWith("UserNotConfirmedException")) throw Error("CONFIRM_EMAIL");
    throw Error(data.message || "Sign-in failed");
  }
  return data;
}

async function finish(user: User, extra?: Partial<User>): Promise<User> {
  save("user", user);
  try {
    let me = await request<UserProfile>("/v1/me");
    if (!sameSignIn(user, signedInUser())) throw expiredError();
    if (extra?.name && me.displayName !== extra.name)
      me = await request<UserProfile>("/v1/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName: extra.name }),
      });
    const current = signedInUser();
    if (!sameSignIn(user, current)) throw expiredError();
    const next: User = {
      ...current,
      ...extra,
      id: me.userId,
      name: me.displayName || user.name,
      onboarded: me.onboarded || extra?.onboarded,
    };
    save("user", next);
    return next;
  } catch (e) {
    if (sameSignIn(user, signedInUser())) save("user", null);
    throw e;
  }
}

/** Remember sign-up choices the service profile has no field for. */
const prefs = (email: string) => load<Partial<User>>("prefs." + email, {});

export const serviceClient: KitchenClient = {
  kind: "service",
  async authMode(): Promise<AuthMode> {
    return (await config()).mode;
  },
  current: demoClient.current,
  async signUp(input: SignUpInput) {
    const c = await config();
    const extra: Partial<User> = {
      role: input.role,
      lang: input.lang,
      elderName: input.elderName,
      name: input.name,
      onboarded: false,
    };
    save("prefs." + input.email.toLowerCase(), extra);
    if (c.mode === "local") {
      const r = await request<AuthResponse>("/v1/auth/signup", {
        method: "POST",
        body: JSON.stringify({
          email: input.email,
          password: input.password,
          displayName: input.name,
          language: input.lang,
        }),
      });
      return finish({ id: r.user.userId, name: r.user.displayName, email: input.email, token: r.idToken }, extra);
    }
    if (c.mode === "cognito" && c.cognito) {
      const result = await cognito(c.cognito.region, "SignUp", {
        ClientId: c.cognito.clientId,
        Username: input.email,
        Password: input.password,
        UserAttributes: [
          { Name: "email", Value: input.email },
          { Name: "name", Value: input.name },
        ],
      });
      if (!result.UserConfirmed) throw Error("CONFIRM_EMAIL");
      return this.signIn(input.email, input.password);
    }
    return this.signIn(input.email, input.password);
  },
  async signIn(email, password) {
    const c = await config();
    const extra = prefs(email.toLowerCase());
    if (c.mode === "local") {
      const r = await request<AuthResponse>("/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      return finish({ id: r.user.userId, name: r.user.displayName, email, token: r.idToken }, extra);
    }
    if (c.mode === "cognito" && c.cognito) {
      const r = await cognito(c.cognito.region, "InitiateAuth", {
        ClientId: c.cognito.clientId,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: email, PASSWORD: password },
      });
      const idToken: string | undefined = r.AuthenticationResult?.IdToken;
      if (!idToken) throw Error("Additional sign-in step required");
      return finish({ id: "", name: email, email, token: idToken, refreshToken: r.AuthenticationResult?.RefreshToken }, extra);
    }
    // dev: the server accepts dev:<id>. Keep ids stable per email.
    const id = email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cook";
    return finish({ id, name: extra.name || email.split("@")[0], email, token: "dev:" + id }, extra);
  },
  signInAsCook: demoClient.signInAsCook,
  signOut: demoClient.signOut,
  async updateProfile(patch) {
    const u = this.current();
    if (!u) throw Error("Not signed in");
    const next = { ...u, ...patch };
    if (u.token && !u.demoCookId)
      await request("/v1/me", {
        method: "PATCH",
        body: JSON.stringify({
          displayName: next.name,
          onboarded: next.onboarded,
          region: next.region || null,
          language: next.lang,
        }),
      }).catch(() => undefined);
    const current = signedInUser();
    if (!sameSignIn(u, current)) throw expiredError();
    next.token = current.token;
    next.refreshToken = current.refreshToken;
    save("user", next);
    save("prefs." + u.email.toLowerCase(), { role: next.role, elderName: next.elderName, lang: next.lang, onboarded: next.onboarded });
    return next;
  },
  async confirmEmail(email, code) {
    const c = await config();
    if (!c.cognito) return;
    await cognito(c.cognito.region, "ConfirmSignUp", {
      ClientId: c.cognito.clientId,
      Username: email,
      ConfirmationCode: code,
    });
  },
  async resendConfirmation(email) {
    const c = await config();
    if (!c.cognito) throw Error("Email verification is unavailable.");
    await cognito(c.cognito.region, "ResendConfirmationCode", { ClientId: c.cognito.clientId, Username: email });
  },
  async forgotPassword(email) {
    const c = await config();
    if (!c.cognito) throw Error("Password recovery is unavailable.");
    await cognito(c.cognito.region, "ForgotPassword", { ClientId: c.cognito.clientId, Username: email });
  },
  async resetPassword(email, code, password) {
    const c = await config();
    if (!c.cognito) throw Error("Password recovery is unavailable.");
    await cognito(c.cognito.region, "ConfirmForgotPassword", { ClientId: c.cognito.clientId, Username: email, ConfirmationCode: code, Password: password });
  },

  async listings(filter = {}) {
    const q = new URLSearchParams();
    if (filter.q) q.set("q", filter.q);
    if (filter.category) q.set("category", filter.category);
    if (filter.diet) q.set("diet", filter.diet);
    if (filter.health) q.set("health", filter.health);
    if (filter.free) q.set("free", "true");
    if (filter.sort) q.set("sort", filter.sort);
    let remote = (await all<Listing>("/v1/marketplace/listings?" + q)).map(fromListing);
    if (filter.region) remote = remote.filter((b) => b.region.en === filter.region);
    const local = await demoClient.listings(filter);
    return [...remote, ...local];
  },
  async book(id) {
    if (samples.some((s) => s.id === id) || id.startsWith("local-")) return demoClient.book(id);
    try {
      const r = await request<Recipe>("/v1/recipes/" + encodeURIComponent(id));
      let listing: Listing | undefined;
      if (r.listingId)
        listing = await request<ListingDetail>(
          "/v1/marketplace/listings/" + encodeURIComponent(r.listingId),
        );
      return fromRecipe(r, listing);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 403 && e.status !== 404)) throw e;
    }
    // Not the owner or a buyer: show the listing preview.
    const listings = await all<Listing>("/v1/marketplace/listings");
    const l = listings.find((x) => x.recipeId === id);
    if (!l) return null;
    return fromDetail(
      await request<ListingDetail>("/v1/marketplace/listings/" + encodeURIComponent(l.listingId)),
    );
  },
  async myBooks() {
    if (!this.current()?.token || this.current()?.demoCookId) return demoClient.myBooks();
    const list = await all<RecipeSummary>("/v1/recipes");
    const full = await Promise.all(
      list.map((s) => request<Recipe>("/v1/recipes/" + encodeURIComponent(s.recipeId))),
    );
    return full.filter((r): r is Recipe => !!r).map((r) => fromRecipe(r));
  },
  async saveLedger(id, ledger) {
    if (localRecipe(id)) return demoClient.saveLedger(id, ledger);
    const r = await request<Recipe>("/v1/recipes/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify({ ledger }),
    });
    return fromRecipe(r);
  },
  saveDraft: demoClient.saveDraft,
  async deleteBook(id) {
    if (id.startsWith("local-")) return demoClient.deleteBook(id);
    await request("/v1/recipes/" + encodeURIComponent(id), { method: "DELETE" });
  },
  async publish(id, opts) {
    if (id.startsWith("local-")) return demoClient.publish(id, opts);
    const current = await request<Recipe>("/v1/recipes/" + encodeURIComponent(id));
    if (current.ledger.status !== "complete")
      await request("/v1/recipes/" + encodeURIComponent(id), {
        method: "PATCH",
        body: JSON.stringify({ ledger: { ...current.ledger, status: "complete" } }),
      });
    const listing = await request<Listing>("/v1/recipes/" + encodeURIComponent(id) + "/publish", {
      method: "POST",
      body: JSON.stringify({
        visibility: opts.visibility,
        price: { amountInr: Math.round(opts.price) },
        ...(opts.description ? { description: opts.description } : {}),
      }),
    });
    return fromRecipe(await request<Recipe>("/v1/recipes/" + encodeURIComponent(id)), listing);
  },
  async buy(id) {
    const b = await this.book(id);
    if (!b) throw Error("Book not found");
    if (b.sample || !b.remote) return demoClient.buy(id);
    if (!b.listingId) throw Error("This book is not for sale");
    const u = this.current();
    if (!u?.token || u.demoCookId)
      throw new ApiError(401, "sign_in", "Sign in with your own account to buy this book.", "यह किताब खरीदने के लिए अपने खाते से साइन इन कीजिए।");
    return toPurchase(
      await request<Purchase>(
        "/v1/marketplace/listings/" + encodeURIComponent(b.listingId) + "/purchase",
        { method: "POST" },
      ),
    );
  },
  async purchases() {
    const local = await demoClient.purchases();
    if (!this.current()?.token) return local;
    const remote = await all<Purchase>("/v1/purchases");
    return [...remote.map(toPurchase), ...local];
  },
  async earnings() {
    const u = this.current();
    if (!u?.token || u.demoCookId) return demoClient.earnings();
    const e = await request<Earnings>("/v1/me/earnings");
    const books = await this.myBooks().catch(() => []);
    const view = earningsFrom(e.recentSales.map(toPurchase), books);
    return {
      ...view,
      totalInr: e.totalInr,
      payoutInr: e.payoutInr,
      salesCount: e.salesCount,
      byBook: e.byListing.map((x) => ({
        bookId: books.find((b) => b.listingId === x.listingId)?.id || x.listingId,
        title: x.title,
        sales: x.salesCount,
        total: x.totalInr,
      })),
    };
  },
  async cook(id) {
    const local = await demoClient.cook(id);
    if (local && local.cook.sample) return local;
    try {
      const r = await request<RemoteCookPage>("/v1/cooks/" + encodeURIComponent(id));
      const cook: CookPage = {
        id,
        name: bi(r.cook.displayName),
        place: bi(r.cook.region || ""),
        since: bi(""),
        story: r.cook.bio || bi(""),
        quote: bi(""),
        joinedAt: r.cook.joinedAt,
      };
      return { cook, books: r.listings.map(fromListing) };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return local;
      throw error;
    }
  },
  cooks: demoClient.cooks,
  markCooked: demoClient.markCooked,
  async leaveFeedback(id, input) {
    if (localRecipe(id)) return demoClient.leaveFeedback(id, input);
    return request<Feedback>(`/v1/recipes/${encodeURIComponent(id)}/feedback`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  async feedbackDigest(id) {
    if (localRecipe(id)) return demoClient.feedbackDigest(id);
    return request<FeedbackDigest>(`/v1/recipes/${encodeURIComponent(id)}/feedback/digest`);
  },
  async respondToFeedback(id, themeId, input) {
    if (localRecipe(id)) return demoClient.respondToFeedback(id, themeId, input);
    return request<FeedbackDigest>(`/v1/recipes/${encodeURIComponent(id)}/feedback/themes/${encodeURIComponent(themeId)}`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  async nutrition(id) {
    if (samples.some((s) => s.id === id) || id.startsWith("local-")) return demoClient.nutrition(id);
    return request<Nutrition>("/v1/recipes/" + encodeURIComponent(id) + "/nutrition").catch(() => null);
  },
  async understanding(id) {
    if (samples.some((s) => s.id === id) || id.startsWith("local-")) return demoClient.understanding(id);
    return request<Understanding>("/v1/recipes/" + encodeURIComponent(id) + "/understanding");
  },
  async pdf(id, onProgress) {
    if (samples.some((s) => s.id === id) || id.startsWith("local-")) return null;
    const path = "/v1/recipes/" + encodeURIComponent(id) + "/book";
    let r = await request<BookResponse>(path, {
      method: "POST",
      body: JSON.stringify({ language: "bilingual" }),
    });
    for (let i = 0; i < 45 && r.status === "pending"; i++) {
      onProgress?.("pending");
      await new Promise((ok) => setTimeout(ok, 1500));
      r = await request<BookResponse>(path);
    }
    if (r.status !== "ready" || !r.url) throw Error(r.error || "The PDF is not ready yet");
    return r.url;
  },
  async memory() {
    return (await request<CookMemory>("/v1/me/memory")).items;
  },
  async forgetMemory(id) {
    await request<void>("/v1/me/memory/" + encodeURIComponent(id), { method: "DELETE" });
  },
  async calibrate(unit, jpeg) {
    return request<CalibrateResponse>("/v1/me/measures/calibrate", { method: "POST", body: JSON.stringify({ unit, image: jpeg }) });
  },
};
