/**
 * "What can I make?" from what is in the fridge. Shared by the service and the
 * browser (demo mode), so both rank recipes the same way.
 *
 * Coverage: each recipe ingredient is mapped to the food table by name
 * (matchByName). Pantry staples (one list, below) count as available unless
 * the user turns that off. Optional ingredients are never needed. A line that
 * names several foods ("salt and sugar", "ghee or oil") is split: "and" needs
 * every part, "or" needs one.
 *
 * Ranking: what you can make now first, then recipes missing one or two
 * things, then the rest. Within a group, healthier first (when the toggle is
 * on), then quick (30 minutes or less, for a midnight craving), then the
 * larger share of ingredients you have. Health uses the recipe's own
 * nutrition from raw ingredients (tags earned, salt and saturated fat
 * warnings); it is general information, never medical advice.
 *
 * Craving and meal: when the request names a craving (sweet, spicy, ...) or a
 * meal (from the clock or the user's pick), each match gets a fit score from
 * the recipe's hidden tags (cravings.ts). Fit ranks before everything else,
 * and splitPicks separates the best-fitting dishes from the rest. The tags
 * themselves never leave this module.
 *
 * Import as "@svaad/contracts/fridge": it carries the food table.
 */
import { z } from "zod";
import { Bilingual, type RecipeLedger } from "./ledger";
import { NutritionSummary, type NutritionNote } from "./rest";
import { compoundLine, nutritionOfLedger, summarize } from "./health/nutrition";
import { matchByName, words } from "./health/foods";
import { Meal, Taste, dishTags, fitOf } from "./cravings";

export * from "./cravings";

// ---------------------------------------------------------------- staples

/**
 * What almost every kitchen, even a hostel room, has: salt, sugar, water, any
 * cooking oil, and the common dry spices. Ghee, butter, curry leaves, whole
 * spices and the rest are not assumed.
 */
export const STAPLE_KEYS: ReadonlySet<string> = new Set([
  "salt",
  "sugar",
  "water",
  "oil",
  "mustard_oil",
  "groundnut_oil",
  "coconut_oil",
  "olive_oil",
  "turmeric",
  "red_chilli",
  "cumin",
  "coriander_powder",
  "garam_masala",
  "mustard_seeds",
  "black_pepper",
  "hing",
]);

/** How the UI names the assumption. */
export const STAPLES_LABEL = {
  en: "Assumes salt, sugar, oil, water and basic spices (turmeric, chilli, cumin, coriander, mustard seeds, garam masala, pepper, hing)",
  hi: "मानकर चलते हैं कि नमक, चीनी, तेल, पानी और आम मसाले (हल्दी, मिर्च, जीरा, धनिया, राई, गरम मसाला, काली मिर्च, हींग) घर में हैं",
} as const;

// ---------------------------------------------------------------- API shapes

/** One thing the user has: a food-table key (or null) and its name. */
export const FridgeHave = z.object({ key: z.string().max(60).nullable(), name: z.object({ en: z.string().trim().max(100), hi: z.string().trim().max(100) }).refine(n => !!(n.en || n.hi)) });
export type FridgeHave = z.infer<typeof FridgeHave>;

/** Items the vision model is less sure of than this are shown for the user to confirm. */
export const CONFIRM_BELOW = 0.9;

// A short inventory label must not expand "juice" into "lemon juice".
// Matching the original label first also avoids a loose translation winning.
export function inventoryKey(name: Bilingual) {
  const label = name.en || name.hi;
  return matchByName({ en: label, hi: "" }, false);
}

/** One item seen in the fridge photos. */
export const FridgeItem = z.object({
  name: Bilingual,
  /** What is visible, in plain words ("3 eggs", "half a packet"); "" when unclear. */
  amountHint: z.string(),
  confidence: z.number().min(0).max(1),
  /** Food-table key, or null when the name does not settle it. */
  key: z.string().nullable(),
  /** Low confidence: the user should confirm it before it counts. */
  confirm: z.boolean(),
});
export type FridgeItem = z.infer<typeof FridgeItem>;

/**
 * POST /v1/fridge/scan: up to three photos (shelves, door, counter), JPEG,
 * base64 without a data: prefix, each up to about 2 MB. Processed in memory
 * and never stored.
 */
export const FridgeScanRequest = z.object({
  images: z.array(z.string().min(100).max(2_800_000).startsWith("/9j/").base64()).min(1).max(3),
});
export type FridgeScanRequest = z.infer<typeof FridgeScanRequest>;

export const FridgeScanResponse = z.object({ items: z.array(FridgeItem) });
export type FridgeScanResponse = z.infer<typeof FridgeScanResponse>;

/** POST /v1/fridge/recipes */
export const FridgeRecipesRequest = z.object({
  have: z.array(FridgeHave).min(1).max(80),
  /** Count salt, oil, water, sugar and basic spices as available. */
  staples: z.boolean().default(true),
  /** Within each group, healthier recipes first. */
  healthierFirst: z.boolean().default(true),
  /** What the user is in the mood for; dishes with this taste come first. */
  craving: Taste.nullable().default(null),
  /** The meal being cooked, usually from the clock; dishes eaten then come next. */
  meal: Meal.nullable().default(null),
});
export type FridgeRecipesRequest = z.input<typeof FridgeRecipesRequest>;

export const FridgeGroup = z.enum(["now", "few", "more"]);
export type FridgeGroup = z.infer<typeof FridgeGroup>;

/**
 * One recipe you could make. For a paid recipe you have not bought, only what
 * its marketplace preview already shows: ingredient names (here, the missing
 * ones), counts and the nutrition line; never amounts or steps.
 */
export const FridgeMatch = z.object({
  recipeId: z.string(),
  listingId: z.string().nullable(),
  title: Bilingual,
  cookId: z.string(),
  cookName: z.string(),
  totalTimeMin: z.number().nullable(),
  /** Whole rupees; 0 is free. */
  price: z.number(),
  /** owner, buyer and free can cook along now; locked shows the listing. */
  access: z.enum(["owner", "buyer", "free", "locked"]),
  nutrition: NutritionSummary.nullable(),
  /** Ingredients needed, not counting staples (when assumed) or optional ones. */
  need: z.number().int(),
  /** Of those, how many you have. */
  have: z.number().int(),
  missing: z.array(Bilingual),
  group: FridgeGroup,
  /** Tags earned minus salt and saturated-fat warnings. Higher is healthier. */
  healthScore: z.number(),
  quick: z.boolean(),
  /** How well it suits the craving (2) and meal (1) asked for; 0 when neither was given or neither fits. */
  fit: z.number().int().min(0).max(3).default(0),
});
export type FridgeMatch = z.infer<typeof FridgeMatch>;

export const FridgeRecipesResponse = z.object({ items: z.array(FridgeMatch) });
export type FridgeRecipesResponse = z.infer<typeof FridgeRecipesResponse>;

// ---------------------------------------------------------------- coverage

export interface Coverage {
  need: number;
  have: number;
  missing: Bilingual[];
}

type Line = { name: Bilingual; optional?: boolean };

/** What the user has, ready to look things up in. */
export function pantry(have: FridgeHave[]) {
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const h of have) {
    const key = inventoryKey(h.name);
    if (key) keys.add(key);
    for (const side of [h.name.en, h.name.hi]) {
      const name = words(side).join(" ");
      if (name) names.add(name);
    }
  }
  return { keys, names };
}
export type Pantry = ReturnType<typeof pantry>;

export function coverageOf(p: Pantry, lines: Line[], opts: { staples: boolean }): Coverage {
  let need = 0;
  const missing: Bilingual[] = [];
  const assumed = (key: string | null) => opts.staples && !!key && STAPLE_KEYS.has(key);
  const seen = new Set<string>();
  for (const { name, optional } of lines) {
    if (optional) continue;
    const key = matchByName(name);
    const parts = key ? null : compoundLine(name);
    if (parts?.either) {
      if (parts.foods.some(({ food }) => assumed(food.key))) continue;
      need++;
      if (!parts.foods.some(({ food }) => p.keys.has(food.key))) missing.push(name);
    } else if (parts) {
      for (const { food, part } of parts.foods) {
        if (assumed(food.key) || seen.has(food.key)) continue;
        seen.add(food.key);
        need++;
        if (!p.keys.has(food.key)) missing.push({ en: part, hi: part });
      }
    } else {
      const id = key ?? words(name.en || name.hi).join(" ");
      if (assumed(key) || seen.has(id)) continue;
      seen.add(id);
      need++;
      const found = key ? p.keys.has(key) : [name.en, name.hi].some(side => p.names.has(words(side).join(" ")));
      if (!found) missing.push(name);
    }
  }
  return { need, have: need - missing.length, missing };
}

// ---------------------------------------------------------------- health and ranking

const WATCHED = /^(Salt|Saturated fat):/;

/**
 * Tags the recipe earned per serving (+1 each), minus a point for each salt
 * or saturated-fat warning in its nutrition highlights. Zero when nothing
 * could be counted.
 */
export function healthScore(summary: NutritionSummary | null, highlights: NutritionNote[] = []): number {
  const tags = summary?.perServing ? summary.tags.length : 0;
  const watch = highlights.filter((h) => h.kind === "watch" && WATCHED.test(h.text.en)).length;
  return tags - watch;
}

export const QUICK_MIN = 30;

export function groupOf(c: Coverage): FridgeGroup {
  const miss = c.need - c.have;
  return miss === 0 ? "now" : miss <= 2 ? "few" : "more";
}

const GROUP_ORDER: Record<FridgeGroup, number> = { now: 0, few: 1, more: 2 };

type Rankable = { group: FridgeGroup; healthScore: number; quick: boolean; need: number; have: number; title: Bilingual; recipeId: string; fit?: number };

/**
 * Sorts in place and returns the array (see the order at the top of this
 * file). Fit comes first unless byFit is false. Ties break on title, then id.
 */
export function rankMatches<T extends Rankable>(items: T[], opts: { healthierFirst: boolean; byFit?: boolean }): T[] {
  const share = (x: Rankable) => (x.need ? x.have / x.need : 1);
  const byFit = opts.byFit ?? true;
  return items.sort(
    (a, b) =>
      (byFit ? (b.fit ?? 0) - (a.fit ?? 0) : 0) ||
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      (opts.healthierFirst ? b.healthScore - a.healthScore : 0) ||
      Number(b.quick) - Number(a.quick) ||
      share(b) - share(a) ||
      (a.need - a.have) - (b.need - b.have) ||
      (a.title.en || a.title.hi).localeCompare(b.title.en || b.title.hi) ||
      a.recipeId.localeCompare(b.recipeId),
  );
}

/**
 * The dishes that suit the moment best (picks) and everything else (rest, in
 * the usual order without fit). Picks are the matches with the highest fit,
 * so when nothing has the craving the meal decides, and when nothing fits at
 * all there are no picks. `fit` is that highest score: 3 craving and meal,
 * 2 craving only, 1 meal only, 0 none.
 */
export function splitPicks<T extends Rankable>(items: T[], opts: { healthierFirst: boolean }): { picks: T[]; rest: T[]; fit: number } {
  const fit = Math.max(0, ...items.map((m) => m.fit ?? 0));
  if (!fit) return { picks: [], rest: rankMatches([...items], { ...opts, byFit: false }), fit };
  const picks = rankMatches(items.filter((m) => m.fit === fit), opts);
  const rest = rankMatches(items.filter((m) => m.fit !== fit), { ...opts, byFit: false });
  return { picks, rest, fit };
}

/**
 * Ranks and keeps at most `max`, saving a third of the places for dishes
 * outside the picks, so a long list of picks never pushes out the "more
 * dishes" fallback (or a dish she can make right now that misses the craving).
 */
export function capMatches<T extends Rankable>(items: T[], opts: { healthierFirst: boolean }, max = MAX_MATCHES): T[] {
  if (items.length <= max) return rankMatches(items, opts);
  const { picks, rest } = splitPicks(items, opts);
  const restKeep = Math.min(rest.length, Math.max(max - picks.length, Math.ceil(max / 3)));
  return rankMatches([...picks.slice(0, max - restKeep), ...rest.slice(0, restKeep)], opts);
}

/** A recipe to consider, with what the ranking needs. The tags stay on the server side of the match. */
export interface FridgeCandidate extends Omit<FridgeMatch, "need" | "have" | "missing" | "group" | "quick" | "fit"> {
  ingredients: Line[];
  meals: Meal[];
  tastes: Taste[];
}

export function fridgeCandidate(
  ledger: RecipeLedger,
  details: Pick<FridgeMatch, "recipeId" | "listingId" | "title" | "cookId" | "cookName" | "price" | "access">,
): FridgeCandidate {
  const computed = nutritionOfLedger(ledger);
  const nutrition = summarize(computed);
  return {
    ...details,
    nutrition,
    healthScore: healthScore(nutrition, computed.highlights),
    totalTimeMin: ledger.totalTimeMin,
    ingredients: ledger.ingredients,
    ...dishTags(ledger),
  };
}

export const MAX_MATCHES = 30;

/**
 * Matches what the user has against recipes: drops recipes that use nothing
 * she has (including staple-only recipes), ranks the rest and keeps the
 * top ones. The returned objects carry no ingredient list.
 */
export function matchRecipes(
  have: FridgeHave[],
  candidates: FridgeCandidate[],
  opts: { staples: boolean; healthierFirst: boolean; craving?: Taste | null; meal?: Meal | null },
  max = MAX_MATCHES,
): FridgeMatch[] {
  const p = pantry(have);
  const out: FridgeMatch[] = [];
  for (const c of candidates) {
    const cov = coverageOf(p, c.ingredients, opts);
    if (!c.ingredients.length || cov.need === 0) continue;
    if (cov.have === 0 && cov.need > 0) continue;
    // FridgeMatch.parse drops the ingredient list and the tags.
    out.push(FridgeMatch.parse({ ...c, ...cov, group: groupOf(cov), quick: c.totalTimeMin != null && c.totalTimeMin <= QUICK_MIN, fit: fitOf(c, opts) }));
  }
  return capMatches(out, opts, max);
}
