/**
 * The food table (Indian Food Composition Tables 2017 first, USDA FoodData
 * Central SR Legacy for what IFCT does not list) and the step that finds
 * which of its foods a recipe ingredient is. Names are matched first; whatever
 * the names cannot settle goes to the model, which may only pick a key from the
 * table or say none fits. It never supplies a number.
 */
import table from "./foods.json";

export type NutrientKey = "kcal" | "protein" | "carbs" | "fat" | "satFat" | "fibre" | "sugar" | "sodium";

export interface Food {
  key: string;
  names: string[];
  source: { db: string; id: string; description: string; approx?: string };
  /** Per 100 g; sodium in mg, the rest in g (kcal in kcal). */
  per100g: Record<NutrientKey, number>;
  /** Grams in one tsp / tbsp / cup / piece, where USDA lists one. */
  grams: { tsp?: number; tbsp?: number; cup?: number; piece?: number };
  /** Grams per millilitre, for spoon and cup amounts. */
  gPerMl: number | null;
}

export const FOODS: Food[] = (table as { foods: Food[] }).foods;
export const FOOD_SOURCE: string = (table as { source: string }).source;
export const byKey = new Map(FOODS.map((f) => [f.key, f]));

const stem = (t: string) => (t.length > 4 && t.endsWith("oes") ? t.slice(0, -2) : t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);

/** Lowercase words with punctuation removed and simple English plurals folded. */
export function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(stem);
}

const ALIASES = FOODS.flatMap((f) => f.names.map((n) => ({ key: f.key, w: words(n), len: n.length })));

function contains(hay: string[], needle: string[]): boolean {
  if (!needle.length || needle.length > hay.length) return false;
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * The food whose name appears in the ingredient's name, preferring the most
 * specific one ("mustard oil" over "oil", "chana dal" over "chana").
 */
export function matchByName(name: { hi: string; en: string }): string | null {
  let best: { key: string; n: number; len: number } | null = null;
  for (const side of [name.en, name.hi]) {
    const hay = words(side);
    if (!hay.length) continue;
    for (const a of ALIASES) {
      if (!contains(hay, a.w)) continue;
      if (!best || a.w.length > best.n || (a.w.length === best.n && a.len > best.len)) best = { key: a.key, n: a.w.length, len: a.len };
    }
  }
  return best?.key ?? null;
}

/** The cache key for an ingredient name: the same words map to the same food. */
export const nameKey = (name: { hi: string; en: string }) => `${words(name.en).join(" ")}|${words(name.hi).join(" ")}`;
