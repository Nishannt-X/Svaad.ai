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
  /** One of IFCT's other raw foods: matched only when no named kitchen food fits. */
  generic?: boolean;
}

export const FOODS: Food[] = (table as { foods: Food[] }).foods;
export const FOOD_SOURCE: string = (table as { source: string }).source;
export const byKey = new Map(FOODS.map((f) => [f.key, f]));

/** Fold plurals and the y/i spellings together: chillies, chilli, chilly → chilli; tomatoes → tomato. */
const stem = (t: string) => {
  let w = t.length > 4 && t.endsWith("oes") ? t.slice(0, -2) : t.length > 4 && t.endsWith("ies") ? t.slice(0, -2) : t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t;
  if (w.length > 3 && w.endsWith("y")) w = w.slice(0, -1) + "i";
  return w;
};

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

const ALIASES = FOODS.flatMap((f) => f.names.map((n) => ({ key: f.key, w: new Set(words(n)), len: n.length, generic: !!f.generic }))).filter((a) => a.w.size);

/** Words that describe the state of a food, not which food it is. */
const MODIFIERS = new Set(
  ["fresh", "dry", "dried", "chopped", "finely", "sliced", "grated", "boiled", "raw", "ripe", "whole", "split", "small", "big", "large", "medium", "kashmiri", "desi",
   "refined", "cold", "hot", "plain", "salted", "unsalted", "homemade", "organic", "crushed", "ground", "roasted", "soaked", "sprouted", "peeled", "kachcha", "kacha",
   "pakka", "powder", "atta", "flour", "keema", "minced", "mince", "piece", "pieces", "ka", "ki", "ke", "का", "की", "के", "and", "aur", "or", "of", "the", "a", "few", "some",
   "hara", "hari", "fish", "meat", "cut", "halved", "halves", "quartered", "diced", "cubed", "julienned", "shredded", "mashed", "pureed", "thin", "thinly",
   "thick", "long", "round", "slit", "deseeded", "seedless", "tender", "baby", "mixed", "assorted", "optional", "taste", "garnish", "garnishing", "tempering", "tadka"].map((w) => stem(w)),
);
/** Words that turn one food into a very different one: chawli beans vs chawli leaves, chicken vs chicken liver. */
const IDENTITY = new Set(["leaves", "leaf", "patta", "patte", "saag", "liver", "kidney", "brain", "heart", "tongue", "oil", "tel", "juice", "ras", "milk", "doodh", "water", "pani"].map((w) => stem(w)));
const LINKS = new Set(["ka", "ki", "ke", "का", "की", "के"]);
/** Every word a food is known by, including its source description. */
const OWN_WORDS = new Map(FOODS.map((f) => [f.key, new Set([...f.names, f.source.description].flatMap((n) => words(n)))]));
/** One-word names of named kitchen foods ("potato", "aloo"), to notice a second food in an ingredient's name. */
const SINGLE_WORD_FOODS = new Set(ALIASES.filter((a) => !a.generic && a.w.size === 1 && !MODIFIERS.has([...a.w][0]!)).map((a) => [...a.w][0]!));

type Hit = { key: string; cover: number; forward: boolean; generic: boolean; len: number; w: Set<string> };
const better = (a: Hit, b: Hit) =>
  a.cover !== b.cover ? a.cover > b.cover : a.forward !== b.forward ? a.forward : a.generic !== b.generic ? !a.generic : a.forward ? a.len > b.len : a.len < b.len;

/**
 * The food an ingredient is, by name, or null when the name does not settle it
 * (the model is asked then, where there is one).
 *
 * A food matches when all of its name's words are in the ingredient's name
 * ("mustard oil" in "sarson ka tel / mustard oil"), or when the ingredient's
 * words are all in exactly one food's name ("moth" in "moth bean"). The match
 * covering most of the ingredient's words wins; then a whole-name match over a
 * partial one; then the named kitchen foods over IFCT's other raw foods.
 * A word left over that changes the food ("leaves", "liver", "oil"), or an
 * unknown word in "X ka Y", makes the answer uncertain.
 */
export function matchByName(name: { hi: string; en: string }, allowPartialName = true): string | null {
  let best: Hit | null = null;
  let bestTokens: string[] = [];
  let bestSide = "";
  for (const side of [name.en, name.hi]) {
    const tokens = words(side);
    // "Fish" or "Atta" on its own is the food itself, not a description of one.
    const described = tokens.filter((t) => !MODIFIERS.has(t));
    const core = new Set(described.length ? described : tokens);
    if (!core.size) continue;
    const reverse = new Map<string, Hit>();
    for (const a of ALIASES) {
      let inHay = true;
      for (const w of a.w) if (!tokens.includes(w)) { inHay = false; break; }
      let cover = 0;
      for (const w of core) if (a.w.has(w)) cover++;
      if (inHay && cover) {
        const h = { key: a.key, cover, forward: true, generic: a.generic, len: a.len, w: a.w };
        if (!best || better(h, best)) { best = h; bestTokens = tokens; bestSide = side; }
      } else if (allowPartialName && cover === core.size) {
        // The ingredient's words all sit inside this food's longer name.
        const h = { key: a.key, cover, forward: false, generic: a.generic, len: a.len, w: a.w };
        const prev = reverse.get(a.key);
        if (!prev || better(h, prev)) reverse.set(a.key, h);
      }
    }
    // A partial name is only trusted when it points at one food: "dal" could be any of them.
    if (reverse.size) {
      const ranked = [...reverse.values()].sort((a, b) => (better(a, b) ? -1 : 1));
      const top = ranked[0]!;
      const tied = ranked.filter((h) => h.generic === top.generic && !better(top, h) && !better(h, top));
      if (tied.length === 1 && (!best || better(top, best))) { best = top; bestTokens = tokens; bestSide = side; }
    }
  }
  if (!best) return null;
  const left = bestTokens.filter((t) => !best!.w.has(t) && !MODIFIERS.has(t) && !LINKS.has(t));
  // "Methi leaves" is fine (the food is fenugreek leaves); "chawli leaves" is not (the food is the bean).
  const own = OWN_WORDS.get(best.key)!;
  if (left.some((t) => IDENTITY.has(t) && !own.has(t))) return null;
  // "Potato and cauliflower" names two foods: counting one of them would be wrong.
  if (left.some((t) => SINGLE_WORD_FOODS.has(t) && !own.has(t))) return null;
  // "Salt and something else": a joined line with words this food does not explain is more than this food.
  if (left.some((t) => !own.has(t)) && /\b(and|or|aur|ya)\b|[&+/]|और|या/i.test(bestSide)) return null;
  for (let i = 1; i < bestTokens.length; i++) if (LINKS.has(bestTokens[i]!) && left.includes(bestTokens[i - 1]!)) return null;
  return best.key;
}

/** The cache key for an ingredient name: the same words map to the same food. */
export const nameKey = (name: { hi: string; en: string }) => `${words(name.en).join(" ")}|${words(name.hi).join(" ")}`;
