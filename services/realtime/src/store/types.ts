import type { Bilingual, CookFact, Feedback, Listing, Purchase, RecipeLedger, Review, UserProfile, Visibility } from "@svaad/contracts";

export interface RecipeRecord {
  recipeId: string;
  ownerId: string;
  ledger: RecipeLedger;
  visibility: Visibility;
  listingId: string | null;
  bookStatus: "none" | "pending" | "ready" | "failed";
  bookKey: string | null;
  bookError: string | null;
  bookGeneratedAt: string | null;
  /** The latest after-session review, if any. */
  review?: Review | null;
  /** The session ended and its final write-up is still running. */
  finishing?: boolean;
  /** Recording sessions of this recipe, oldest first (for "How Svaad understood it"). */
  sessions?: { sessionId: string; startedAt: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  sessionId: string;
  recipeId: string;
  userId: string;
  mode: "capture" | "guide";
  startedAt: string;
  endedAt: string | null;
  turns: { at: string; who: "cook" | "svaad" | "event"; text: string; ms?: number }[];
  metrics: { turnId: string; totalMs: number | null; llmMs: number | null; sttFinalMs: number | null; ttsFirstAudioMs: number | null }[];
  model: string;
}

/** A listing as stored (Listing minus derived fields resolved at read time). */
export type ListingRecord = Omit<Listing, "coverPhotoUrl" | "cookName" | "nutrition"> & {
  coverPhotoKey: string | null;
  cookName: string;
  /** undefined = not worked out yet (older listings); null = could not be counted. */
  nutrition?: Listing["nutrition"];
};

/** Built-in email/password login (fallback when Cognito is unavailable). */
export interface Credential {
  email: string;
  userId: string;
  passwordHash: string;
  createdAt: string;
}

/** A cook's link to her Swiggy account: OAuth tokens, sealed (AES-256-GCM) by src/instamart/link.ts. */
export interface InstamartLink {
  sealed: string;
  connectedAt: string;
}

/** The author digest is only used for deduplication and rate limiting. */
export interface FeedbackRecord {
  authorHash: string;
  item: Feedback;
}

export interface Store {
  listFeedback(recipeId: string): Promise<FeedbackRecord[]>;
  putFeedback(record: FeedbackRecord): Promise<void>;

  getCredential(email: string): Promise<Credential | null>;
  putCredential(c: Credential): Promise<void>;

  getUser(userId: string): Promise<UserProfile | null>;
  putUser(u: UserProfile): Promise<void>;

  getRecipe(recipeId: string): Promise<RecipeRecord | null>;
  putRecipe(r: RecipeRecord): Promise<void>;
  deleteRecipe(recipeId: string): Promise<void>;
  listRecipesByOwner(ownerId: string): Promise<RecipeRecord[]>;

  putSession(s: SessionRecord): Promise<void>;

  getListing(listingId: string): Promise<ListingRecord | null>;
  putListing(l: ListingRecord): Promise<void>;
  deleteListing(listingId: string): Promise<void>;
  listPublicListings(): Promise<ListingRecord[]>;
  listListingsByCook(cookId: string): Promise<ListingRecord[]>;

  getPurchase(buyerId: string, listingId: string): Promise<Purchase | null>;
  /** Stores a purchase once; false when this buyer already owns the listing. */
  putPurchase(p: Purchase): Promise<boolean>;
  listPurchasesByBuyer(buyerId: string): Promise<Purchase[]>;
  listPurchasesByCook(cookId: string): Promise<Purchase[]>;

  /** Durable facts about a cook (cook memory), used when AgentCore Memory is not configured. */
  getCookFacts(userId: string): Promise<CookFact[]>;
  putCookFacts(userId: string, facts: CookFact[]): Promise<void>;

  /** Swiggy Instamart link (sealed tokens), one per account. */
  getInstamartLink(userId: string): Promise<InstamartLink | null>;
  putInstamartLink(userId: string, link: InstamartLink): Promise<void>;
  deleteInstamartLink(userId: string): Promise<void>;
}

export type { Bilingual };
