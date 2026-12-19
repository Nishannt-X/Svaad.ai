/**
 * The web app's view of a recipe. Everything that describes the food itself
 * lives in the contract's RecipeLedger, so review, book, marketplace and
 * cook-along read the same provenance-marked facts. Book adds the
 * marketplace and archive details that sit around the ledger.
 */
import type {
  Bilingual,
  Nutrition,
  NutritionSummary,
  Provenance,
  RecipeLedger,
  Review,
  Visibility,
} from "@svaad/contracts";
export { honestProvenance } from "@svaad/contracts";

export type { Bilingual, Provenance, RecipeLedger, Visibility };
export type Lang = "en" | "hi";
export type Bi = Bilingual;
export const bi = (en: string, hi = en): Bi => ({ en, hi });

/** Pick one side of a bilingual value, falling back to the other side. */
export function pick(value: Bi | null | undefined, lang: Lang): string {
  if (!value) return "";
  return (lang === "hi" ? value.hi || value.en : value.en || value.hi) || "";
}

export type Access = "owner" | "buyer" | "viewer";
export type Role = "cook" | "learner" | "family";

export interface User {
  id: string;
  name: string;
  email: string;
  token?: string;
  /** Cognito refresh token, used to renew `token` before it expires. */
  refreshToken?: string;
  role?: Role;
  /** For a family member recording for an elder: whose recipes these are. */
  elderName?: string;
  lang?: Lang;
  region?: string;
  onboarded?: boolean;
  /** Seeded demo cook account (sign in as Leela, for example). */
  demoCookId?: string;
}

/** Key into the illustration set (photo art) or the drawn plates. */
export type ArtKey = string;

export interface Book {
  id: string;
  ledger: RecipeLedger;
  ownerId: string;
  cookId: string;
  cookName: Bi;
  region: Bi;
  category: Bi;
  visibility: Visibility;
  /** Whole rupees. 0 is free. */
  price: number;
  listingId?: string;
  art: ArtKey;
  /** A real photo URL, when one exists (captured or presigned). */
  cover?: string;
  /** How many people marked "I cooked it". Not a rating. */
  cookedCount: number;
  salesCount: number;
  /** The recipe this one is a family variation of. */
  parentId?: string;
  /** What changed in this variation, in the cook's words. */
  variation?: Bi;
  collections: string[];
  publishedAt?: string;
  access: Access;
  /** Full method visible (owner, buyer, or free). */
  unlocked: boolean;
  /** From the realtime service, not the sample archive. */
  remote?: boolean;
  /** Svaad's look back over the last session (owner only). */
  review?: Review | null;
  /** Estimated nutrition, fetched separately when the book is opened. */
  nutrition?: Nutrition | null;
  /** The one-line nutrition for cards and covers. Samples and listings carry it; others get it from the ledger. */
  health?: NutritionSummary | null;
  /** The session just ended and Svaad is still writing the recipe up. */
  finishing?: boolean;
  /** Sample archive entry (fictional). */
  sample?: boolean;
}

export interface CookPage {
  id: string;
  name: Bi;
  place: Bi;
  /** Years at the stove, as she said it. */
  since: Bi;
  story: Bi;
  quote: Bi;
  art?: ArtKey;
  joinedAt: string;
  sample?: boolean;
}

export interface PurchaseRecord {
  id: string;
  bookId: string;
  listingId?: string;
  buyerId: string;
  cookId: string;
  title: Bi;
  amount: number;
  at: string;
}

export interface EarningsView {
  totalInr: number;
  payoutInr: number;
  salesCount: number;
  byBook: { bookId: string; title: Bi; sales: number; total: number }[];
  /** One entry per day, oldest first, last 30 days. */
  daily: { day: string; total: number; sales: number }[];
  recent: PurchaseRecord[];
}

export const PAYOUT_SHARE = 0.8;

export const provenanceLabel: Record<Provenance, Bi> = {
  said: bi("Said", "बताया"),
  seen: bi("Seen", "देखा"),
  estimated: bi("Estimated", "अंदाज़"),
  missing: bi("Missing", "बाकी"),
};

export const provenanceHelp: Record<Provenance, Bi> = {
  said: bi("The cook said this amount", "उन्होंने यह मात्रा बताई"),
  seen: bi("Read from the camera", "कैमरे में देखकर लिखा"),
  estimated: bi(
    "The cook's estimate, in their words",
    "उनका अंदाज़, उन्हीं के शब्दों में",
  ),
  missing: bi("Not known yet", "अभी पता नहीं"),
};

/** Her words first; the normalised amount only when she gave one. */
export function quantityText(q: RecipeLedger["ingredients"][number]["quantity"]) {
  const norm = [q.amount, q.unit].filter((v) => v !== null && v !== "").join(" ");
  return { words: q.text || norm, norm: q.text && norm && q.text !== norm ? norm : "" };
}

export const categories: Record<string, Bi> = {
  dal: bi("Dal", "दाल"),
  curry: bi("Curry", "सब्ज़ी"),
  bread: bi("Bread", "रोटी"),
  rice: bi("Rice", "चावल"),
  snack: bi("Snack", "नाश्ता"),
  breakfast: bi("Breakfast", "सुबह का नाश्ता"),
  sweet: bi("Sweet", "मिठाई"),
  pickle: bi("Pickle", "अचार"),
  drink: bi("Drink", "पेय"),
  chutney: bi("Chutney", "चटनी"),
};

export const diets: Record<string, Bi> = {
  veg: bi("Vegetarian", "शाकाहारी"),
  vegan: bi("Vegan", "वीगन"),
  jain: bi("Jain", "जैन"),
  egg: bi("Egg", "अंडा"),
  nonveg: bi("Non-veg", "मांसाहारी"),
};

export function formatInr(n: number, lang: Lang = "en") {
  if (!n) return lang === "hi" ? "मुफ़्त" : "Free";
  return "₹" + n.toLocaleString("en-IN");
}

/** Time measured by Svaad's clock, to the second: "6 min 20 s". */
export function clockText(sec: number | null | undefined, lang: Lang) {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (!m) return lang === "hi" ? `${s} सेकंड` : `${s} s`;
  return lang === "hi" ? `${m} मिनट${s ? ` ${s} सेकंड` : ""}` : `${m} min${s ? ` ${s} s` : ""}`;
}

export function minutes(sec: number | null | undefined, lang: Lang) {
  if (!sec) return "";
  const m = Math.round(sec / 60);
  if (m < 1) return lang === "hi" ? `${sec} सेकंड` : `${sec} sec`;
  return lang === "hi" ? `${m} मिनट` : `${m} min`;
}
