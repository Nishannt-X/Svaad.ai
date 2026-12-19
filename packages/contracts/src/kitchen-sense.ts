/**
 * Kitchen sense: finds recipe facts that do not make kitchen sense (3 kg of
 * salt for 4, a cup of hing, deep frying for an hour, 40 cooker whistles,
 * dried rajma that is never boiled hard) and turns each one into a polite
 * doubt for the cook.
 *
 * It never changes an amount. A quantity is never invented: the checker only
 * asks, and the cook's answer is what goes into the recipe.
 *
 * Pure and deterministic, so the service runs it after every ledger change and
 * the browser runs it for demo and sample books. Import as
 * "@svaad/contracts/kitchen-sense" (it pulls in the food table).
 *
 * The rules are general, never about one recipe, and conservative: a missed
 * doubt costs less than nagging a cook who is right. Amount checks compare the
 * LOW end of an amount's gram range with an upper limit (and the high end with
 * a lower limit), so a vague or estimated amount gets the benefit of the doubt.
 */
import { countWord, honestProvenance, isUnheardQuantityText, type Bilingual, type Ingredient, type RecipeLedger, type Step } from "./ledger";
import { byKey, matchByName, type Food } from "./health/foods";
import { compoundLine, gramsFor } from "./health/nutrition";

export interface Check {
  /** Stable for the same problem on the same item, so it is never asked twice. */
  id: string;
  /** "ask" may be asked during the call; "note" is only shown on the review page. */
  severity: "ask" | "note";
  /** Ingredient or step id the doubt is about, when there is one. */
  refId: string | null;
  about: "ingredient" | "step" | "servings" | "other";
  /** A short spoken-style question for the cook (Devanagari Hindi and English). */
  text: Bilingual;
  /** Plain English reason, for the review page. */
  why: string;
}

/**
 * Every threshold in one place. Each is far past what a home kitchen does, so
 * only a mishearing or a slip of the tongue trips it.
 */
export const LIMITS = {
  /** Salt in one serving. WHO's adult limit is under 5 g of salt a whole day; 10 g in one serving is a mishearing. */
  saltPerServingG: 10,
  /** A ground or whole spice in one serving (turmeric, chilli, cumin, garam masala ...). */
  spicePerServingTbsp: 1,
  /** Strong spices used by the pinch (hing, saffron, nutmeg, mace) in one serving. */
  strongSpicePerServingTsp: 1,
  /** Ghee, butter or oil in one serving. A rich home curry uses 10-30 g. */
  fatPerServingG: 60,
  /** With a deep-frying step most of the oil stays in the kadhai, so only an absurd amount is asked about. */
  fatPerServingDeepFryG: 500,
  /** Sugar, jaggery or honey in one serving. Even a rich mithai stays well under this. */
  sugarPerServingG: 200,
  /** All food in one serving, water left out. */
  totalPerServingMaxG: 1500,
  /** All food in one serving, only checked when every amount could be weighed. */
  totalPerServingMinG: 20,
  /** One batch in hot oil. */
  deepFryMaxSec: 30 * 60,
  /** Pressure-cooker whistles for one step. Even whole urad or old chana takes far fewer. */
  whistlesMax: 15,
  /** A single cooking step (soaking, fermenting, marinating, setting and drying are left out). */
  longStepMaxSec: 6 * 60 * 60,
  /** Time on high heat in one step before it is worth asking. */
  highHeatMaxSec: 45 * 60,
  /** Hard boil for dried kidney beans (see the food-safety note below). */
  rajmaBoilMinSec: 10 * 60,
  /** When servings are unknown, upper limits are scaled as if the dish fed this many, so only absurd amounts trip. */
  unknownServingsAssumed: 10,
} as const;

// ---------------------------------------------------------------- food kinds

const SPICES = new Set([
  "turmeric", "red_chilli", "cumin", "coriander_powder", "garam_masala", "maggi_masala", "mustard_seeds", "fenugreek_seeds",
  "fennel", "ajwain", "amchur", "kasuri_methi", "black_pepper", "cardamom", "black_cardamom", "cinnamon", "cloves", "bay_leaf",
  "rasam_powder", "sambar_powder", "poppy_seeds",
]);
const STRONG_SPICES = new Set(["hing", "saffron", "nutmeg", "mace"]);
const FATS = new Set(["ghee", "butter", "oil", "mustard_oil", "groundnut_oil", "coconut_oil", "olive_oil"]);
const SWEET = new Set(["sugar", "jaggery", "honey"]);

/** Units a pinch-sized spice cannot come in at home. */
const BULK_UNITS = new Set(["kg", "l"]);
/** Units a strong spice (hing, saffron) cannot come in at home. */
const LARGE_UNITS = new Set(["kg", "l", "cup", "katori", "bowl", "glass", "handful"]);
const UNIT_ALIAS: Record<string, string> = { kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", litre: "l", liter: "l", litres: "l", liters: "l", ltr: "l", cups: "cup", katoris: "katori", glasses: "glass", mutthi: "handful", handfuls: "handful" };
const unitOf = (u: string | null) => (u ? (UNIT_ALIAS[u.trim().toLowerCase()] ?? u.trim().toLowerCase()) : null);

const MEAT = /(chicken|murg|मुर्ग|mutton|gosht|गोश्त|मटन|lamb|goat|keema|qeema|कीमा|fish|machh|मछली|prawn|shrimp|jhinga|झींगा|\begg|anda\b|ande\b|अंडा|अंडे|pork|beef|meat|मांस)/i;
const RAJMA = /(rajma|राजमा|kidney bean)/i;
const CANNED = /(canned|tinned|\btin\b|can of|डिब्बा|डिब्बे|boiled rajma|उबले राजमा|uble rajma)/i;
const RICE = /(\brice\b|chawal|chaawal|चावल|भात|\bbhaat\b|biryani|बिरयानी|pulao|पुलाव)/i;

// ---------------------------------------------------------------- step kinds

const DEEP_FRY = /(deep[- ]?fr(y|ied|ying)|तलें|तलिए|तलना|तल लें|तल लो|तल लीजिए|\btal (lo|lein|len|lijiye|na)\b|\btalna\b|\btalo\b)/i;
const PRESSURE = /(pressure|cooker|कुकर|whistle|सीटी|seeti|siti)/i;
const BOIL = /(boil|simmer|cook|ubal|ubaal|उबाल|उबालें|पका|पकाएँ|pak(a|ne|ao)|khaul|खौल)/i;
/** Steps that are long by nature and not cooking on a flame. */
const LONG_BY_NATURE = /(soak|bhigo|भिगो|ferment|khameer|ख़मीर|खमीर|marinat|rest|set\b|overnight|raat bhar|रात भर|freez|fridge|refrigerat|chill|dry|sukha|सुखा|sun|धूप|dhoop|pickle|achaar|अचार|culture|jamne|जमने|jama)/i;
const WARM = /(warm|garam|गरम|गर्म|room temp|bahar|बाहर|out on the|counter)/i;
const LONG_WAIT = /(overnight|raat bhar|रात भर|hours|hrs|ghante|घंटे|next day|agle din|अगले दिन|leftover|bacha|बचा|बासी|baasi)/i;
// "तल" only at the start of a word: it is also inside "पतला" (thin) and "बोतल" (bottle).
const COOKING = /(?<!\p{L})(?:(?:boil|simmer|deep[- ]?fry|fry|roast|cook|saut[ée]|steam|grill)(?:ing)?|bak(?:e|ing))(?!\p{L}|\s+(?:pan|oil|pot|water)(?!\p{L}))|उबाल|सिमर|पका(?:ए|इए|इये|ओ|एँ|ना|\s*ले|\s*लो|\s*ली|\s*दे|\s*दो)|पकने|(?:^|[^\p{L}\p{M}])तल|भून|सेंक|बेक|भाप/iu;
/** Time spent here is waiting, not cooking: "marinate for 30 minutes, then cook". */
const SOAKING = /soak|bhigo|भिगो|marinat|मैरिनेट|मेरिनेट|ferment|khameer|ख़मीर|खमीर/i;
/** Adds to what is already in the pot, so the time is for everything in it. */
const ADDS = /(?<!\p{L})(?:add|mix|stir in)(?!\p{L})|डाल|मिला/iu;
const INLINE_DONE = /\buntil\b|\btill\b|\b(?:seconds?|minutes?|hours?|whistles?)\b|जब तक|सेकंड|मिनट|घंटे|सीटी/i;

const name = (i: Ingredient): Bilingual => ({ hi: i.name.hi || i.name.en, en: i.name.en || i.name.hi });
const stepText = (s: Step) => [s.action.en, s.action.hi, s.durationText ?? "", ...s.tips.flatMap((t) => [t.en, t.hi])].join(" \n ");
const amountText = (i: Ingredient) => i.quantity.text || `${i.quantity.amount ?? ""} ${i.quantity.unit ?? ""}`.trim();
const minutes = (sec: number) => (sec >= 3600 ? `${Math.round((sec / 3600) * 10) / 10} h` : `${Math.round(sec / 60)} min`);
const minutesHi = (sec: number) => (sec >= 3600 ? `${Math.round((sec / 3600) * 10) / 10} घंटे` : `${Math.round(sec / 60)} मिनट`);
const hasFinishDetail = (s: Step) => !!((s.durationSec ?? 0) > 0 || s.durationText || (s.timedSec ?? 0) > 0 || s.sensoryCues.length || INLINE_DONE.test(stepText(s)));

/** A cooking step that never says how long it takes or how to tell it is done. */
export const cookingWithoutEnd = (s: Step) => s.heat !== "off" && COOKING.test(stepText(s)) && !hasFinishDetail(s) && !PRESSURE.test(stepText(s));

/** The step itself says how meat, fish or eggs get cooked through. Beating or marinating for a time does not. */
const cooksThrough = (s: Step) =>
  PRESSURE.test(stepText(s)) ||
  ((COOKING.test(stepText(s)) || (!!s.heat && s.heat !== "off")) && (SOAKING.test(stepText(s)) ? s.sensoryCues.length > 0 : hasFinishDetail(s)));

function foodOf(i: Ingredient): Food | null {
  if (compoundLine(i.name)) return null; // "salt and sugar": two foods, no single amount to judge
  const k = matchByName(i.name);
  return k ? (byKey.get(k) ?? null) : null;
}

/** Servings as a range; null when the cook has not said. */
function servingsOf(l: RecipeLedger): { lo: number; hi: number } | null {
  const m = /(\d+)\s*(?:-|–|to|se)\s*(\d+)/.exec(l.servings.text ?? "");
  if (m) return { lo: Math.min(+m[1]!, +m[2]!), hi: Math.max(+m[1]!, +m[2]!) };
  const c = l.servings.count;
  return c && c > 0 ? { lo: c, hi: c } : null;
}

/** Grams of a stated amount, or null when it was not stated with a weighable number. */
function statedGrams(i: Ingredient, f: Food | null): { lo: number; hi: number } | null {
  const q = i.quantity;
  if (!f || q.provenance === "missing" || q.amount == null || q.amount <= 0) return null;
  const g = gramsFor(i, f);
  if (g.range == null || !("basis" in g) || g.basis === "typical") return null;
  return g.range;
}

/**
 * True when the cook stated an amount, but what was stored does not tell how
 * much: a count that the food table cannot turn into a weight ("one Amul",
 * "one ladle"). It is worth one question. The model judges the wording itself
 * (see qty_unclear), so a recorded unit counts as clear, and so does an amount
 * she left vague on purpose. A missing amount has its own question.
 */
export function unclearAmount(i: Ingredient): boolean {
  const q = i.quantity;
  if (i.optional || honestProvenance(q.provenance, q.text, q.amount) !== "said") return false;
  if (q.amount == null && isUnheardQuantityText(q.text)) return true;
  const count = q.amount ?? countWord(q.text.trim().split(/\s+/)[0] ?? "");
  const f = foodOf(i);
  if (!count || count <= 0 || q.unit?.trim() || !f) return false; // an amount of zero is a check of its own
  if (q.amount == null && f.grams.piece) return false; // "दो अंडे": counted one by one
  const g = gramsFor(i, f);
  return g.range == null || ("basis" in g && g.basis === "typical");
}

/** Whistles named in a step ("5 whistles", "पाँच सीटी", "5 seeti"). */
function whistles(s: Step): number | null {
  const m = /(\d+)\s*(whistles?|सीटी|सीटियाँ|seeti|siti)/i.exec(`${s.durationText ?? ""} ${s.action.en} ${s.action.hi}`);
  return m ? Number(m[1]) : null;
}

export interface CheckOptions {
  /**
   * The recipe is finished (session end, review page). Turns on the rules that
   * judge what is absent, such as a meat step with no time or sign of done,
   * which would be premature while the cook is still talking.
   */
  final?: boolean;
}

/** Every kitchen-sense doubt for a recipe, at most one per ingredient or step. */
export function kitchenSense(l: RecipeLedger, o: CheckOptions = {}): Check[] {
  const out: Check[] = [];
  const taken = new Set<string>();
  const add = (c: Check) => {
    const k = c.refId ?? c.id;
    if (taken.has(k)) return;
    taken.add(k);
    out.push(c);
  };

  const serv = servingsOf(l);
  const servHi = serv?.hi ?? LIMITS.unknownServingsAssumed;
  const forN: Bilingual = serv ? { en: ` for ${serv.hi}`, hi: `${serv.hi} लोगों के लिए ` } : { en: "", hi: "" };
  const deepFry = l.steps.some((s) => DEEP_FRY.test(stepText(s)));
  const foods = new Map(l.ingredients.map((i) => [i.id, foodOf(i)] as const));

  // ---- servings
  if (l.servings.provenance !== "missing" && l.servings.count != null && l.servings.count <= 0) {
    add({ id: "servings-zero", severity: "ask", refId: null, about: "servings", why: `Servings recorded as ${l.servings.count}.`, text: { en: "How many people does this feed?", hi: "यह कितने लोगों के लिए बनता है?" } });
  }

  // ---- ingredients
  for (const i of l.ingredients) {
    const q = i.quantity;
    if (q.provenance === "missing") continue;
    const n = name(i);
    const said = amountText(i);
    if (q.amount != null && q.amount <= 0) {
      add({ id: `amount-zero:${i.id}`, severity: "ask", refId: i.id, about: "ingredient", why: `${n.en} is recorded as ${q.amount}${q.unit ? " " + q.unit : ""}, which is no amount at all.`, text: { en: `How much ${n.en} goes in?`, hi: `${n.hi} कितना डालना है?` } });
      continue;
    }
    const f = foods.get(i.id) ?? null;
    if (!f) continue;
    const u = unitOf(q.unit);
    if (u && ((SPICES.has(f.key) && BULK_UNITS.has(u)) || (STRONG_SPICES.has(f.key) && LARGE_UNITS.has(u)))) {
      add({ id: `unit-misfit:${i.id}`, severity: "ask", refId: i.id, about: "ingredient", why: `${n.en} is used by the pinch or spoon, but the unit recorded is "${q.unit}".`, text: { en: `I noted ${said} of ${n.en}. Did you mean spoons or a pinch?`, hi: `मैंने ${n.hi} ${said} लिखा है। क्या आपका मतलब चम्मच या चुटकी था?` } });
      continue;
    }
    const g = statedGrams(i, f);
    if (!g) continue;
    const per = g.lo / servHi;
    const tbsp = f.grams.tbsp ?? (f.grams.tsp ? f.grams.tsp * 3 : 7);
    const tsp = f.grams.tsp ?? tbsp / 3;
    let limit: { g: number; what: string } | null = null;
    if (f.key === "salt") limit = { g: LIMITS.saltPerServingG, what: `${LIMITS.saltPerServingG} g of salt` };
    else if (SPICES.has(f.key)) limit = { g: LIMITS.spicePerServingTbsp * tbsp, what: `${LIMITS.spicePerServingTbsp} tbsp` };
    else if (STRONG_SPICES.has(f.key)) limit = { g: LIMITS.strongSpicePerServingTsp * tsp, what: `${LIMITS.strongSpicePerServingTsp} tsp` };
    else if (FATS.has(f.key)) limit = deepFry ? { g: LIMITS.fatPerServingDeepFryG, what: `${LIMITS.fatPerServingDeepFryG} g even with deep frying` } : { g: LIMITS.fatPerServingG, what: `${LIMITS.fatPerServingG} g` };
    else if (SWEET.has(f.key)) limit = { g: LIMITS.sugarPerServingG, what: `${LIMITS.sugarPerServingG} g` };
    if (limit && per > limit.g) {
      add({
        id: `amount-high:${i.id}`,
        severity: "ask",
        refId: i.id,
        about: "ingredient",
        why: `${said} of ${n.en} is at least ${Math.round(g.lo)} g, over ${limit.what} a serving${serv ? ` for ${serv.hi} servings` : ` even if it fed ${servHi}`}.`,
        text: { en: `${said} of ${n.en}${forN.en} sounds like a lot. Is that right, or did I hear it wrong?`, hi: `${forN.hi}${said} ${n.hi} काफ़ी ज़्यादा लग रहा है। क्या यह सही है, या मैंने गलत सुना?` },
      });
    }
  }

  // ---- whole dish
  {
    let lo = 0;
    let hi = 0;
    let allWeighed = l.ingredients.length >= 2;
    let water = false;
    for (const i of l.ingredients) {
      const f = foods.get(i.id) ?? null;
      if (f?.key === "water" || /(water|paani|pani|पानी)/i.test(`${i.name.en} ${i.name.hi}`)) {
        water = true;
        continue;
      }
      const g = statedGrams(i, f);
      if (!g) {
        if (i.quantity.provenance !== "missing" || !i.optional) allWeighed = false;
        continue;
      }
      lo += g.lo;
      hi += g.hi;
    }
    if (lo / servHi > LIMITS.totalPerServingMaxG) {
      add({ id: "total-high", severity: "ask", refId: null, about: "servings", why: `The amounts add up to at least ${Math.round(lo / 100) / 10} kg of food, over ${LIMITS.totalPerServingMaxG / 1000} kg a serving${serv ? ` for ${serv.hi}` : ` even for ${servHi}`}.`, text: { en: serv ? `This makes a lot of food for ${serv.hi}. How many people does it feed?` : "This makes a lot of food. How many people does it feed?", hi: serv ? `${serv.hi} लोगों के लिए यह बहुत ज़्यादा खाना है। यह कितने लोगों के लिए बनता है?` : "यह बहुत सारा खाना बनता है। कितने लोगों के लिए है?" } });
    }
    const drink = /(drink|beverage|sharbat|tea|chai|coffee|juice)/i.test(l.dish.category ?? "");
    if (serv && l.servings.provenance !== "estimated" && allWeighed && !water && !drink && hi > 0 && hi / serv.lo < LIMITS.totalPerServingMinG) {
      add({ id: "total-low", severity: "ask", refId: null, about: "servings", why: `All the amounts add up to at most ${Math.round(hi)} g, under ${LIMITS.totalPerServingMinG} g a serving for ${serv.lo}.`, text: { en: `Is this really enough for ${serv.lo} people?`, hi: `क्या यह सच में ${serv.lo} लोगों के लिए काफ़ी है?` } });
    }
  }

  // ---- steps
  const ingIds = new Set(l.ingredients.map((i) => i.id));
  for (const s of l.steps) {
    const txt = stepText(s);
    const d = s.durationSec;
    if (d != null && d <= 0 && s.durationProvenance !== "missing") {
      add({ id: `duration-zero:${s.id}`, severity: "ask", refId: s.id, about: "step", why: `Step ${s.order} has a time of ${d} s.`, text: { en: `How long does step ${s.order} take?`, hi: `चरण ${s.order} में कितनी देर लगती है?` } });
      continue;
    }
    const w = whistles(s);
    if (w != null && w > LIMITS.whistlesMax) {
      add({ id: `whistles:${s.id}`, severity: "ask", refId: s.id, about: "step", why: `Step ${s.order} says ${w} pressure-cooker whistles; even hard pulses need far fewer than ${LIMITS.whistlesMax}.`, text: { en: `${w} whistles in the cooker, is that right?`, hi: `कुकर में ${w} सीटी, क्या यह सही है?` } });
      continue;
    }
    if (d != null && d > LIMITS.deepFryMaxSec && DEEP_FRY.test(txt) && !LONG_BY_NATURE.test(txt)) {
      add({ id: `fry-long:${s.id}`, severity: "ask", refId: s.id, about: "step", why: `Step ${s.order} deep fries for ${minutes(d)}; one batch in hot oil takes minutes, not over ${minutes(LIMITS.deepFryMaxSec)}.`, text: { en: `Frying for ${minutes(d)}, is that right, or is it in batches?`, hi: `${minutesHi(d)} तक तलना, क्या यह सही है, या थोड़ा-थोड़ा करके?` } });
      continue;
    }
    if (d != null && d > LIMITS.longStepMaxSec && !LONG_BY_NATURE.test(txt)) {
      add({ id: `step-long:${s.id}`, severity: "ask", refId: s.id, about: "step", why: `Step ${s.order} takes ${minutes(d)} on the stove, over ${minutes(LIMITS.longStepMaxSec)}.`, text: { en: `Step ${s.order} takes ${minutes(d)}, is that right?`, hi: `चरण ${s.order} में ${minutesHi(d)}, क्या यह सही है?` } });
      continue;
    }
    if (d != null && s.heat === "high" && d > LIMITS.highHeatMaxSec && !PRESSURE.test(txt) && !LONG_BY_NATURE.test(txt)) {
      add({ id: `high-heat-long:${s.id}`, severity: "ask", refId: s.id, about: "step", why: `Step ${s.order} is on high heat for ${minutes(d)}; most food burns long before that.`, text: { en: `High heat for ${minutes(d)}, is that right, or does the flame go down?`, hi: `${minutesHi(d)} तेज़ आँच पर, क्या यह सही है, या आँच धीमी होती है?` } });
      continue;
    }
    const unknown = s.ingredientIds.filter((id) => !ingIds.has(id));
    if (unknown.length) {
      add({ id: `step-unknown-ingredient:${s.id}`, severity: "note", refId: s.id, about: "step", why: `Step ${s.order} refers to ${unknown.length} ingredient${unknown.length > 1 ? "s" : ""} no longer in the list.`, text: { en: `Step ${s.order} uses something that is not in the ingredients. What is it?`, hi: `चरण ${s.order} में कुछ ऐसा है जो सामग्री में नहीं है। वह क्या है?` } });
    }
  }

  // ---- food safety
  // Dried red kidney beans contain a lectin (phytohaemagglutinin) that soaking
  // does not remove: "Cook pre-soaked kidney beans by boiling vigorously for at
  // least 10 minutes" (a pressure cooker does this; a slow cooker does not).
  // Health Canada, "Lectins in Dry Legumes":
  // https://www.canada.ca/en/health-canada/services/food-nutrition/food-safety/chemical-contaminants/natural-toxins/lectins-legumes.html
  for (const i of l.ingredients) {
    const f = foods.get(i.id);
    if (!(f?.key === "rajma" || RAJMA.test(`${i.name.en} ${i.name.hi}`)) || CANNED.test(`${i.name.en} ${i.name.hi} ${i.quantity.text} ${i.prep?.en ?? ""} ${i.prep?.hi ?? ""}`)) continue;
    if (!l.steps.length) continue;
    const touches = (s: Step) => s.ingredientIds.includes(i.id) || RAJMA.test(stepText(s));
    const safe = l.steps.some((s) => PRESSURE.test(stepText(s)) || (BOIL.test(stepText(s)) && (s.durationSec ?? 0) >= LIMITS.rajmaBoilMinSec));
    if (safe) continue;
    const shortBoil = l.steps.some((s) => touches(s) && BOIL.test(stepText(s)) && !LONG_BY_NATURE.test(stepText(s)) && s.durationSec != null && s.durationSec < LIMITS.rajmaBoilMinSec);
    if (!shortBoil && !o.final) continue;
    add({
      id: `rajma-boil:${i.id}`,
      severity: "ask",
      refId: i.id,
      about: "ingredient",
      why: "Dried rajma (kidney beans) must be boiled hard for at least 10 minutes or pressure-cooked to destroy a natural toxin (lectin); no step does that yet (Health Canada).",
      text: { en: "Is the rajma pressure-cooked, or boiled hard for at least ten minutes?", hi: "राजमा कुकर में पकते हैं, या कम से कम दस मिनट तेज़ उबालते हैं?" },
    });
  }

  // Meat, poultry, fish and eggs must be cooked thoroughly: WHO "Five Keys to
  // Safer Food", key 3 "cook thoroughly"
  // (https://www.who.int/publications/i/item/9789241594639); the middle should
  // reach 70 °C for 2 minutes (UK Food Standards Agency, "Cooking your food":
  // https://www.gov.uk/government/publications/cooking-your-food/cooking-your-food).
  // A recipe that never says how long or how to tell it is done cannot teach that.
  if (o.final) {
    for (const i of l.ingredients) {
      if (!MEAT.test(`${i.name.en} ${i.name.hi}`) && !["chicken", "mutton", "fish", "prawns", "egg"].includes(foods.get(i.id)?.key ?? "")) continue;
      const usesOf = (x: Ingredient) => (s: Step) => s.ingredientIds.includes(x.id) || [x.name.en, x.name.hi].some((n) => n && stepText(s).toLowerCase().includes(n.toLowerCase()));
      const uses = usesOf(i);
      const first = l.steps.findIndex(uses);
      if (first < 0) continue;
      // Later cooking steps count too ("add the tomato, simmer 20 minutes"), unless they cook something else ("boil the rice").
      const others = l.ingredients.filter((x) => x.id !== i.id && foods.get(x.id)?.key !== "water");
      const related = l.steps.slice(first).filter((s) => uses(s) || (COOKING.test(stepText(s)) && (ADDS.test(stepText(s)) || !others.some((x) => usesOf(x)(s)))));
      const told = related.some(cooksThrough);
      if (told) continue;
      const n = name(i);
      add({ id: `meat-done:${i.id}`, severity: "ask", refId: i.id, about: "ingredient", why: `No step says how long ${n.en} cooks or how to tell it is done; meat, fish and eggs must be cooked through (WHO Five Keys to Safer Food).`, text: { en: `For the ${n.en}, how do you know when it’s done?`, hi: `${n.hi} पकने का कैसे पता चलता है?` } });
    }
  }

  // Rice can carry Bacillus cereus spores: "The longer cooked rice takes to cool
  // and is left at room temperature, the more likely it is that the bacteria will
  // produce a toxin"; chill it "ideally within 1 hour" and eat it within 24 hours.
  // Food Standards Scotland: https://www.foodstandards.gov.scot/consumers/food-safety/at-home/rice
  const hasRice = l.ingredients.some((i) => ["rice", "rice_cooked"].includes(foods.get(i.id)?.key ?? "") || RICE.test(`${i.name.en} ${i.name.hi}`)) || RICE.test(`${l.dish.name.en} ${l.dish.name.hi}`);
  if (hasRice) {
    const texts = [...l.steps.map((s) => ({ ref: s.id as string | null, t: stepText(s) })), ...l.tips.map((t) => ({ ref: t.stepId, t: `${t.text.en} \n ${t.text.hi}` }))];
    const hit = texts.find((x) => WARM.test(x.t) && LONG_WAIT.test(x.t) && !/(fridge|refrigerat|फ्रिज|फ़्रिज)/i.test(x.t));
    if (hit) {
      add({ id: "rice-kept-warm", severity: "ask", refId: null, about: "other", why: "Cooked rice kept warm or out for hours can make people ill (Bacillus cereus toxin); it should be chilled, ideally within an hour, and kept in the fridge (Food Standards Scotland).", text: { en: "Is the leftover rice kept warm for long? It is safer cooled and kept in the fridge.", hi: "क्या बचे चावल देर तक गरम या बाहर रखे जाते हैं? उन्हें ठंडा करके फ्रिज में रखना ज़्यादा सुरक्षित है।" } });
    }
  }

  // ---- completeness notes (review page only)
  if (o.final && l.steps.some((s) => s.ingredientIds.length)) {
    const used = new Set(l.steps.flatMap((s) => s.ingredientIds));
    for (const i of l.ingredients) {
      if (used.has(i.id) || i.optional || i.quantity.provenance === "missing") continue;
      // Water goes in everywhere and is rarely named in a step.
      if (foods.get(i.id)?.key === "water" || /(water|paani|pani|पानी)/i.test(`${i.name.en} ${i.name.hi}`)) continue;
      const n = name(i);
      if (l.steps.some((s) => (n.en && stepText(s).toLowerCase().includes(n.en.toLowerCase())) || (n.hi && stepText(s).includes(n.hi)))) continue;
      add({ id: `unused:${i.id}`, severity: "note", refId: i.id, about: "ingredient", why: `${n.en} is in the ingredients, but no step uses it.`, text: { en: `When does the ${n.en} go in?`, hi: `${n.hi} कब डालते हैं?` } });
    }
  }

  return out;
}

/** The open question a check becomes in the ledger. Its id is derived from the check id, so it is added once. */
export function checkQuestionId(c: Pick<Check, "id">): string {
  return `ks_${c.id}`;
}

/**
 * Brings a ledger's kitchen-sense questions in line with the current checks:
 * adds a question for each new check that has none yet (in any status, so a
 * doubt the cook answered or skipped is never asked again) and is not already
 * an open question for the same item, and marks a check question answered
 * when its problem is gone (the cook corrected it). Returns the new checks.
 * Never touches an amount.
 */
export function applyChecks(l: RecipeLedger, checks: Check[], o: { severities?: Check["severity"][]; source?: "rules" | "model" } = {}): { ledger: RecipeLedger; added: Check[]; resolved: string[] } {
  const want = new Set(o.severities ?? ["ask", "note"]);
  const ledger = structuredClone(l);
  const added: Check[] = [];
  const resolved: string[] = [];
  const live = new Set(checks.map(checkQuestionId));
  // Only the rules can say a problem is gone: a model doubt stays until the cook answers it.
  for (const q of (o.source ?? "rules") === "rules" ? ledger.openQuestions : []) {
    if (q.check?.source === "rules" && (q.status === "open" || q.status === "asked") && !live.has(q.id)) {
      q.status = "answered";
      resolved.push(q.id);
    }
  }
  for (const c of checks) {
    if (!want.has(c.severity)) continue;
    const qid = checkQuestionId(c);
    if (ledger.openQuestions.some((q) => q.id === qid)) continue;
    // Something is already being asked about this item (a missing amount, another doubt): one question at a time.
    if (c.refId && ledger.openQuestions.some((q) => q.refId === c.refId && (q.status === "open" || q.status === "asked"))) continue;
    ledger.openQuestions.push({ id: qid, about: c.about, refId: c.refId, question: c.text, status: "open", askedCount: 0, check: { severity: c.severity, why: c.why, source: o.source ?? "rules" } });
    added.push(c);
  }
  return { ledger, added, resolved };
}
