/**
 * Whole dishes from the Indian Nutrient Databank (INDB, Anuvaad Solutions),
 * used to cross-check a recipe's numbers. Kept apart from the ingredient table
 * (index.ts) so only the screens that show the cross-check load the data.
 * Entries that are not believable were filtered out when the file was built
 * (see services/realtime/scripts/indb.ts).
 */
import type { RecipeLedger } from "../ledger";
import type { Nutrition, NutritionReference } from "../rest";
import data from "./dishes.json";
import { words } from "./foods";

export interface Dish {
  c: string;
  n: string;
  a?: string[];
  u: string;
  g: number;
  s: { kcal: number; protein: number; carbs: number; fat: number; satFat: number; fibre: number; sugar: number; sodium: number; iron: number; calcium: number; vitC: number };
}

export const DISHES: Dish[] = (data as { dishes: Dish[] }).dishes;
export const DISH_SOURCE: string = (data as { source: string }).source;

/** Words that say how a dish is served, not what it is. */
const STOP = new Set(["with", "and", "ka", "ki", "ke", "the", "in", "of", "a", "aur", "wala", "wali", "style", "recipe", "simple", "easy", "homemade", "home", "made"]);
/** The same dish is spelled many ways; fold the common ones together on both sides. */
const FOLD: Record<string, string> = {
  gobi: "gobhi", parantha: "paratha", achaar: "achar", aachar: "achar", mutter: "matar", daal: "dal", dhal: "dal", rajmah: "rajma", halva: "halwa", puri: "poori",
  sabji: "sabzi", subji: "sabzi", khichri: "khichdi", khichuri: "khichdi", khitchdi: "khichdi", kadi: "kadhi", tarka: "tadka", baghar: "tadka", chilli: "chili",
  jeera: "zeera", panir: "paneer", alu: "aloo", kheema: "keema", pulav: "pulao", biriyani: "biryani", pakoda: "pakora", chawal: "rice", bhaat: "rice",
};
/** "Leela's dal tadka" is Leela's name for dal tadka: the possessive is not part of the dish. */
const tokens = (s: string) => new Set(words(s.replace(/[\p{L}]+['’]s\b/gu, " ")).map((w) => FOLD[w] ?? w).filter((w) => !STOP.has(w)));

const INDEX = DISHES.map((d) => ({ d, variants: [d.n, ...(d.a ?? [])].map(tokens).filter((t) => t.size) }));

/** The INDB dish a recipe name is (exact) or is nearly (close), or null. Only Latin-script names can match. */
export function matchDish(name: { hi: string; en: string }): { dish: Dish; match: "exact" | "close" } | null {
  const mine = [name.en, name.hi].map(tokens).filter((t) => t.size);
  let best: { dish: Dish; match: "exact" | "close"; score: number } | null = null;
  for (const r of mine) {
    for (const { d, variants } of INDEX) {
      for (const v of variants) {
        let shared = 0;
        for (const w of r) if (v.has(w)) shared++;
        if (!shared) continue;
        const exact = shared === r.size && shared === v.size;
        const close = shared >= 2 && shared / r.size >= 0.75 && shared / v.size >= 0.6;
        if (!exact && !close) continue;
        const score = (exact ? 10 : 0) + shared / r.size + shared / v.size;
        if (!best || score > best.score) best = { dish: d, match: exact ? "exact" : "close", score };
      }
    }
  }
  return best && { dish: best.dish, match: best.match };
}

/** How the recipe's calories sit beside INDB's serving of the same dish. */
export function referenceFor(l: RecipeLedger, ours: Pick<Nutrition, "servings" | "perServing">): NutritionReference | null {
  const m = matchDish(l.dish.name);
  if (!m) return null;
  const { dish, match } = m;
  const kcal = ours.perServing.kcal;
  const verdict: NutritionReference["verdict"] = !ours.servings
    ? "unknown"
    : dish.s.kcal >= kcal.lo * 0.7 && dish.s.kcal <= kcal.hi * 1.3
      ? "in_line"
      : dish.s.kcal < kcal.lo * 0.7
        ? "higher"
        : "lower";
  const { kcal: k, protein, carbs, fat, fibre, sodium, iron, calcium, vitC } = dish.s;
  return { code: dish.c, name: dish.n, db: "INDB 2024", serving: { unit: dish.u, grams: dish.g }, perServing: { kcal: k, protein, carbs, fat, fibre, sodium, iron, calcium, vitC }, match, verdict };
}
