/** Shared app services (store, media, providers) and recipe helpers. */
import { emptyLedger, type Photo, type RecipeLedger, type UserProfile } from "@svaad/contracts";
import { join } from "node:path";
import { config } from "../config";
import { DynamoStore } from "../store/dynamo";
import { makeMedia, type MediaStore } from "../store/media";
import { MemoryStore } from "../store/memory";
import { S3Store } from "../store/s3";
import type { RecipeRecord, Store } from "../store/types";

export interface App {
  store: Store;
  media: MediaStore;
}

let app: App | null = null;
export function getApp(): App {
  app ??= {
    store:
      config.store === "dynamo"
        ? new DynamoStore(config.tablePrefix!, config.awsRegion)
        : config.store === "s3"
          ? new S3Store(config.dataBucket!, config.awsRegion, `data/${config.stage}`)
          : new MemoryStore(process.env.MEMORY_STORE_FILE ?? join(import.meta.dir, "../../.data/store.json")),
    media: makeMedia(),
  };
  return app;
}
export function setApp(a: App) {
  app = a;
}

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

export function newRecipeRecord(ownerId: string, now = new Date().toISOString()): RecipeRecord {
  const recipeId = newId("rec");
  const ledger = emptyLedger(recipeId, now);
  ledger.cook.userId = ownerId;
  return {
    recipeId,
    ownerId,
    ledger,
    visibility: "private",
    listingId: null,
    bookStatus: "none",
    bookKey: null,
    bookError: null,
    bookGeneratedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function ensureUser(store: Store, userId: string, hint?: { name?: string }): Promise<UserProfile> {
  const u = await store.getUser(userId);
  if (u) return u;
  const profile: UserProfile = {
    userId,
    displayName: hint?.name ?? "Svaad cook",
    addressAs: null,
    language: "hinglish",
    region: null,
    bio: null,
    avatarKey: null,
    avatarUrl: null,
    onboarded: false,
    createdAt: new Date().toISOString(),
  };
  await store.putUser(profile);
  return profile;
}

export type Access = "owner" | "buyer" | "viewer" | null;

/** Who may read a recipe: owner, a buyer, or anyone if it is public/unlisted and free. */
export async function recipeAccess(store: Store, r: RecipeRecord, userId: string | null): Promise<Access> {
  if (userId && r.ownerId === userId) return "owner";
  if (r.listingId) {
    const listing = await store.getListing(r.listingId);
    if (userId && listing && (await store.getPurchase(userId, listing.listingId))) return "buyer";
    if (listing && listing.visibility !== "private" && listing.price.amountInr === 0) return "viewer";
  }
  return null;
}

/**
 * The ledger as a client receives it: a copy with presigned URLs for every
 * photo. Every ledger sent over HTTP or the WebSocket goes through here, so it
 * also blanks the hidden suggestion tags (dish.meals, dish.tastes), which only
 * the fridge matcher reads.
 */
export async function withPhotoUrls(media: MediaStore, ledger: RecipeLedger): Promise<RecipeLedger> {
  const l = structuredClone(ledger);
  l.dish = { ...l.dish, meals: [], tastes: [] };
  const sign = async (p: Photo) => {
    p.url = await media.getUrl(p.key).catch(() => null);
    if (p.clipKey) p.clipUrl = await media.getUrl(p.clipKey).catch(() => null);
  };
  // Pictures that values were seen in, for "where did this come from?".
  const signEvidence = async (e: { frameKey: string | null; frameUrl?: string | null } | null | undefined) => {
    if (e?.frameKey) e.frameUrl = await media.getUrl(e.frameKey).catch(() => null);
  };
  await Promise.all([
    ...l.steps.flatMap((s) => s.photos.map(sign)),
    ...l.ingredients.map((i) => signEvidence(i.quantity.evidence)),
    ...l.steps.map((s) => signEvidence(s.evidence)),
  ]);
  return l;
}

export function coverPhoto(ledger: RecipeLedger): Photo | null {
  for (let i = ledger.steps.length - 1; i >= 0; i--) {
    const ps = ledger.steps[i]!.photos;
    if (ps.length) return ps[ps.length - 1]!;
  }
  return null;
}
