/** In-memory store for local development and tests (optionally persisted to a JSON file). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CookFact, Purchase, UserProfile } from "@svaad/contracts";
import type { Credential, FeedbackRecord, InstamartLink, ListingRecord, RecipeRecord, SessionRecord, Store } from "./types";

interface Data {
  feedback?: Record<string, FeedbackRecord[]>;
  users: Record<string, UserProfile>;
  recipes: Record<string, RecipeRecord>;
  sessions: Record<string, SessionRecord>;
  listings: Record<string, ListingRecord>;
  purchases: Record<string, Purchase>;
  credentials: Record<string, Credential>;
  cookFacts?: Record<string, CookFact[]>;
  instamart?: Record<string, InstamartLink>;
}

export class MemoryStore implements Store {
  private d: Data = { users: {}, recipes: {}, sessions: {}, listings: {}, purchases: {}, credentials: {} };
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly file?: string) {
    if (file && existsSync(file)) {
      try {
        this.d = { ...this.d, ...JSON.parse(readFileSync(file, "utf8")) };
      } catch {}
    }
  }

  private touch() {
    if (!this.file) return;
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      mkdirSync(dirname(this.file!), { recursive: true });
      writeFileSync(this.file!, JSON.stringify(this.d));
    }, 200);
  }

  async getCredential(email: string) {
    return structuredClone(this.d.credentials[email] ?? null);
  }
  async putCredential(c: Credential) {
    this.d.credentials[c.email] = structuredClone(c);
    this.touch();
  }
  async getUser(id: string) {
    return structuredClone(this.d.users[id] ?? null);
  }
  async putUser(u: UserProfile) {
    this.d.users[u.userId] = structuredClone(u);
    this.touch();
  }
  async getRecipe(id: string) {
    return structuredClone(this.d.recipes[id] ?? null);
  }
  async putRecipe(r: RecipeRecord) {
    this.d.recipes[r.recipeId] = structuredClone(r);
    this.touch();
  }
  async deleteRecipe(id: string) {
    delete this.d.recipes[id];
    delete this.d.feedback?.[id];
    this.touch();
  }
  async listRecipesByOwner(ownerId: string) {
    return Object.values(this.d.recipes)
      .filter((r) => r.ownerId === ownerId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((r) => structuredClone(r));
  }
  async putSession(s: SessionRecord) {
    this.d.sessions[s.sessionId] = structuredClone(s);
    this.touch();
  }
  async getListing(id: string) {
    return structuredClone(this.d.listings[id] ?? null);
  }
  async putListing(l: ListingRecord) {
    this.d.listings[l.listingId] = structuredClone(l);
    this.touch();
  }
  async deleteListing(id: string) {
    delete this.d.listings[id];
    this.touch();
  }
  async listPublicListings() {
    return Object.values(this.d.listings)
      .filter((l) => l.visibility === "public")
      .map((l) => structuredClone(l));
  }
  async listListingsByCook(cookId: string) {
    return Object.values(this.d.listings)
      .filter((l) => l.cookId === cookId)
      .map((l) => structuredClone(l));
  }
  async getPurchase(buyerId: string, listingId: string) {
    return structuredClone(this.d.purchases[`${buyerId}#${listingId}`] ?? null);
  }
  async putPurchase(p: Purchase) {
    const k = `${p.buyerId}#${p.listingId}`;
    if (this.d.purchases[k]) return false;
    this.d.purchases[k] = structuredClone(p);
    this.touch();
    return true;
  }
  async listPurchasesByBuyer(buyerId: string) {
    return Object.values(this.d.purchases)
      .filter((p) => p.buyerId === buyerId)
      .sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
  }
  async listPurchasesByCook(cookId: string) {
    return Object.values(this.d.purchases)
      .filter((p) => p.cookId === cookId)
      .sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
  }
  async getCookFacts(userId: string) {
    return structuredClone(this.d.cookFacts?.[userId] ?? []);
  }
  async putCookFacts(userId: string, facts: CookFact[]) {
    this.d.cookFacts = { ...this.d.cookFacts, [userId]: structuredClone(facts) };
    this.touch();
  }

  async getInstamartLink(userId: string) {
    return structuredClone(this.d.instamart?.[userId] ?? null);
  }
  async putInstamartLink(userId: string, link: InstamartLink) {
    this.d.instamart = { ...this.d.instamart, [userId]: structuredClone(link) };
    this.touch();
  }
  async deleteInstamartLink(userId: string) {
    if (this.d.instamart) delete this.d.instamart[userId];
    this.touch();
  }

  async listFeedback(recipeId: string) {
    return structuredClone(this.d.feedback?.[recipeId] ?? []);
  }
  async putFeedback(record: FeedbackRecord) {
    const byRecipe = this.d.feedback ??= {};
    (byRecipe[record.item.recipeId] ??= []).push(structuredClone(record));
    this.touch();
  }
}
