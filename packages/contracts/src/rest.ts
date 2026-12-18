/**
 * REST API (JSON over HTTPS). Base path: `/v1`.
 *
 * Auth: `Authorization: Bearer <Cognito ID token>`. In local dev the server
 * also accepts `Bearer dev:<userId>`. Public endpoints are marked.
 *
 * Errors: non-2xx responses carry `ApiError`.
 * Lists: `{ items, nextCursor }`; pass `cursor` to get the next page.
 */
import { z } from "zod";
import { Bilingual, Diet, Lang, Photo, RecipeLedger } from "./ledger";

export const ApiError = z.object({
  error: z.object({
    code: z.string(), // bad_request | unauthorized | forbidden | not_found | conflict | internal | guardrail_blocked
    message: z.string(),
    /** The same message in Hindi, when the server has one (e.g. guardrail_blocked). */
    hi: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

// ---------------------------------------------------------------- users

export const UserProfile = z.object({
  userId: z.string(),
  displayName: z.string(),
  /** How Svaad addresses her in sessions ("Sharda ji"). */
  addressAs: z.string().nullable().default(null),
  language: Lang.default("hinglish"),
  region: z.string().nullable().default(null),
  bio: Bilingual.nullable().default(null),
  avatarKey: z.string().nullable().default(null),
  avatarUrl: z.string().nullable().default(null),
  onboarded: z.boolean().default(false),
  createdAt: z.string(),
});
export type UserProfile = z.infer<typeof UserProfile>;

/** GET /v1/me -> UserProfile (created on first call). PATCH /v1/me body: */
export const UpdateProfileRequest = UserProfile.pick({
  displayName: true,
  addressAs: true,
  language: true,
  region: true,
  bio: true,
  avatarKey: true,
  onboarded: true,
}).partial();
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequest>;

// ---------------------------------------------------------------- recipes

export const Visibility = z.enum(["private", "unlisted", "public"]);
export type Visibility = z.infer<typeof Visibility>;

export const BookStatus = z.enum(["none", "pending", "ready", "failed"]);

/**
 * Svaad's review of a finished session: agents re-read everything heard and
 * seen, check it, and fix the recipe from that evidence. Nobody is asked
 * anything afterwards; questions only happen live.
 */
export const Review = z.object({
  status: z.enum(["running", "done", "failed"]),
  sessionId: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable().default(null),
  /** What it changed, in plain words ("Added hing, heard at 4:12"). */
  fixes: z.array(z.string()).default([]),
  rounds: z.number().int().default(0),
  /** Whether the auditor passed the final report. */
  passed: z.boolean().nullable().default(null),
});
export type Review = z.infer<typeof Review>;

export const RecipeSummary = z.object({
  recipeId: z.string(),
  ownerId: z.string(),
  title: Bilingual,
  status: z.enum(["draft", "complete"]),
  coverPhoto: Photo.nullable().default(null),
  ingredientCount: z.number().int(),
  stepCount: z.number().int(),
  openQuestionCount: z.number().int(),
  visibility: Visibility.default("private"),
  listingId: z.string().nullable().default(null),
  bookStatus: BookStatus.default("none"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecipeSummary = z.infer<typeof RecipeSummary>;

/** GET /v1/recipes -> RecipeList (mine, newest first) */
export const RecipeList = page(RecipeSummary);
export type RecipeList = z.infer<typeof RecipeList>;

/** GET /v1/recipes/:id -> Recipe. Readable by the owner, by buyers, and by anyone if public/unlisted (purchase still required for paid listings). */
export const Recipe = z.object({
  recipeId: z.string(),
  ownerId: z.string(),
  ledger: RecipeLedger,
  visibility: Visibility,
  listingId: z.string().nullable(),
  bookStatus: BookStatus,
  bookUrl: z.string().nullable(),
  /** The latest review, shown to the owner only. */
  review: Review.nullable().default(null),
  /** Svaad is still writing up the recipe after the session (a few seconds). */
  finishing: z.boolean().default(false),
  /** "owner" | "buyer" | "viewer" */
  access: z.enum(["owner", "buyer", "viewer"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Recipe = z.infer<typeof Recipe>;

/** POST /v1/recipes -> Recipe (new empty draft; realtime capture usually creates it instead) */
export const CreateRecipeRequest = z.object({
  title: Bilingual.optional(),
  language: Lang.optional(),
});

/**
 * PATCH /v1/recipes/:id -> Recipe. Replace the ledger after edits on the review
 * screen. `ledger.version` must equal the current version (optimistic lock,
 * 409 conflict otherwise); the server increments it.
 */
export const UpdateRecipeRequest = z.object({
  ledger: RecipeLedger,
});

/** DELETE /v1/recipes/:id -> 204. Also unpublishes its listing. */

// ---------------------------------------------------------------- photos

/** POST /v1/recipes/:id/photos/upload-url */
export const PhotoUploadRequest = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  stepId: z.string().nullable().optional(),
  caption: Bilingual.nullable().optional(),
});
export const PhotoUploadResponse = z.object({
  photo: Photo,
  /** PUT the bytes here with header Content-Type = contentType. Expires in 10 minutes. */
  uploadUrl: z.string(),
  headers: z.record(z.string(), z.string()),
});
export type PhotoUploadResponse = z.infer<typeof PhotoUploadResponse>;
/** After the PUT succeeds the photo is attached to the ledger (step or cover). No confirm call needed. */

// ---------------------------------------------------------------- recipe book

/** POST /v1/recipes/:id/book -> BookResponse (202, starts generation). */
export const BookRequest = z.object({
  /** "bilingual" (Hindi + English side by side), "hi" or "en". */
  language: z.enum(["bilingual", "hi", "en"]).default("bilingual"),
});
/** GET /v1/recipes/:id/book -> BookResponse. Poll every ~2 s while pending. */
export const BookResponse = z.object({
  status: BookStatus,
  /** Presigned PDF URL when ready (valid ~1 hour). */
  url: z.string().nullable(),
  /** HTML preview the web app can embed while the PDF renders. */
  previewUrl: z.string().nullable().default(null),
  generatedAt: z.string().nullable(),
  error: z.string().nullable().default(null),
});
export type BookResponse = z.infer<typeof BookResponse>;

// ---------------------------------------------------------------- marketplace

export const Price = z.object({
  /** Whole rupees. 0 = free. */
  amountInr: z.number().int().min(0),
});
export type Price = z.infer<typeof Price>;

export const CookProfile = z.object({
  cookId: z.string(), // = userId
  displayName: z.string(),
  region: z.string().nullable(),
  bio: Bilingual.nullable(),
  avatarUrl: z.string().nullable(),
  recipeCount: z.number().int(),
  totalSales: z.number().int(),
  joinedAt: z.string(),
});
export type CookProfile = z.infer<typeof CookProfile>;

/** A low–high range. Amounts at home are rarely exact, so nutrition is always a range. */
export const Range = z.object({ lo: z.number(), hi: z.number() });
export type Range = z.infer<typeof Range>;

/**
 * Claims a recipe can earn, per serving, and only when its numbers are good
 * enough to stand behind (servings known; for "light" and "low salt" nothing
 * left uncounted; never on a very rough estimate).
 */
export const HEALTH_TAGS = ["high_protein", "light", "low_salt", "high_fibre"] as const;
export const HealthTag = z.enum(HEALTH_TAGS);
export type HealthTag = z.infer<typeof HealthTag>;

/** The one line a card or a cover shows: "about 190 kcal, 10 g protein per serving". */
export const NutritionSummary = z.object({
  kcal: Range,
  protein: Range,
  /** False when servings were not given: the numbers are for the whole dish and no tags are given. */
  perServing: z.boolean(),
  tags: z.array(HealthTag).default([]),
});
export type NutritionSummary = z.infer<typeof NutritionSummary>;

export const Listing = z.object({
  listingId: z.string(),
  recipeId: z.string(),
  cookId: z.string(),
  cookName: z.string(),
  title: Bilingual,
  description: Bilingual.nullable(),
  region: z.string().nullable(),
  category: z.string().nullable(),
  diet: Diet.nullable(),
  coverPhotoUrl: z.string().nullable(),
  price: Price,
  visibility: Visibility,
  ingredientCount: z.number().int(),
  stepCount: z.number().int(),
  totalTimeMin: z.number().nullable(),
  salesCount: z.number().int(),
  publishedAt: z.string(),
  /** Estimated nutrition for the card; null until it can be worked out. */
  nutrition: NutritionSummary.nullable().default(null),
});
export type Listing = z.infer<typeof Listing>;

/** Listing detail adds a free preview: ingredient names (no quantities) and the first step. */
export const ListingDetail = Listing.extend({
  cook: CookProfile,
  previewIngredients: z.array(Bilingual),
  previewSteps: z.array(Bilingual),
  /** True when the caller owns or bought it (or it is free). */
  unlocked: z.boolean(),
});
export type ListingDetail = z.infer<typeof ListingDetail>;

/**
 * POST /v1/recipes/:id/publish -> Listing. Re-posting updates the listing.
 * visibility "private" unpublishes (listing hidden, purchases keep access).
 */
export const PublishRequest = z.object({
  visibility: Visibility,
  price: Price,
  description: Bilingual.optional(),
});
export type PublishRequest = z.infer<typeof PublishRequest>;

/** GET /v1/marketplace/listings (public) query params */
export const ListingQuery = z.object({
  q: z.string().optional(),
  /** Only recipes with this health tag (see HealthTag). */
  health: HealthTag.optional(),
  region: z.string().optional(),
  category: z.string().optional(),
  diet: Diet.optional(),
  free: z.coerce.boolean().optional(),
  sort: z.enum(["new", "popular", "price_asc", "price_desc"]).default("new"),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const ListingList = page(Listing);
export type ListingList = z.infer<typeof ListingList>;

/** GET /v1/marketplace/listings/:listingId (public) -> ListingDetail */
/** GET /v1/cooks/:cookId (public) -> CookProfile & { listings: Listing[] } */
export const CookPage = z.object({ cook: CookProfile, listings: z.array(Listing) });
export type CookPage = z.infer<typeof CookPage>;

// ---------------------------------------------------------------- purchases

export const Purchase = z.object({
  purchaseId: z.string(),
  listingId: z.string(),
  recipeId: z.string(),
  buyerId: z.string(),
  cookId: z.string(),
  title: Bilingual,
  amountInr: z.number().int(),
  /** Demo only: no real payment is taken. */
  demo: z.literal(true),
  purchasedAt: z.string(),
});
export type Purchase = z.infer<typeof Purchase>;

/** POST /v1/marketplace/listings/:listingId/purchase -> Purchase (idempotent per buyer+listing) */
/** GET /v1/purchases -> page(Purchase) */
export const PurchaseList = page(Purchase);

/** GET /v1/me/earnings -> Earnings */
export const Earnings = z.object({
  totalInr: z.number().int(),
  salesCount: z.number().int(),
  /** Cook's share after platform fee (demo: 80%). */
  payoutInr: z.number().int(),
  byListing: z.array(
    z.object({ listingId: z.string(), title: Bilingual, salesCount: z.number().int(), totalInr: z.number().int() }),
  ),
  recentSales: z.array(Purchase),
});
export type Earnings = z.infer<typeof Earnings>;

// ---------------------------------------------------------------- misc

/** GET /v1/health (public) */
export const Health = z.object({
  ok: z.boolean(),
  version: z.string(),
  providers: z.object({ llm: z.string(), stt: z.string(), tts: z.string() }),
});

// ---------------------------------------------------------------- auth (additive, v1.1)

/**
 * GET /v1/auth/config (public): tells the web app which sign-in to use.
 * - "cognito": use Amazon Cognito (Amplify Auth) with the given pool/client.
 * - "local":   use POST /v1/auth/signup and /v1/auth/login below (built-in
 *              email + password; used when Cognito is unavailable).
 * - "dev":     local development; any `dev:<id>` token works, signup/login also work.
 */
export const AuthConfig = z.object({
  mode: z.enum(["cognito", "local", "dev"]),
  cognito: z.object({ userPoolId: z.string(), clientId: z.string(), region: z.string() }).nullable(),
});
export type AuthConfig = z.infer<typeof AuthConfig>;

/** POST /v1/auth/signup -> AuthResponse (201). 409 if the email exists. */
export const SignupRequest = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).max(80),
  language: Lang.optional(),
});
export type SignupRequest = z.infer<typeof SignupRequest>;

/** POST /v1/auth/login -> AuthResponse. 401 on wrong email/password. */
export const LoginRequest = z.object({ email: z.string().email(), password: z.string().min(1) });
export type LoginRequest = z.infer<typeof LoginRequest>;

/** Use `idToken` exactly like a Cognito ID token (Bearer header / ?token=). */
export const AuthResponse = z.object({
  idToken: z.string(),
  expiresAt: z.string(),
  user: UserProfile,
});
export type AuthResponse = z.infer<typeof AuthResponse>;

// ---------------------------------------------------------------- nutrition


export const NUTRIENTS = ["kcal", "protein", "carbs", "fat", "satFat", "fibre", "sugar", "sodium"] as const;
export const Nutrients = z.object({
  kcal: Range,
  protein: Range,
  carbs: Range,
  fat: Range,
  satFat: Range,
  fibre: Range,
  sugar: Range,
  /** Milligrams; every other nutrient is in grams. */
  sodium: Range,
});
export type Nutrients = z.infer<typeof Nutrients>;

export const NutritionItem = z.object({
  ingredientId: z.string(),
  name: Bilingual,
  /** The USDA food it was counted as, or null when no food in the table fits. */
  food: z.string().nullable(),
  /** The table the numbers came from: "IFCT 2017" (Indian Food Composition Tables) or "USDA SR Legacy". */
  db: z.string().nullable(),
  /** Why a stand-in food was used ("SR Legacy has no paneer; ..."). */
  approx: z.string().nullable(),
  grams: Range.nullable(),
  /**
   * exact   - weighed or measured (g, ml, kg)
   * household - spoons, cups, katoris, pieces converted with USDA portion weights
   * typical - no amount was given; a usual range for this kind of ingredient
   * none    - not counted (see `why`)
   */
  basis: z.enum(["exact", "household", "typical", "none"]),
  /** How the grams were reached, or why it was left out. */
  why: z.string(),
  kcal: Range.nullable(),
});
export type NutritionItem = z.infer<typeof NutritionItem>;

/** A lighter option, with the ingredient it is about so cook-along can show it at the right step. */
export const Swap = Bilingual.extend({ ingredientId: z.string().nullable().default(null) });
export type Swap = z.infer<typeof Swap>;

/**
 * The same kind of dish in the Indian Nutrient Databank (INDB, Anuvaad
 * Solutions): what one serving of it usually holds, set beside Svaad's count
 * for this recipe as a sanity check. Never mixed into Svaad's own numbers.
 */
export const NutritionReference = z.object({
  code: z.string(),
  name: z.string(),
  db: z.string(),
  /** One INDB serving, as INDB measures it ("1 bowl, 277 g"). */
  serving: z.object({ unit: z.string(), grams: z.number() }),
  perServing: z.object({ kcal: z.number(), protein: z.number(), carbs: z.number(), fat: z.number(), fibre: z.number(), sodium: z.number(), iron: z.number(), calcium: z.number(), vitC: z.number() }),
  /** exact = the same dish name; close = most of the name matches. */
  match: z.enum(["exact", "close"]),
  /**
   * How Svaad's calories compare with INDB's serving: in_line (within about a
   * third either way), higher, lower, or unknown when servings were not given.
   */
  verdict: z.enum(["in_line", "higher", "lower", "unknown"]),
});
export type NutritionReference = z.infer<typeof NutritionReference>;

export const NutritionNote = z.object({
  kind: z.enum(["good", "watch", "info"]),
  text: Bilingual,
});
export type NutritionNote = z.infer<typeof NutritionNote>;

/**
 * GET /v1/recipes/:id/nutrition: estimated nutrition, per serving when servings
 * are known. Numbers come from the Indian Food Composition Tables 2017
 * (NIN-ICMR), and from USDA FoodData Central only for foods IFCT does not list.
 */
export const Nutrition = z.object({
  recipeId: z.string(),
  /** Ledger version it was computed for. */
  version: z.number().int(),
  /** Servings used for the division, or null when unknown (values are for the whole dish). */
  servings: Range.nullable(),
  perServing: Nutrients,
  whole: Nutrients,
  items: z.array(NutritionItem),
  /** good = most amounts measured; rough = several household guesses; very_rough = many typical ranges or gaps. */
  confidence: z.enum(["good", "rough", "very_rough"]),
  highlights: z.array(NutritionNote),
  /** Optional lighter swaps; general information, not medical advice. */
  swaps: z.array(Swap),
  /** A cross-check against INDB, when this dish (or one very like it) is in it. */
  reference: NutritionReference.nullable().default(null),
  source: z.string(),
  computedAt: z.string(),
});
export type Nutrition = z.infer<typeof Nutrition>;

// ---------------------------------------------------------------- how Svaad understood it

/** One moment of a recording session, in order. */
export const Moment = z.object({
  /** Seconds into the session. */
  t: z.number(),
  /**
   * cook   - what the cook said (speech recognition)
   * svaad  - what Svaad said
   * note   - a note of Svaad's thinking ("Remembering the question: ...")
   * seen   - what Svaad saw in a camera picture
   * looked - a second look at a picture after the call
   * photo  - a picture kept for the book
   */
  kind: z.enum(["cook", "svaad", "note", "seen", "looked", "photo"]),
  text: z.string(),
  hi: z.string().nullable().default(null),
  /** For notes: the note kind (asked, answered, filled, clock, ...). */
  note: z.string().nullable().default(null),
  /** Short-lived URL of the picture, for seen, looked and photo moments. */
  imageUrl: z.string().nullable().default(null),
});
export type Moment = z.infer<typeof Moment>;

export const ReviewRound = z.object({
  round: z.number().int(),
  issues: z.number().int(),
  repairs: z.number().int(),
  looks: z.number().int(),
  passed: z.boolean(),
  ms: z.number(),
});
export type ReviewRound = z.infer<typeof ReviewRound>;

export const ReviewIssue = z.object({ kind: z.string(), where: z.string(), problem: z.string(), fix: z.string() });
export type ReviewIssue = z.infer<typeof ReviewIssue>;

export const SessionStory = z.object({
  sessionId: z.string(),
  startedAt: z.string().nullable(),
  durationSec: z.number().nullable(),
  moments: z.array(Moment),
  counts: z.object({ heard: z.number().int(), said: z.number().int(), seen: z.number().int(), photos: z.number().int(), notes: z.number().int() }),
  /** Svaad's second look after the call, when it ran for this session. */
  review: z
    .object({
      status: z.enum(["running", "done", "failed"]),
      rounds: z.array(ReviewRound),
      /** What the auditor still flagged in the last round. */
      issues: z.array(ReviewIssue),
      fixes: z.array(z.string()),
      passed: z.boolean().nullable(),
    })
    .nullable(),
});
export type SessionStory = z.infer<typeof SessionStory>;

/** GET /v1/recipes/:id/understanding (owner): how Svaad built the recipe, session by session. */
export const Understanding = z.object({
  recipeId: z.string(),
  sessions: z.array(SessionStory),
});
export type Understanding = z.infer<typeof Understanding>;

// ------------------------------------------------------------------ cook memory

/**
 * Home measures Svaad can learn for one cook. Her katori, chammach or glass is
 * not the generic one: once she says or shows its size, nutrition and the
 * cook-along use hers.
 */
export const MeasureUnit = z.enum(["katori", "chammach", "glass", "cup"]);
export type MeasureUnit = z.infer<typeof MeasureUnit>;

export const CookFactKind = z.enum(["measure", "household", "habit", "preference", "diet", "other"]);
export type CookFactKind = z.infer<typeof CookFactKind>;

/**
 * One durable fact about a cook, kept across sessions ("she cooks for four",
 * "Jain: no onion or garlic", "her katori holds about 150 ml"). Only what she
 * said or showed: `source.words` quotes her, and a measure says how it was
 * learned. Never an inferred guess.
 */
export const CookFact = z.object({
  id: z.string(),
  kind: CookFactKind,
  text: Bilingual,
  /** For kind "measure": the vessel and how much it holds, as a range. */
  value: z
    .object({
      unit: MeasureUnit,
      ml: Range,
      how: z.enum(["camera", "said"]),
    })
    .nullable()
    .default(null),
  source: z.object({
    sessionId: z.string().nullable(),
    /** Seconds into that session, when known. */
    t: z.number().nullable(),
    /** Her words, quoted ("" for a camera measurement from the profile page). */
    words: z.string(),
    /** The picture a camera measurement was read from (private S3 key). */
    frameKey: z.string().nullable().default(null),
    /** Short-lived URL for frameKey, filled in by the API. */
    frameUrl: z.string().nullable().optional(),
  }),
  at: z.string(),
});
export type CookFact = z.infer<typeof CookFact>;

/** GET /v1/me/memory */
export const CookMemory = z.object({ items: z.array(CookFact) });
export type CookMemory = z.infer<typeof CookMemory>;

/** POST /v1/me/measures/calibrate: one camera frame of her vessel next to a reference object. */
export const CalibrateRequest = z.object({
  unit: MeasureUnit,
  /** JPEG, base64 without a data: prefix (≤ about 2 MB). */
  image: z.string().min(100).max(2_800_000),
});
export type CalibrateRequest = z.infer<typeof CalibrateRequest>;

/** What the vision model read from the frame, and the volume worked out from it in code. */
export const VesselEstimate = z.object({
  unit: MeasureUnit,
  shape: z.enum(["bowl", "cylinder", "cone", "spoon"]),
  reference: z.string(),
  rimMm: z.number(),
  bottomMm: z.number().nullable(),
  depthMm: z.number(),
  confidence: z.enum(["high", "medium", "low"]),
  ml: Range,
});
export type VesselEstimate = z.infer<typeof VesselEstimate>;

export const CalibrateResponse = z.union([
  z.object({ ok: z.literal(true), estimate: VesselEstimate, fact: CookFact }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(["no_reference", "no_vessel", "implausible", "failed"]),
    message: Bilingual,
  }),
]);
export type CalibrateResponse = z.infer<typeof CalibrateResponse>;

// ------------------------------------------------------------------ feedback from people who cooked it

/**
 * What a person who cooked a recipe along with Svaad leaves behind: a doubt
 * the recipe did not answer, a step that was unclear, how it tasted. Svaad
 * groups these and brings them back to the original cook as questions only
 * she can answer. Nothing here ever fills an amount: answers come from her.
 *
 * The buyer's identity is never part of a Feedback the cook can see; the
 * service keeps it only for rate limits.
 */
export const FeedbackKind = z.enum(["question", "unclear", "taste", "praise", "problem"]);
export type FeedbackKind = z.infer<typeof FeedbackKind>;

/** Quick chips on the "How did it go?" screen. */
export const FEEDBACK_TAGS = ["came_out_well", "too_salty", "too_spicy", "too_oily", "amounts_unclear", "took_longer"] as const;
export const FeedbackTag = z.enum(FEEDBACK_TAGS);
export type FeedbackTag = z.infer<typeof FeedbackTag>;

export const FEEDBACK_TEXT_MAX = 500;

export const Feedback = z.object({
  id: z.string(),
  recipeId: z.string(),
  stepId: z.string().nullable().default(null),
  ingredientId: z.string().nullable().default(null),
  kind: FeedbackKind,
  /** The person's words (English gist when it came from the voice guide). May be empty for a tap. */
  text: z.string().max(FEEDBACK_TEXT_MAX).default(""),
  tags: z.array(FeedbackTag).max(FEEDBACK_TAGS.length).optional(),
  at: z.string(),
  /** The cook-along session it came from, when there was one. */
  sessionId: z.string().nullable().default(null),
});
export type Feedback = z.infer<typeof Feedback>;

/** POST /v1/recipes/:id/feedback -> 201 Feedback (200 with the earlier one when it repeats). */
export const CreateFeedbackRequest = z.object({
  kind: FeedbackKind,
  text: z.string().max(FEEDBACK_TEXT_MAX).default(""),
  stepId: z.string().max(80).nullish(),
  ingredientId: z.string().max(80).nullish(),
  tags: z.array(FeedbackTag).max(FEEDBACK_TAGS.length).optional(),
  sessionId: z.string().max(80).nullish(),
});
export type CreateFeedbackRequest = z.input<typeof CreateFeedbackRequest>;

export const FeedbackAbout = z.enum(["ingredient", "step", "servings", "other"]);
export type FeedbackAbout = z.infer<typeof FeedbackAbout>;

/**
 * One question for the cook, made from everything people asked about the
 * same thing ("4 people asked how much water goes in step 2"). Written the
 * way Svaad would ask her, in both languages.
 */
export const FeedbackTheme = z.object({
  /** Stable across digests: `fb_` + what it is about. Also the open-question id in a recording session. */
  id: z.string(),
  kind: z.enum(["question", "unclear", "problem"]),
  about: FeedbackAbout,
  refId: z.string().nullable(),
  question: Bilingual,
  /** How many signals went into it. */
  count: z.number().int(),
  /** Up to 3 short quotes from people who cooked it (never who said them). */
  examples: z.array(z.string()).max(3),
  status: z.enum(["open", "answered", "dismissed"]),
  lastAt: z.string(),
  answeredAt: z.string().nullable().default(null),
});
export type FeedbackTheme = z.infer<typeof FeedbackTheme>;

/** GET /v1/recipes/:id/feedback/digest (owner only). Taste signals are plain counts, never a score. */
export const FeedbackDigest = z.object({
  recipeId: z.string(),
  /** How many "How did it go?" reports came in (people who finished cooking it). */
  reports: z.number().int(),
  tags: z.array(z.object({ tag: FeedbackTag, count: z.number().int() })),
  /** Up to 3 recent notes from those reports. */
  notes: z.array(z.string()).max(3),
  themes: z.array(FeedbackTheme),
  /** Open themes: the "N new questions from cooks" badge. */
  openCount: z.number().int(),
  total: z.number().int(),
  /** "model" when a model merged and worded the questions, "rules" when only the grouping ran. */
  wording: z.enum(["model", "rules"]),
  updatedAt: z.string(),
});
export type FeedbackDigest = z.infer<typeof FeedbackDigest>;

/** POST /v1/recipes/:id/feedback/themes/:themeId (owner only) -> FeedbackDigest. */
export const UpdateFeedbackThemeRequest = z.object({
  status: z.enum(["answered", "dismissed"]),
  /** Her answer in her words, kept with the theme for the record. */
  answer: z.string().trim().min(1).max(FEEDBACK_TEXT_MAX).optional(),
  /** True only if the cook explicitly provided an ingredient quantity. */
  quantity: z.boolean().optional(),
});
export type UpdateFeedbackThemeRequest = z.infer<typeof UpdateFeedbackThemeRequest>;
