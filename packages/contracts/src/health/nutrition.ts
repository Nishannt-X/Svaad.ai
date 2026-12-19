/**
 * Nutrition as honest ranges. Every number comes from the food table and the
 * amounts in the recipe; nothing is made up. Home measures (a katori, "do
 * chammach") are turned into gram ranges, vague amounts ("namak swaad
 * anusaar") get a usual home range that is labelled as such, and amounts that
 * were never given are left out and listed.
 */
import { countFromIngredientWords, countWord, latinDigits, type Bilingual, type Ingredient, type RecipeLedger } from "../ledger";
import { NUTRIENTS, type HealthTag, type MeasureUnit, type Nutrients, type Nutrition, type NutritionItem, type NutritionNote, type NutritionSummary, type Range, type Swap } from "../rest";
import { byKey, FOOD_SOURCE, matchByName, type Food, type NutrientKey } from "./foods";

type Grams = { range: Range; basis: NutritionItem["basis"]; why: string };

const r = (lo: number, hi = lo): Range => ({ lo, hi });
const scale = (x: Range, lo: number, hi = lo): Range => ({ lo: x.lo * lo, hi: x.hi * hi });
const round = (n: number) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);
const fmt = (x: Range, unit = "g") => (Math.abs(x.hi - x.lo) < 0.05 * Math.max(x.hi, 1) ? `${round(x.lo)} ${unit}` : `${round(x.lo)}–${round(x.hi)} ${unit}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Millilitres in one home measure. Kitchens differ, so each is a range. */
const ML: Record<string, Range> = {
  cup: r(200, 250),
  katori: r(120, 200),
  bowl: r(150, 250),
  glass: r(200, 300),
  handful: r(40, 80),
};
/**
 * The cook's own measures (her katori, chammach, glass or cup), learned on
 * camera or from her words. When given, they replace the generic ranges above.
 */
export type HomeMeasures = Partial<Record<MeasureUnit, { ml: Range; how: "camera" | "said" }>>;

const howWords = (how: "camera" | "said") => (how === "camera" ? "measured on camera" : "as she said");

/** A short fingerprint, so a cached result is worked out again after a new measurement. */
export function measuresKey(m?: HomeMeasures | null): string {
  if (!m) return "";
  return (Object.keys(m) as MeasureUnit[])
    .sort()
    .map((u) => `${u}:${round(m[u]!.ml.lo)}-${round(m[u]!.ml.hi)}`)
    .join(",");
}

const UNIT_ALIAS: Record<string, string> = {
  teaspoon: "tsp", "chhota chammach": "tsp", tablespoon: "tbsp", "bada chammach": "tbsp", chammach: "spoon", spoons: "spoon",
  cups: "cup", katoris: "katori", glasses: "glass", mutthi: "handful", handfuls: "handful",
  gram: "g", grams: "g", gm: "g", gms: "g", kilo: "kg", litre: "l", liter: "l", pieces: "piece", pc: "piece", nos: "piece",
  cloves: "clove", packets: "packet", pinches: "pinch", chutki: "pinch", inches: "inch",
  roti: "piece", rotis: "piece", chapati: "piece", chapatis: "piece", phulka: "piece", phulke: "piece", "रोटी": "piece",
  bunches: "bunch", gaddi: "bunch", "गड्डी": "bunch", sprig: "bunch", sprigs: "bunch",
};

/** Usual home amounts for a family-size dish, used only when the cook gave no number. */
const TYPICAL: { keys: string[]; grams: (f: Food) => Range; say: string }[] = [
  { keys: ["salt"], grams: () => r(3, 9), say: "½–1½ tsp" },
  { keys: ["ghee", "butter", "oil", "mustard_oil", "groundnut_oil", "coconut_oil", "olive_oil"], grams: (f) => scale(r(f.grams.tbsp ?? 13.6), 1, 3), say: "1–3 tbsp" },
  { keys: ["sugar", "jaggery", "honey"], grams: (f) => scale(r(f.grams.tsp ?? 4.2), 1, 3), say: "1–3 tsp" },
  { keys: ["turmeric", "red_chilli", "cumin", "coriander_powder", "garam_masala", "maggi_masala", "mustard_seeds", "fenugreek_seeds", "fennel", "ajwain", "amchur", "kasuri_methi"], grams: (f) => scale(r(f.grams.tsp ?? 2.5), 0.25, 1), say: "¼–1 tsp" },
  { keys: ["black_pepper", "cardamom", "black_cardamom", "cinnamon", "cloves", "bay_leaf", "saffron", "hing", "nutmeg", "mace"], grams: () => r(0.2, 2), say: "a pinch to a few pieces" },
  { keys: ["coriander_leaves", "mint"], grams: () => r(2, 8), say: "a garnish" },
  { keys: ["curry_leaves"], grams: () => r(0.5, 2), say: "a sprig" },
  { keys: ["green_chilli"], grams: () => r(5, 15), say: "1–3 chillies" },
  { keys: ["ginger", "garlic", "ginger_garlic_paste"], grams: () => r(5, 15), say: "1–3 tsp" },
  { keys: ["lemon"], grams: () => r(5, 15), say: "1–3 tsp of juice" },
];

function unitOf(u: string | null): string | null {
  if (!u) return null;
  const k = u.trim().toLowerCase();
  return UNIT_ALIAS[k] ?? k;
}

function spoonG(f: Food, which: "tsp" | "tbsp"): number | null {
  const g = f.grams[which];
  if (g) return g;
  return f.gPerMl ? f.gPerMl * (which === "tsp" ? 5 : 15) : null;
}

/** Grams for an amount in a unit, before any widening for how it was known. */
function measured(f: Food, amount: number, unit: string | null, mine?: HomeMeasures | null): Grams | null {
  const u = unitOf(unit);
  const own = mine && u ? mine[(u === "spoon" ? "chammach" : u) as MeasureUnit] : undefined;
  if (own && f.gPerMl && (u === "spoon" || u === "cup" || u === "katori" || u === "glass")) {
    const ml = scale(own.ml, amount);
    const g = scale(ml, f.gPerMl);
    const name = u === "spoon" ? "chammach" : u;
    return { range: g, basis: "household", why: `${amount} ${name} ≈ ${fmt(ml, "ml")} ≈ ${fmt(g)} (her ${name} ≈ ${fmt(own.ml, "ml")}, ${howWords(own.how)})` };
  }
  const a = amount;
  const dens = f.gPerMl ?? 1;
  switch (u) {
    case "g":
      return { range: r(a), basis: "exact", why: `${round(a)} g` };
    case "kg":
      return { range: r(a * 1000), basis: "exact", why: `${a} kg` };
    case "ml":
      return { range: r(a * dens), basis: "exact", why: `${round(a)} ml` };
    case "l":
      return { range: r(a * 1000 * dens), basis: "exact", why: `${a} l` };
    case "tsp":
    case "tbsp": {
      const g = spoonG(f, u);
      if (!g) return null;
      // Home spoons run from level to a little heaped.
      return { range: r(a * g, a * g * 1.3), basis: "household", why: `${a} ${u} ≈ ${fmt(r(a * g, a * g * 1.3))}` };
    }
    case "spoon": {
      const lo = spoonG(f, "tsp");
      const hi = spoonG(f, "tbsp");
      if (!lo || !hi) return null;
      return { range: r(a * lo, a * hi * 1.3), basis: "household", why: `${a} chammach (tsp or tbsp not said) ≈ ${fmt(r(a * lo, a * hi * 1.3))}` };
    }
    case "cup":
    case "katori":
    case "bowl":
    case "glass":
    case "handful": {
      if (!f.gPerMl) return null;
      const ml = scale(ML[u]!, a);
      const g = scale(ml, f.gPerMl);
      return { range: g, basis: "household", why: `${a} ${u} ≈ ${fmt(ml, "ml")} ≈ ${fmt(g)}` };
    }
    case "bunch": {
      // A market bunch: leafy greens are sold by the gaddi, herbs in small bunches.
      const per = ["spinach", "methi_leaves", "mustard_greens", "collard_greens"].includes(f.key) ? r(200, 350) : ["coriander_leaves", "mint"].includes(f.key) ? r(30, 80) : f.key === "curry_leaves" ? r(1, 3) : null;
      if (!per) return null;
      const g = scale(per, a);
      return { range: g, basis: "household", why: `${a} bunch ≈ ${fmt(g)}` };
    }
    case "pinch":
      return { range: r(0.2 * a, 0.5 * a), basis: "household", why: `${a} pinch ≈ ${fmt(r(0.2 * a, 0.5 * a))}` };
    case "inch":
      if (f.key !== "ginger" && f.key !== "ginger_garlic_paste") return null;
      return { range: r(5 * a, 10 * a), basis: "household", why: `${a} inch ≈ ${fmt(r(5 * a, 10 * a))}` };
    case "packet":
      if (f.key !== "instant_noodles" || !f.grams.piece) return null;
      return { range: r(a * f.grams.piece), basis: "household", why: `${plural(a, "packet")} of ${f.grams.piece} g` };
    case "clove":
    case "piece":
    case null: {
      const g = f.grams.piece;
      if (!g) return null;
      // Pieces vary in size: three-quarters to one and a quarter of USDA's medium one.
      const x = r(a * g * 0.75, a * g * 1.25);
      return { range: x, basis: "household", why: `${a} × about ${round(g)} g ≈ ${fmt(x)}` };
    }
    default:
      return null;
  }
}

const NUM: [RegExp, number][] = [
  [/(dedh|डेढ़|one and a half|1\.5)/i, 1.5],
  [/(dhai|ढाई|two and a half|2\.5)/i, 2.5],
  [/(aadh[aie]|आधा|आधी|half|½|0\.5)/i, 0.5],
  [/(^|\s)(do|दो|two|2)(\s|$)/i, 2],
  [/(^|\s)(teen|तीन|three|3)(\s|$)/i, 3],
  [/(^|\s)(char|chaar|चार|four|4)(\s|$)/i, 4],
];
const UNIT_WORDS: [RegExp, string][] = [
  [/(fistful|handful|mutth?i|मुट्ठी)/i, "handful"],
  [/(katori|कटोरी|bowl)/i, "katori"],
  [/(glass|gilas|गिलास)/i, "glass"],
  [/(chhot[aie]\s*(chamm?ach|चम्मच)|छोटा चम्मच|chai\s*(ka|wala)\s*chamm?ach|teaspoon|\btsp\b)/i, "tsp"],
  [/(bad[aie]\s*(chamm?ach|चम्मच)|बड़ा चम्मच|tablespoon|\btbsp\b)/i, "tbsp"],
  [/(chamm?ach|चम्मच|spoon)/i, "spoon"],
  [/(\bcup\b|कप)/i, "cup"],
  [/(pinch|chutki|चुटकी)/i, "pinch"],
  [/(bunch|gaddi|गड्डी)/i, "bunch"],
];

const METRIC = /(?:([\p{L}\p{M}]+)\s+|(\d+(?:\.\d+)?)\s*)(kg|kilo(?:gram)?s?|किलो(?:ग्राम)?|g|gms?|grams?|ग्राम|ml|millilit(?:er|re)s?|मिली(?:लीटर)?|l|lit(?:er|re)s?|ltr|लीटर)(?![\p{L}\p{M}])/iu;

/**
 * A weight or volume stated in the words ("one small piece 10 g", "250 ग्राम",
 * "आधा किलो"), or null when the words leave a doubt about which number it is:
 * a range ("200-250 g"), a part ("1/2 kg", "half a 500 g packet") or a multiple ("2 packets of 100 g").
 * With `several`, a multiple is read too, for comparing with a recorded amount.
 */
function metricFromWords(words: string, several = false): { amount: number; unit: "g" | "kg" | "ml" | "l" } | null {
  const t = latinDigits(words.trim());
  const m = METRIC.exec(t);
  if (!m) return null;
  const before = t.slice(0, m.index);
  // A number word is only trusted at the start: "hundred and ten grams" is not ten.
  if (m[1] ? before.trim() : /[\d.,/–-]\s*$|(?:^|\s)(?:to|se|से|or|ya|या)\s+$/i.test(before)) return null;
  const amount = countWord(m[1] ?? m[2]!);
  const others = `${before} ${t.slice(m.index + m[0].length)}`.split(/[^\p{L}\p{M}\p{N}.]+/u);
  if (!amount || (!several && others.some((w) => (countWord(w) ?? 1) !== 1))) return null;
  const u = m[3]!.toLowerCase();
  return { amount, unit: /^(?:k|कि)/.test(u) ? "kg" : /^(?:g|ग्)/.test(u) ? "g" : /^(?:m|मि)/.test(u) ? "ml" : "l" };
}

/**
 * The pieces and the weight she gave for them, in her words, when that weight
 * is the one counted: "one small piece 10 g" reads "1 small piece ≈ about 10 g".
 */
function pieceWeight(words: string, f: Food, counted: Range): string | null {
  const metric = metricFromWords(words, true);
  if (!metric || measured(f, metric.amount, metric.unit)?.range.lo !== counted.lo) return null;
  const t = latinDigits(words.trim());
  const before = t.slice(0, METRIC.exec(t)!.index).trim().replace(/[\s,(=≈~-]*(?:of|about|around|roughly|approx(?:imately)?|करीब|क़रीब|लगभग)?[\s,(=≈~-]*$/iu, "");
  const [first, ...piece] = before.split(/\s+/);
  const count = countWord(first ?? "");
  return count && count >= 1 && piece.length ? `${count} ${piece.join(" ")} ≈ about ${metric.amount} ${metric.unit}` : null;
}

/**
 * A measure read from the cook's words when no usable number and unit were
 * recorded: "a fistful", "mutthi bhar", "do chammach", "a lemon-sized ball",
 * "one small piece 10 g".
 */
export function measureFromWords(text: string): { amount: number; unit: string } | { grams: Range; say: string } | null {
  const t = latinDigits(text.trim());
  if (!t) return null;
  const metric = metricFromWords(t);
  if (metric) return metric;
  if (/(lemon|nimbu|नींबू)[-\s]*(sized|size|jitn[aie]|जितना|जितनी|bhar)/i.test(t) || /size of a (small )?lemon/i.test(t)) return { grams: r(15, 25), say: "a lemon-sized ball" };
  const unit = UNIT_WORDS.find(([re]) => re.test(t))?.[1];
  if (!unit) return null;
  const digits = /(\d+(?:\.\d+)?)/.exec(t);
  const amount = digits ? Number(digits[1]) : (NUM.find(([re]) => re.test(t))?.[1] ?? 1);
  return { amount, unit };
}

function typical(f: Food): Grams | null {
  const t = TYPICAL.find((x) => x.keys.includes(f.key));
  if (!t) return null;
  const g = t.grams(f);
  return { range: g, basis: "typical", why: `no amount given; counted as a usual ${t.say} (${fmt(g)})` };
}

/** Grams of one ingredient, or why it was left out. */
export function gramsFor(ing: Ingredient, f: Food, mine?: HomeMeasures | null): Grams | { range: null; why: string } {
  const q = ing.quantity;
  if (f.key === "water") return { range: r(0), basis: "exact", why: "water adds nothing" } as Grams;
  if (q.provenance === "missing") return { range: null, why: "the amount was never given" };
  const known = (grams: Grams): Grams => {
    const about = pieceWeight(q.text, f, grams.range);
    const m: Grams = about ? { ...grams, basis: "household", why: about } : grams;
    if (q.provenance === "seen") return { ...m, range: scale(m.range, 0.85, 1.15), why: `${m.why}, seen on camera (±15%)` };
    if (q.provenance === "estimated") return { ...m, range: scale(m.range, 0.7, 1.3), why: `${m.why}, an estimate (±30%)` };
    return m;
  };
  // A weight or volume she named beats any usual amount.
  const metric = metricFromWords(q.text);
  // A recorded count of two packets, or half of one, says the weight is not the whole amount.
  const whole = q.amount == null || q.amount === 1 || q.amount === metric?.amount;
  const stated = metric && whole ? measured(f, metric.amount, metric.unit) : null;
  if (q.amount != null && q.amount > 0) {
    const m = (q.unit ? null : stated) ?? measured(f, q.amount, q.unit, mine) ?? stated;
    if (m) return known(m);
    const t = typical(f);
    if (t) return { ...t, why: `"${q.text || `${q.amount} ${q.unit ?? ""}`.trim()}" has no known weight; counted as a usual amount (${fmt(t.range)})` };
    return { range: null, why: `no known weight for "${q.text || `${q.amount} ${q.unit ?? ""}`.trim()}"` };
  }
  if (stated) return known(stated);
  const count = q.text && !q.unit ? countFromIngredientWords(q.text, ing.name) : null;
  const w = count != null ? { amount: count, unit: "piece" } : q.text ? measureFromWords(q.text) : null;
  if (w) {
    const m = "grams" in w ? { range: w.grams, basis: "household" as const, why: `${w.say} ≈ ${fmt(w.grams)}` } : measured(f, w.amount, w.unit, mine);
    // A measure in words is never exact: widened like an estimate.
    if (m) return { ...m, range: scale(m.range, 0.7, 1.3), why: `"${q.text}": ${m.why} (±30%)` };
  }
  const t = typical(f);
  if (t) return q.text ? { ...t, why: `"${q.text}": ${t.why.replace(/^no amount given; /, "")}` } : t;
  return { range: null, why: q.text ? `"${q.text}" is not an amount` : "the amount was never given" };
}

const zero = (): Nutrients => Object.fromEntries(NUTRIENTS.map((k) => [k, r(0)])) as Nutrients;

function servingsOf(l: RecipeLedger): Range | null {
  const c = l.servings.count;
  const m = /(\d+)\s*(?:-|–|to|se)\s*(\d+)/.exec(l.servings.text ?? "");
  if (m) return r(Math.min(+m[1]!, +m[2]!), Math.max(+m[1]!, +m[2]!));
  return c && c > 0 ? r(c) : null;
}

/**
 * One ingredient line that names more than one food: "Salt and sugar",
 * "Mustard seeds and curry leaves", "Ghee or oil". Each part must be a food the
 * table knows by name, or the line is not split at all.
 */
export function compoundLine(name: { hi: string; en: string }): { foods: { part: string; food: Food }[]; either: boolean } | null {
  const en = (name.en || "").trim();
  const parts = en.split(/\s*(?:,|&|\+|\/|\band\b|\baur\b|\bor\b|\bya\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const found = parts.map((part) => ({ part, key: matchByName({ en: part, hi: "" }) }));
  if (found.some((x) => !x.key)) return null;
  return { foods: found.map((x) => ({ part: x.part, food: byKey.get(x.key!)! })), either: /\s(or|ya)\s|\//i.test(en) };
}

/**
 * Count a line that names several foods. "Or" means one of them: counted as the
 * first, and said so. "And" means all of them: a stated amount is shared evenly
 * between them (said so), and with no amount each gets its own usual range.
 */
function countCompound(ing: Ingredient, several: NonNullable<ReturnType<typeof compoundLine>>, whole: Nutrients, items: NutritionItem[], contrib: Contrib[], mine?: HomeMeasures | null) {
  const parts = several.either ? several.foods.slice(0, 1) : several.foods;
  // A weight in her words is for the whole line, so it is shared like a recorded amount.
  const q = { ...ing.quantity, ...(ing.quantity.unit ? null : metricFromWords(ing.quantity.text)) };
  const share = !several.either && q.amount != null && q.amount > 0 ? parts.length : 1;
  const total: Record<NutrientKey, Range> = Object.fromEntries(NUTRIENTS.map((k) => [k, r(0)])) as Record<NutrientKey, Range>;
  const grams = r(0);
  const whys: string[] = [];
  const done: Contrib[] = [];
  let typical = false;
  for (const { part, food } of parts) {
    // A shared amount no longer matches her words for the whole line, so only the number is passed on.
    const piece: Ingredient = share > 1 ? { ...ing, quantity: { ...q, amount: q.amount! / share, text: "" } } : ing;
    const g = gramsFor(piece, food, mine);
    whys.push(`${part}: ${g.why}`);
    if (!g.range) continue;
    if ((g as Grams).basis === "typical") typical = true;
    const n = Object.fromEntries(NUTRIENTS.map((k) => [k, r((g.range!.lo * food.per100g[k]) / 100, (g.range!.hi * food.per100g[k]) / 100)])) as Record<NutrientKey, Range>;
    for (const k of NUTRIENTS) {
      total[k].lo += n[k].lo;
      total[k].hi += n[k].hi;
    }
    grams.lo += g.range.lo;
    grams.hi += g.range.hi;
    done.push({ id: ing.id, key: food.key, name: { en: part, hi: part }, basis: (g as Grams).basis, n });
  }
  // All of the line or none of it: half a line would make the total look more complete than it is.
  const counted = done.length === parts.length ? done.length : 0;
  if (counted) {
    for (const k of NUTRIENTS) {
      whole[k].lo += total[k].lo;
      whole[k].hi += total[k].hi;
    }
    contrib.push(...done.filter((c) => c.key !== "water"));
  }
  const head = several.either
    ? `counted as ${parts[0]!.part}, the first of the options`
    : share > 1
      ? `the amount is shared evenly between ${several.foods.map((x) => x.part).join(" and ")}`
      : `each counted on its own`;
  items.push({
    ingredientId: ing.id,
    name: ing.name,
    food: parts.map((x) => x.food.source.description).join(" + "),
    db: [...new Set(parts.map((x) => x.food.source.db))].join(", "),
    approx: null,
    grams: counted ? { lo: round(grams.lo), hi: round(grams.hi) } : null,
    basis: counted ? (typical ? "typical" : "household") : "none",
    why: `${head}. ${whys.join("; ")}`,
    kcal: counted ? { lo: Math.round(total.kcal.lo), hi: Math.round(total.kcal.hi) } : null,
  });
}

export interface Computed extends Omit<Nutrition, "recipeId" | "version" | "computedAt" | "reference"> {}

/**
 * Compute nutrition for a ledger. `foods` maps ingredient id → food key (or
 * null when no food in the table fits). `mine` is the cook's own measures,
 * when she has any; without it the generic household ranges are used.
 */
export function computeNutrition(l: RecipeLedger, foods: Map<string, string | null>, mine?: HomeMeasures | null): Computed {
  const whole = zero();
  const items: NutritionItem[] = [];
  const contrib: Contrib[] = [];

  for (const ing of l.ingredients) {
    const key = foods.get(ing.id) ?? null;
    const f = key ? byKey.get(key) : undefined;
    const several = !f ? compoundLine(ing.name) : null;
    if (several) {
      countCompound(ing, several, whole, items, contrib, mine);
      continue;
    }
    if (!f) {
      items.push({ ingredientId: ing.id, name: ing.name, food: null, db: null, approx: null, grams: null, basis: "none", why: "not in the food table yet", kcal: null });
      continue;
    }
    const g = gramsFor(ing, f, mine);
    if (!g.range) {
      items.push({ ingredientId: ing.id, name: ing.name, food: f.source.description, db: f.source.db, approx: f.source.approx ?? null, grams: null, basis: "none", why: g.why, kcal: null });
      continue;
    }
    const grams = g.range;
    const n = Object.fromEntries(NUTRIENTS.map((k) => [k, r((grams.lo * f.per100g[k]) / 100, (grams.hi * f.per100g[k]) / 100)])) as Record<NutrientKey, Range>;
    for (const k of NUTRIENTS) {
      whole[k].lo += n[k].lo;
      whole[k].hi += n[k].hi;
    }
    if (f.key !== "water") contrib.push({ id: ing.id, key: f.key, name: ing.name, basis: (g as Grams).basis, n });
    items.push({
      ingredientId: ing.id,
      name: ing.name,
      food: f.source.description,
      db: f.source.db,
      approx: f.source.approx ?? null,
      grams: { lo: round(grams.lo), hi: round(grams.hi) },
      basis: (g as Grams).basis,
      why: g.why,
      kcal: { lo: Math.round(n.kcal.lo), hi: Math.round(n.kcal.hi) },
    });
  }

  const servings = servingsOf(l);
  const per = zero();
  for (const k of NUTRIENTS) {
    per[k] = servings ? r(whole[k].lo / servings.hi, whole[k].hi / servings.lo) : { ...whole[k] };
  }
  const tidy = (x: Nutrients) => Object.fromEntries(NUTRIENTS.map((k) => [k, { lo: round(x[k].lo), hi: round(x[k].hi) }])) as Nutrients;

  // How much to trust it: gaps that could carry calories, guesses, and how wide the range is.
  const gaps = items.filter((i) => i.basis === "none" && !/water/.test(i.why)).length;
  const mid = (x: Range) => (x.lo + x.hi) / 2;
  const totalMid = mid(whole.kcal) || 1;
  const typicalShare = contrib.filter((c) => c.basis === "typical").reduce((s, c) => s + mid(c.n.kcal), 0) / totalMid;
  const spread = (whole.kcal.hi - whole.kcal.lo) / totalMid;
  const confidence: Nutrition["confidence"] =
    gaps === 0 && typicalShare < 0.15 && spread < 0.4 ? "good" : gaps >= 3 || typicalShare > 0.4 || spread > 0.8 || !contrib.length ? "very_rough" : "rough";

  const { highlights, swaps } = advise(per, whole, servings, contrib);
  return { servings, perServing: tidy(per), whole: tidy(whole), items, confidence, highlights, swaps, source: FOOD_SOURCE };
}

/** Daily reference amounts used only to put a serving in proportion. */
const DAILY = { sodium: 2000, satFat: 20, sugar: 25, protein: 50, fibre: 25 };

interface Contrib {
  id: string;
  key: string;
  name: Bilingual;
  basis: NutritionItem["basis"];
  n: Record<NutrientKey, Range>;
}

function top(contrib: Contrib[], k: NutrientKey) {
  const mid = (x: Range) => (x.lo + x.hi) / 2;
  const total = contrib.reduce((s, c) => s + mid(c.n[k]), 0);
  const best = [...contrib].sort((a, b) => mid(b.n[k]) - mid(a.n[k]))[0];
  return best && total > 0 ? { ...best, share: mid(best.n[k]) / total } : null;
}

const nm = (b: Bilingual) => ({ en: b.en || b.hi, hi: b.hi || b.en });

function advise(per: Nutrients, whole: Nutrients, servings: Range | null, contrib: Contrib[]) {
  const highlights: NutritionNote[] = [];
  const swaps: Swap[] = [];
  const has = (...keys: string[]) => contrib.some((c) => keys.includes(c.key));
  /** The ingredient a swap is about: the first of these foods the recipe has, in this order. */
  const idOf = (...keys: string[]) => {
    for (const k of keys) {
      const c = contrib.find((x) => x.key === k);
      if (c) return c.id;
    }
    return null;
  };
  const pct = (v: number, d: number) => Math.round((v / d) * 100);
  const energy = top(contrib, "kcal");
  // Salt "to taste" is counted as a usual amount. That is shown, but it is never grounds for advice.
  const guessedSodium = top(contrib, "sodium")?.basis === "typical";

  if (!servings) {
    highlights.push({ kind: "info", text: { en: "Servings were not given, so these numbers are for the whole dish.", hi: "कितने लोगों के लिए है, यह नहीं बताया गया, इसलिए ये आँकड़े पूरी डिश के हैं।" } });
  }
  if (energy && energy.share >= 0.3) {
    const n = nm(energy.name);
    highlights.push({ kind: "info", text: { en: `Most of the energy comes from ${n.en} (about ${pct(energy.share, 1)}%).`, hi: `ज़्यादातर कैलोरी ${n.hi} से आती है (लगभग ${pct(energy.share, 1)}%)।` } });
  }
  if (servings) {
    if (per.sodium.hi >= 700) {
      highlights.push({ kind: guessedSodium ? "info" : "watch", text: { en: `Salt: ${fmt(per.sodium, "mg")} sodium a serving, up to ${pct(per.sodium.hi, DAILY.sodium)}% of the WHO daily limit (2,000 mg).`, hi: `नमक: हर हिस्से में ${fmt(per.sodium, "mg")} सोडियम, WHO की रोज़ की सीमा (2,000 mg) का ${pct(per.sodium.hi, DAILY.sodium)}% तक।` } });
    }
    if (per.satFat.hi >= 7) {
      const s = top(contrib, "satFat");
      const from = s ? nm(s.name) : null;
      highlights.push({ kind: "watch", text: { en: `Saturated fat: ${fmt(per.satFat)} a serving${from ? `, mostly from ${from.en}` : ""}.`, hi: `सैचुरेटेड फ़ैट: हर हिस्से में ${fmt(per.satFat)}${from ? `, ज़्यादातर ${from.hi} से` : ""}।` } });
    }
    if (per.sugar.hi >= 15) {
      highlights.push({ kind: "watch", text: { en: `Sugar: ${fmt(per.sugar)} a serving.`, hi: `चीनी: हर हिस्से में ${fmt(per.sugar)}।` } });
    }
    if (per.protein.lo >= 10) {
      const p = top(contrib, "protein");
      const from = p ? nm(p.name) : null;
      highlights.push({ kind: "good", text: { en: `Good protein: ${fmt(per.protein)} a serving${from ? `, mostly from ${from.en}` : ""}.`, hi: `अच्छा प्रोटीन: हर हिस्से में ${fmt(per.protein)}${from ? `, ज़्यादातर ${from.hi} से` : ""}।` } });
    }
    if (per.fibre.lo >= 5) {
      highlights.push({ kind: "good", text: { en: `Good fibre: ${fmt(per.fibre)} a serving.`, hi: `अच्छा फ़ाइबर: हर हिस्से में ${fmt(per.fibre)}।` } });
    }
  }

  const sat = top(contrib, "satFat");
  const heavySat = servings ? per.satFat.hi >= 7 : whole.satFat.hi >= 25;
  if (heavySat && sat && ["ghee", "butter"].includes(sat.key) && sat.share >= 0.4) {
    swaps.push({ en: "Use half the ghee or butter and make up the rest with oil; the taste stays close.", hi: "आधा घी या मक्खन लें और बाकी तेल; स्वाद लगभग वैसा ही रहता है।", ingredientId: sat.id });
  }
  if (heavySat && has("cream")) swaps.push({ en: "Thick curd or milk can stand in for part of the cream.", hi: "मलाई की जगह कुछ हिस्सा गाढ़ा दही या दूध डाल सकते हैं।", ingredientId: idOf("cream") });
  if (!guessedSodium && (servings ? per.sodium.hi >= 700 : whole.sodium.hi >= 2500) && has("salt", "instant_noodles", "maggi_masala", "soy_sauce", "ketchup")) {
    const ingredientId = idOf("instant_noodles", "maggi_masala", "salt", "soy_sauce", "ketchup");
    swaps.push(
      has("instant_noodles", "maggi_masala")
        ? { en: "Use half the tastemaker sachet and add vegetables; most of the salt is in the sachet.", hi: "मसाले का आधा पैकेट डालें और सब्ज़ियाँ मिलाएँ; ज़्यादातर नमक पैकेट में ही होता है।", ingredientId }
        : { en: "Add salt near the end and taste first; a squeeze of lemon or a pinch of amchur brings brightness with less salt.", hi: "नमक आख़िर में चखकर डालें; नींबू या चुटकी भर अमचूर से कम नमक में भी स्वाद खिलता है।", ingredientId },
    );
  }
  if ((servings ? per.sugar.hi >= 15 : whole.sugar.hi >= 50) && has("sugar", "jaggery", "condensed_milk")) {
    swaps.push({ en: "Cut the sugar by a quarter; most people do not notice.", hi: "चीनी एक चौथाई कम कर दें; ज़्यादातर लोगों को पता भी नहीं चलता।", ingredientId: idOf("sugar", "jaggery", "condensed_milk") });
  }
  const fat = top(contrib, "fat");
  if (fat && ["oil", "mustard_oil", "groundnut_oil", "coconut_oil"].includes(fat.key) && (servings ? per.fat.hi >= 15 : whole.fat.hi >= 60)) {
    swaps.push({ en: "In a non-stick pan about half the oil is enough for the tadka.", hi: "नॉन-स्टिक कढ़ाई में तड़के के लिए आधा तेल भी काफ़ी है।", ingredientId: fat.id });
  }
  if (has("maida") && !has("atta")) swaps.push({ en: "Swap part of the maida for atta for more fibre.", hi: "ज़्यादा फ़ाइबर के लिए कुछ मैदे की जगह आटा लें।", ingredientId: idOf("maida") });
  return { highlights, swaps: swaps.slice(0, 3) };
}

/**
 * The claims this recipe has earned, per serving. Conservative on purpose:
 * "high protein" and "high fibre" use the low end of the range (anything left
 * uncounted could only add to them); "light" and "low salt" use the high end
 * and need every ingredient counted. A very rough estimate earns nothing.
 */
export function healthTags(n: Pick<Nutrition, "servings" | "perServing" | "items" | "confidence">): HealthTag[] {
  if (!n.servings || n.confidence === "very_rough") return [];
  const v = n.perServing;
  const complete = !n.items.some((i) => i.basis === "none");
  const tags: HealthTag[] = [];
  if (v.protein.lo >= 10) tags.push("high_protein");
  if (v.fibre.lo >= 5) tags.push("high_fibre");
  if (complete && v.kcal.hi <= 250) tags.push("light");
  if (complete && v.sodium.hi <= 400) tags.push("low_salt");
  return tags;
}

/** The compact form for cards and covers; null when nothing could be counted. */
export function summarize(n: Pick<Nutrition, "servings" | "perServing" | "whole" | "items" | "confidence">): NutritionSummary | null {
  if (!n.items.some((i) => i.basis !== "none" && i.food)) return null;
  // A very rough count with gaps (the dosa batter itself uncounted) would print a misleading "about 20 kcal".
  if (n.confidence === "very_rough" && n.items.some((i) => i.basis === "none")) return null;
  const v = n.servings ? n.perServing : n.whole;
  const rd = (x: Range): Range => ({ lo: Math.round(x.lo), hi: Math.round(x.hi) });
  return { kcal: rd(v.kcal), protein: rd(v.protein), perServing: !!n.servings, tags: healthTags(n) };
}

/** Nutrition for a ledger by name matching alone (no model, no storage): for cards, samples and cook-along. */
export function nutritionOfLedger(l: RecipeLedger): Computed {
  return computeNutrition(l, new Map(l.ingredients.map((i) => [i.id, matchByName(i.name)])));
}

/** The swaps that are about an ingredient this step uses. */
export function swapsForStep(step: { ingredientIds: string[] }, swaps: Swap[]): Swap[] {
  return swaps.filter((s) => s.ingredientId && step.ingredientIds.includes(s.ingredientId));
}
