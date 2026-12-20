/**
 * S3-backed store: each record is a JSON object, with small index objects for
 * the list queries. Meant for a single service instance (write-through cache
 * in memory). Used when DynamoDB is not available in the account.
 *
 * Layout under `${prefix}/`:
 *   users/{userId}.json, credentials/{email}.json, recipes/{recipeId}.json,
 *   sessions/{sessionId}.json, listings/{listingId}.json,
 *   purchases/{buyerId}/{listingId}.json, memory/{userId}.json (cook facts)
 *   idx/recipes-by-owner/{ownerId}/{recipeId}
 *   idx/listings-by-cook/{cookId}/{listingId}
 *   idx/purchases-by-cook/{cookId}/{buyerId}__{listingId}
 */
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { CookFact, Purchase, UserProfile } from "@svaad/contracts";
import type { Credential, FeedbackRecord, InstamartLink, ListingRecord, RecipeRecord, SessionRecord, Store } from "./types";

const enc = (s: string) => encodeURIComponent(s);

export class S3Store implements Store {
  private readonly s3: S3Client;
  private readonly cache = new Map<string, unknown>();

  constructor(
    private readonly bucket: string,
    region: string,
    private readonly prefix = "data",
  ) {
    this.s3 = new S3Client({ region });
  }

  private k(path: string) {
    return `${this.prefix}/${path}`;
  }

  private async getJson<T>(path: string): Promise<T | null> {
    const key = this.k(path);
    if (this.cache.has(key)) return structuredClone(this.cache.get(key) as T);
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const v = JSON.parse(await r.Body!.transformToString()) as T;
      this.cache.set(key, v);
      return structuredClone(v);
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }

  private async putJson(path: string, v: unknown) {
    const key = this.k(path);
    this.cache.set(key, structuredClone(v));
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: JSON.stringify(v), ContentType: "application/json" }));
  }

  private async del(path: string) {
    const key = this.k(path);
    this.cache.delete(key);
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  private async list(path: string): Promise<string[]> {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.k(path), ContinuationToken: token }));
      for (const o of r.Contents ?? []) if (o.Key) out.push(o.Key.slice(this.k(path).length));
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token && out.length < 2000);
    return out;
  }

  getCredential(email: string) {
    return this.getJson<Credential>(`credentials/${enc(email)}.json`);
  }
  putCredential(c: Credential) {
    return this.putJson(`credentials/${enc(c.email)}.json`, c);
  }
  getUser(userId: string) {
    return this.getJson<UserProfile>(`users/${enc(userId)}.json`);
  }
  putUser(u: UserProfile) {
    return this.putJson(`users/${enc(u.userId)}.json`, u);
  }
  getRecipe(recipeId: string) {
    return this.getJson<RecipeRecord>(`recipes/${enc(recipeId)}.json`);
  }
  async putRecipe(r: RecipeRecord) {
    await this.putJson(`recipes/${enc(r.recipeId)}.json`, r);
    const idx = `idx/recipes-by-owner/${enc(r.ownerId)}/${enc(r.recipeId)}`;
    if (!this.cache.has(this.k(idx))) await this.putJson(idx, 1);
  }
  async deleteRecipe(recipeId: string) {
    const r = await this.getRecipe(recipeId);
    await this.del(`feedback/${enc(recipeId)}.json`);
    await this.del(`recipes/${enc(recipeId)}.json`);
    if (r) await this.del(`idx/recipes-by-owner/${enc(r.ownerId)}/${enc(recipeId)}`);
  }
  async listRecipesByOwner(ownerId: string) {
    const ids = await this.list(`idx/recipes-by-owner/${enc(ownerId)}/`);
    const recs = (await Promise.all(ids.map((id) => this.getRecipe(decodeURIComponent(id))))).filter((r): r is RecipeRecord => !!r);
    return recs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  putSession(s: SessionRecord) {
    return this.putJson(`sessions/${enc(s.sessionId)}.json`, s);
  }
  getListing(listingId: string) {
    return this.getJson<ListingRecord>(`listings/${enc(listingId)}.json`);
  }
  async putListing(l: ListingRecord) {
    await this.putJson(`listings/${enc(l.listingId)}.json`, l);
    const idx = `idx/listings-by-cook/${enc(l.cookId)}/${enc(l.listingId)}`;
    if (!this.cache.has(this.k(idx))) await this.putJson(idx, 1);
  }
  async deleteListing(listingId: string) {
    const l = await this.getListing(listingId);
    await this.del(`listings/${enc(listingId)}.json`);
    if (l) await this.del(`idx/listings-by-cook/${enc(l.cookId)}/${enc(listingId)}`);
  }
  async listPublicListings() {
    const files = await this.list("listings/");
    const all = await Promise.all(files.map((f) => this.getJson<ListingRecord>(`listings/${f}`)));
    return all.filter((l): l is ListingRecord => !!l && l.visibility === "public");
  }
  async listListingsByCook(cookId: string) {
    const ids = await this.list(`idx/listings-by-cook/${enc(cookId)}/`);
    return (await Promise.all(ids.map((id) => this.getListing(decodeURIComponent(id))))).filter((l): l is ListingRecord => !!l);
  }
  getPurchase(buyerId: string, listingId: string) {
    return this.getJson<Purchase>(`purchases/${enc(buyerId)}/${enc(listingId)}.json`);
  }
  async putPurchase(p: Purchase) {
    // Single-instance fallback store: check, then write (no conditional put).
    if (await this.getPurchase(p.buyerId, p.listingId)) return false;
    await this.putJson(`purchases/${enc(p.buyerId)}/${enc(p.listingId)}.json`, p);
    await this.putJson(`idx/purchases-by-cook/${enc(p.cookId)}/${enc(p.buyerId)}__${enc(p.listingId)}`, 1);
    return true;
  }
  async listPurchasesByBuyer(buyerId: string) {
    const files = await this.list(`purchases/${enc(buyerId)}/`);
    const all = (await Promise.all(files.map((f) => this.getJson<Purchase>(`purchases/${enc(buyerId)}/${f}`)))).filter((p): p is Purchase => !!p);
    return all.sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
  }
  async listPurchasesByCook(cookId: string) {
    const ids = await this.list(`idx/purchases-by-cook/${enc(cookId)}/`);
    const all = (
      await Promise.all(
        ids.map((id) => {
          const [b, l] = id.split("__");
          return this.getJson<Purchase>(`purchases/${b}/${l}.json`);
        }),
      )
    ).filter((p): p is Purchase => !!p);
    return all.sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
  }
  async getCookFacts(userId: string) {
    return (await this.getJson<CookFact[]>(`memory/${enc(userId)}.json`)) ?? [];
  }
  putCookFacts(userId: string, facts: CookFact[]) {
    return this.putJson(`memory/${enc(userId)}.json`, facts);
  }

  getInstamartLink(userId: string) {
    return this.getJson<InstamartLink>(`swiggy/${enc(userId)}.json`);
  }
  putInstamartLink(userId: string, link: InstamartLink) {
    return this.putJson(`swiggy/${enc(userId)}.json`, link);
  }
  deleteInstamartLink(userId: string) {
    return this.del(`swiggy/${enc(userId)}.json`);
  }

  async listFeedback(recipeId: string) {
    return (await this.getJson<FeedbackRecord[]>(`feedback/${enc(recipeId)}.json`)) ?? [];
  }
  async putFeedback(record: FeedbackRecord) {
    // This store runs on a single instance. The service serializes writes by recipe.
    const rows = await this.listFeedback(record.item.recipeId);
    const path = `feedback/${enc(record.item.recipeId)}.json`;
    try {
      await this.putJson(path, [...rows, record]);
    } catch (error) {
      this.cache.delete(this.k(path));
      throw error;
    }
  }
}
