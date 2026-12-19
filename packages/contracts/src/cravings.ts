/**
 * Cravings and meal times for "What can I make?". Every recipe carries hidden
 * meal tags (breakfast, lunch, snack, dinner) and taste tags (spicy, sweet,
 * ...). The cook never sees them. The finder uses them to put the dishes that
 * suit the moment first: the craving the user picked and the meal the clock
 * suggests.
 *
 * Tags come from the ledger when the scribe recorded them, otherwise they are
 * worked out here from the category, the dish name and the ingredients. The
 * rules are deliberately plain keyword and ingredient checks, so the sample
 * archive and older recipes get sensible tags without a model call.
 *
 * Import through "@svaad/contracts/fridge".
 */
import { z } from "zod";
import { matchByName } from "./health/foods";
import { MEALS, TASTES, type Meal, type RecipeLedger, type Taste } from "./ledger";

export { MEALS, TASTES, Meal, Taste } from "./ledger";

// ---------------------------------------------------------------- clock

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * When each meal starts, as "HH:MM" local time; each lasts until the next
 * one starts. Late night is snack time (a midnight craving is rarely a full
 * meal); null turns it off, so dinner runs until breakfast. A user sets these
 * in their profile; they stay on the device.
 */
export const MealTimes = z.object({
  breakfast: HHMM,
  lunch: HHMM,
  snack: HHMM,
  dinner: HHMM,
  lateNight: HHMM.nullable(),
});
export type MealTimes = z.infer<typeof MealTimes>;

export const DEFAULT_MEAL_TIMES: MealTimes = { breakfast: "05:00", lunch: "11:00", snack: "16:00", dinner: "19:00", lateNight: "23:00" };

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The starts in day order, each with the meal it begins. */
function slots(t: MealTimes): [number, Meal][] {
  const s: [number, Meal][] = [[minutes(t.breakfast), "breakfast"], [minutes(t.lunch), "lunch"], [minutes(t.snack), "snack"], [minutes(t.dinner), "dinner"]];
  if (t.lateNight) s.push([minutes(t.lateNight), "snack"]);
  return s;
}

/**
 * Times that make a day: all different, and in the order breakfast, lunch,
 * snack, dinner, late night going round the clock once (late night may fall
 * after midnight, before breakfast).
 */
export function validMealTimes(t: MealTimes): boolean {
  if (!MealTimes.safeParse(t).success) return false;
  const starts = slots(t).map(([m]) => m);
  if (new Set(starts).size !== starts.length) return false;
  // Going round once means the times drop back exactly once, wrapping from the last to the first.
  const drops = starts.filter((m, i) => m > starts[(i + 1) % starts.length]!).length;
  return drops === 1;
}

/** The meal a local time suggests, using the user's meal times when they make sense. */
export function mealAt(date: Date, times: MealTimes = DEFAULT_MEAL_TIMES): Meal {
  const now = date.getHours() * 60 + date.getMinutes();
  const s = slots(validMealTimes(times) ? times : DEFAULT_MEAL_TIMES);
  // The latest start not after now; before the day's first start, the last slot of the previous day.
  let best: [number, Meal] | null = null;
  let last = s[0]!;
  for (const slot of s) {
    if (slot[0] <= now && (!best || slot[0] > best[0])) best = slot;
    if (slot[0] > last[0]) last = slot;
  }
  return (best ?? last)[1];
}

// ---------------------------------------------------------------- labels

type Bi = { en: string; hi: string };

/** Button labels and the phrase used in the results heading. */
export const TASTE_LABELS: Record<Taste, { label: Bi; some: Bi }> = {
  spicy: { label: { en: "Spicy", hi: "तीखा" }, some: { en: "Something spicy", hi: "कुछ तीखा" } },
  sweet: { label: { en: "Sweet", hi: "मीठा" }, some: { en: "Something sweet", hi: "कुछ मीठा" } },
  savory: { label: { en: "Savory", hi: "नमकीन" }, some: { en: "Something savory", hi: "कुछ नमकीन" } },
  tangy: { label: { en: "Tangy", hi: "चटपटा" }, some: { en: "Something tangy", hi: "कुछ चटपटा" } },
  crunchy: { label: { en: "Crunchy", hi: "कुरकुरा" }, some: { en: "Something crunchy", hi: "कुछ कुरकुरा" } },
  light: { label: { en: "Light", hi: "हल्का" }, some: { en: "Something light", hi: "कुछ हल्का" } },
  rich: { label: { en: "Rich & creamy", hi: "मलाईदार" }, some: { en: "Something rich", hi: "कुछ मलाईदार" } },
  cooling: { label: { en: "Cooling", hi: "ठंडा" }, some: { en: "Something cooling", hi: "कुछ ठंडा" } },
};

export const MEAL_LABELS: Record<Meal, { label: Bi; for: Bi }> = {
  breakfast: { label: { en: "Breakfast", hi: "सुबह का नाश्ता" }, for: { en: "for breakfast", hi: "सुबह के नाश्ते के लिए" } },
  lunch: { label: { en: "Lunch", hi: "दोपहर का खाना" }, for: { en: "for lunch", hi: "दोपहर के खाने के लिए" } },
  snack: { label: { en: "Snack", hi: "शाम का नाश्ता" }, for: { en: "for a snack", hi: "नाश्ते के लिए" } },
  dinner: { label: { en: "Dinner", hi: "रात का खाना" }, for: { en: "for dinner", hi: "रात के खाने के लिए" } },
};

// ---------------------------------------------------------------- inference

// Dish-name keywords in English and Hinglish, matched as whole words with
// simple endings ("pakoras", "mirchi", "crispy"), so "butter" does not match
// "butternut"; and in Hindi. Matched against the lowercased dish name, so
// "Tara's kanda poha" finds "poha".
const kw = (latin: string, hindi: string) => new RegExp(`\\b(?:${latin})(?:s|es|ies|i|a|y|d)?\\b|${hindi}`);
const NAME = {
  breakfast: kw("poha|upma|idli|dosa|uttapam|paratha|parantha|thepla|chilla|cheela|omelet|omelette|bhurji|sheera|dalia|daliya|porridge|oats|pongal|appam|pesarattu|puri bhaji", "पोहा|उपमा|इडली|डोसा|पराठा|थेपला|चीला|ऑमलेट|दलिया"),
  snack: kw("pakora|pakoda|bhajji|bhajia|samosa|chaat|tikki|bhel|chivda|namkeen|cutlet|kachori|vada|dhokla|sandwich|noodle|maggi|chakli|mathri|makhana|sundal|frankie", "पकौड़|पकोड़|समोसा|चाट|टिक्की|भेल|कचौरी|वड़ा|ढोकला|मठरी"),
  sweet: kw("halwa|halva|kheer|payasam|ladoo|laddu|barfi|burfi|gulab|jalebi|rasgulla|kesari|shrikhand|kulfi|mithai|phirni|sewai|seviyan|malpua|peda|rabri|sheera|sweet|sharbat|thandai|shake", "हलवा|हलुआ|खीर|लड्डू|बर्फ़ी|बर्फी|मिठाई|जलेबी|सेवइयाँ|शीरा|रबड़ी|शरबत|ठंडाई"),
  spicy: kw("mirch|chilli|chili|spicy|teekh|tikha|vindaloo|chettinad|kolhapuri|achar|pickle|thecha|pepper", "मिर्च|तीख|अचार|ठेचा"),
  tangy: kw("chaat|khatt|imli|tamarind|rasam|tenga|kadhi|nimbu|lemon|lime|amla|kokum|sour|achar|pickle|chutney|panna", "खट्ट|इमली|रसम|कढ़ी|नींबू|चटनी|अचार|पन्ना"),
  crunchy: kw("pakora|pakoda|bhajji|bhajia|samosa|chakli|mathri|kachori|crisp|papad|bhel|chivda|vada|dosa|tikki|cutlet|fritter|chips|chikki", "पकौड़|पकोड़|समोसा|कचौरी|पापड़|वड़ा|डोसा|चकली|मठरी|चिक्की"),
  rich: kw("makhani|makhan|butter|malai|shahi|korma|kofta|mughlai|nihari|biryani|rabri|cream", "मखनी|मलाई|शाही|कोरमा|कोफ्ता|बिरयानी|रबड़ी"),
  cooling: kw("lassi|chaas|chhach|raita|sharbat|shikanji|nimbu pani|thandai|kulfi|kokum|sol kadhi|buttermilk|salad|panna", "छाछ|लस्सी|रायता|शरबत|शिकंजी|नींबू पानी|ठंडाई|कुल्फी|सलाद|पन्ना"),
  light: kw("khichdi|khichuri|khichri|soup|salad|rasam|idli|dhokla|sprout|dalia|daliya|stew|thoran|poriyal|upma|poha", "खिचड़ी|खिचुड़ी|सूप|सलाद|रसम|इडली|ढोकला|दलिया|पोहा|उपमा"),
  hotDrink: kw("chai|tea|coffee|kadha|kahwa|soup", "चाय|कॉफ़ी|काढ़ा|सूप"),
};

const RICH_KEYS = ["ghee", "butter", "cream", "khoa", "condensed_milk", "cashew", "almond", "paneer", "coconut_milk", "pistachio"];
const TANGY_KEYS = ["tamarind", "lemon", "amchur", "raw_mango", "vinegar"];
const MAIN_COURSES = new Set(["dal", "curry", "sabzi", "rice", "bread"]);

/** Recipe text and ingredient keys, as the rules below read them. */
function facts(l: Pick<RecipeLedger, "dish" | "ingredients" | "steps">) {
  // "Sweet corn" and "sweet potato" name an ingredient, not a sweet dish.
  const name = `${l.dish.name.en} ${l.dish.name.hi}`.toLowerCase().replace(/\bsweet ?(?:corn|potato)/g, "");
  const steps = l.steps.map((s) => `${s.action.en} ${s.action.hi}`).join(" ").toLowerCase();
  const keys = new Map<string, number | null>();
  for (const i of l.ingredients) {
    const key = matchByName(i.name);
    if (key && !keys.has(key)) keys.set(key, i.quantity.unit === "tbsp" ? (i.quantity.amount ?? 1) * 3 : i.quantity.amount);
  }
  return { name, steps, keys, category: (l.dish.category ?? "").toLowerCase() };
}

/** How hot the chillies make it: count of green or whole red chillies, a tablespoon of powder as three. */
function chilliHeat(keys: Map<string, number | null>) {
  let heat = 0;
  for (const k of ["green_chilli", "red_chilli"]) if (keys.has(k)) heat += Math.max(1, keys.get(k) ?? 1);
  return heat;
}

export function inferMeals(l: Pick<RecipeLedger, "dish" | "ingredients" | "steps">): Meal[] {
  const { name, category } = facts(l);
  const meals = new Set<Meal>();
  if (category === "breakfast" || NAME.breakfast.test(name)) meals.add("breakfast");
  if (category === "snack" || NAME.snack.test(name)) meals.add("snack");
  if (category === "sweet" || category === "dessert") meals.add("snack");
  // Chai with breakfast, a cold drink with lunch, either in the evening.
  if (category === "drink") meals.add(NAME.hotDrink.test(name) ? "breakfast" : "lunch").add("snack");
  // Mains, and anything not otherwise placed, are lunch and dinner food.
  // Pickles and chutneys go with a meal; they are never one.
  if (MAIN_COURSES.has(category) || (!meals.size && category !== "pickle" && category !== "chutney")) meals.add("lunch").add("dinner");
  return MEALS.filter((m) => meals.has(m));
}

export function inferTastes(l: Pick<RecipeLedger, "dish" | "ingredients" | "steps">): Taste[] {
  const { name, steps, keys, category } = facts(l);
  const has = (list: string[]) => list.filter((k) => keys.has(k)).length;
  const tastes = new Set<Taste>();

  const hotDrink = category === "drink" && (NAME.hotDrink.test(name) || keys.has("tea"));
  // Sugar alone does not make a dish sweet: poha and nimbu pani take a little.
  const sweet = category === "sweet" || category === "dessert" || NAME.sweet.test(name) || keys.has("khoa") || keys.has("condensed_milk");
  if (sweet) tastes.add("sweet");
  // Namkeen: anything that is not a sweet, a drink or a pickle.
  if (!sweet && category !== "drink" && category !== "pickle") tastes.add("savory");

  // Most savoury Indian food has some chilli; "spicy" means it leads.
  if (!sweet && (NAME.spicy.test(name) || category === "pickle" || chilliHeat(keys) >= 3 || (keys.has("green_chilli") && keys.has("red_chilli")))) tastes.add("spicy");

  if (NAME.tangy.test(name) || category === "chutney" || category === "pickle" || (!sweet && has(TANGY_KEYS) > 0)) tastes.add("tangy");

  // Fish fried crisp and then simmered in a gravy is not a crunchy dish.
  const gravy = category === "curry" || category === "dal";
  const fried = !gravy && /deep[- ]?fr|crisp|कुरकुर|तलें|तल ल/.test(steps);
  if (NAME.crunchy.test(name) || fried || (!gravy && (keys.has("peanuts") || keys.has("sesame") || keys.has("makhana")))) tastes.add("crunchy");

  // A milk-and-ghee sweet (halwa, kheer) is rich even without cream or nuts.
  const rich = NAME.rich.test(name) || has(RICH_KEYS) >= 2 || (sweet && (keys.has("ghee") || keys.has("milk")));
  if (rich) tastes.add("rich");

  if (!hotDrink && (NAME.cooling.test(name) || category === "drink" || (keys.has("curd") && keys.size <= 4 && !fried))) tastes.add("cooling");

  if (!rich && !fried && !sweet && (NAME.light.test(name) || category === "dal" || category === "drink")) tastes.add("light");
  if (category === "drink" && !rich && !hotDrink) tastes.add("light");

  return TASTES.filter((t) => tastes.has(t));
}

/** The recipe's meal and taste tags: the scribe's when it recorded them, otherwise inferred. */
export function dishTags(l: Pick<RecipeLedger, "dish" | "ingredients" | "steps">): { meals: Meal[]; tastes: Taste[] } {
  return {
    meals: l.dish.meals?.length ? l.dish.meals : inferMeals(l),
    tastes: l.dish.tastes?.length ? l.dish.tastes : inferTastes(l),
  };
}

// ---------------------------------------------------------------- fit

/**
 * How well a dish suits the moment: 2 for the craving, 1 for the meal. A
 * craving the user chose outweighs the clock, so a sweet dish at lunch (2)
 * ranks above a lunch dish that is not sweet (1).
 */
export function fitOf(tags: { meals: readonly Meal[]; tastes: readonly Taste[] }, want: { craving?: Taste | null; meal?: Meal | null }): number {
  return (want.craving && tags.tastes.includes(want.craving) ? 2 : 0) + (want.meal && tags.meals.includes(want.meal) ? 1 : 0);
}
