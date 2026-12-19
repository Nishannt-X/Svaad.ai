/**
 * Recipe ledger: the structured recipe state that the agent builds during a
 * capture session and that every other surface (review, book, marketplace,
 * cook-along) reads.
 *
 * Rule: a quantity is never invented. Every quantity carries a provenance:
 *   said      - the cook said it ("do chammach")
 *   seen      - read from a camera frame
 *   estimated - the cook gave an approximation ("andaaz se", "thoda sa") or the
 *               agent derived it from something she said; `text` keeps her words
 *   missing   - not known yet
 */
import { z } from "zod";

export const LANGS = ["hi", "en", "hinglish"] as const;
export const Lang = z.enum(LANGS);
export type Lang = z.infer<typeof Lang>;

/** Text in both languages. Either side can be empty while a session is live. */
export const Bilingual = z.object({
  hi: z.string().default(""),
  en: z.string().default(""),
});
export type Bilingual = z.infer<typeof Bilingual>;

export const Provenance = z.enum(["said", "seen", "estimated", "missing"]);
export type Provenance = z.infer<typeof Provenance>;

/**
 * Where a value came from: the cook's own words at a moment of a session, or
 * the camera picture it was seen in. Shown when someone taps the value.
 */
export const Evidence = z.object({
  sessionId: z.string().nullable().default(null),
  /** Seconds into that session. */
  t: z.number().nullable().default(null),
  /** What the cook said, verbatim from speech recognition. */
  words: z.string().default(""),
  /** The camera picture it was seen in (storage key), when there is one. */
  frameKey: z.string().nullable().default(null),
  /** Short-lived URL for that picture. */
  frameUrl: z.string().nullish(),
  /** live = during the call; review = Svaad's second look after it; cook = the cook's own edit. */
  via: z.enum(["live", "review", "cook"]).default("live"),
  at: z.string(),
});
export type Evidence = z.infer<typeof Evidence>;

export const Quantity = z.object({
  /** Numeric amount when one exists (0.5 for "aadha"). */
  amount: z.number().nullable().default(null),
  /** Unit as a short English token: "tsp", "tbsp", "cup", "g", "ml", "piece", "pinch", "katori", ... */
  unit: z.string().nullable().default(null),
  /** The cook's own words for the quantity, verbatim where possible ("ek mutthi", "andaaz se"). */
  text: z.string().default(""),
  provenance: Provenance,
  /** Free note, e.g. "as per taste", "seen on camera: about 2 tbsp". */
  note: z.string().nullable().default(null),
  evidence: Evidence.nullish(),
});
export type Quantity = z.infer<typeof Quantity>;

export const Ingredient = z.object({
  id: z.string(),
  name: Bilingual,
  quantity: Quantity,
  /** Preparation: "barik kata hua" / "finely chopped". */
  prep: Bilingual.nullable().default(null),
  optional: z.boolean().default(false),
});
export type Ingredient = z.infer<typeof Ingredient>;

export const Utensil = z.object({
  id: z.string(),
  name: Bilingual,
});
export type Utensil = z.infer<typeof Utensil>;

export const PhotoSource = z.enum(["agent", "cook", "upload"]);

export const Photo = z.object({
  id: z.string(),
  /** S3 object key; resolve to a URL through the API (presigned GET). */
  key: z.string(),
  /** Short-lived URL, present when the server includes one. */
  url: z.string().nullable().default(null),
  stepId: z.string().nullable().default(null),
  caption: Bilingual.nullable().default(null),
  source: PhotoSource.default("agent"),
  takenAt: z.string(), // ISO-8601
  /** The short clip the photo was taken from (S3 key), when there is one. */
  clipKey: z.string().nullish(),
  /** Short-lived URL for the clip. */
  clipUrl: z.string().nullish(),
});
export type Photo = z.infer<typeof Photo>;

export const Heat = z.enum(["low", "medium", "high", "off"]);

export const Step = z.object({
  id: z.string(),
  /** 1-based position. The server keeps steps sorted by order. */
  order: z.number().int().min(1),
  /** What to do, as an instruction. */
  action: Bilingual,
  ingredientIds: z.array(z.string()).default([]),
  utensilIds: z.array(z.string()).default([]),
  durationSec: z.number().nullable().default(null),
  /** Her words for the time ("5-7 minute", "jab tak gulabi na ho jaye"). */
  durationText: z.string().nullable().default(null),
  durationProvenance: Provenance.default("missing"),
  heat: Heat.nullable().default(null),
  /** How to know the step is done: "jab tak tel chhod de" / "until the oil separates". */
  sensoryCues: z.array(Bilingual).default([]),
  photos: z.array(Photo).default([]),
  tips: z.array(Bilingual).default([]),
  /** When the cook did this step, by Svaad's clock ("maine pyaaz daal diya"). */
  startedAt: z.string().nullable().default(null),
  /** When its sign was reached ("ab golden ho gaya") or the next step began. */
  cueAt: z.string().nullable().default(null),
  /** Seconds between the two, measured by the clock, never guessed. Separate from what the cook said. */
  timedSec: z.number().nullable().default(null),
  /** Where the step's details came from (the latest change). */
  evidence: Evidence.nullish(),
});
export type Step = z.infer<typeof Step>;

export const OpenQuestionStatus = z.enum(["open", "asked", "answered", "dismissed"]);
export const OpenQuestion = z.object({
  id: z.string(),
  about: z.enum(["dish", "servings", "ingredient", "step", "utensil", "other"]),
  /** Id of the ingredient/step this question is about, when there is one. */
  refId: z.string().nullable().default(null),
  question: Bilingual,
  status: OpenQuestionStatus.default("open"),
  /** How many times it has been asked. The agent asks at most once unless the cook invites it. */
  askedCount: z.number().int().default(0),
  /**
   * Set when the doubt came from the kitchen-sense checker (something that
   * does not make kitchen sense, such as 3 kg of salt for 4), not from a gap.
   * The checker never changes an amount; it only asks.
   */
  check: z
    .object({
      /** "ask" may be asked during the call; "note" is only shown on the review page. */
      severity: z.enum(["ask", "note"]),
      /** Plain English reason, shown on the review page. */
      why: z.string(),
      /** "rules" (deterministic) or "model" (the end-of-session second pass). */
      source: z.enum(["rules", "model"]).default("rules"),
    })
    .nullish(),
  /**
   * Set when people who cooked the recipe along with Svaad asked this (see
   * FeedbackTheme). The id is the theme id. Asked live at a quiet moment or
   * shown on the review page; answered only by the cook.
   */
  fromBuyers: z.object({
    count: z.number().int(),
    members: z.array(z.string()).optional(),
    settledAt: z.string().optional(),
    evidence: Evidence.nullish(),
  }).nullish(),
});
export type OpenQuestion = z.infer<typeof OpenQuestion>;

export const Tip = z.object({
  id: z.string(),
  text: Bilingual,
  stepId: z.string().nullable().default(null),
});
export type Tip = z.infer<typeof Tip>;

export const Cook = z.object({
  /** "anonymous" when the cook declined or did not give a name. Never ask again. */
  mode: z.enum(["unknown", "named", "anonymous"]).default("unknown"),
  name: z.string().nullable().default(null),
  /** How the agent addresses the cook: "Sharda ji", "Dadi ji", "aap". */
  addressAs: z.string().default("aap"),
  /** Only what the cook revealed (own words or verb forms). Until then Svaad speaks gender-neutrally. */
  gender: z.enum(["unknown", "female", "male"]).default("unknown"),
  /** Owning Svaad user, when signed in. */
  userId: z.string().nullable().default(null),
});
export type Cook = z.infer<typeof Cook>;

export const Diet = z.enum(["veg", "egg", "nonveg", "vegan", "jain"]);

/** When a dish is usually eaten. Late night counts as snack time. */
export const MEALS = ["breakfast", "lunch", "snack", "dinner"] as const;
export const Meal = z.enum(MEALS);
export type Meal = z.infer<typeof Meal>;

/** Cravings the fridge finder offers. */
export const TASTES = ["spicy", "sweet", "savory", "tangy", "crunchy", "light", "rich", "cooling"] as const;
export const Taste = z.enum(TASTES);
export type Taste = z.infer<typeof Taste>;

export const Dish = z.object({
  name: Bilingual,
  /** Region or community, if mentioned ("Punjabi", "Awadhi"). */
  region: z.string().nullable().default(null),
  /** Short English category: "snack", "curry", "dal", "sweet", "bread", "rice", "drink", ... */
  category: z.string().nullable().default(null),
  diet: Diet.nullable().default(null),
  description: Bilingual.nullable().default(null),
  /**
   * Internal tags for suggestions; never shown. Empty means "work it out from
   * the category and ingredients" (see dishTags in cravings.ts).
   */
  meals: z.array(Meal).default([]),
  tastes: z.array(Taste).default([]),
});
export type Dish = z.infer<typeof Dish>;

export const Servings = z.object({
  count: z.number().nullable().default(null),
  text: z.string().nullable().default(null),
  provenance: Provenance.default("missing"),
});
export type Servings = z.infer<typeof Servings>;

export const LedgerStatus = z.enum(["draft", "complete"]);

export const RecipeLedger = z.object({
  /** Recipe id (same as the recipe resource id). */
  id: z.string(),
  /** Increments on every change. Clients replace their copy when a higher version arrives. */
  version: z.number().int(),
  status: LedgerStatus.default("draft"),
  dish: Dish,
  servings: Servings,
  cook: Cook,
  /** The language the cook mostly speaks. */
  language: Lang.default("hinglish"),
  ingredients: z.array(Ingredient).default([]),
  utensils: z.array(Utensil).default([]),
  steps: z.array(Step).default([]),
  openQuestions: z.array(OpenQuestion).default([]),
  tips: z.array(Tip).default([]),
  /** A family story or memory she shares about the dish. */
  story: Bilingual.nullable().default(null),
  totalTimeMin: z.number().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecipeLedger = z.infer<typeof RecipeLedger>;

/** An empty ledger for a new recipe. */
export function emptyLedger(id: string, now: string = new Date().toISOString()): RecipeLedger {
  return RecipeLedger.parse({
    id,
    version: 0,
    dish: { name: { hi: "", en: "" } },
    servings: {},
    cook: {},
    createdAt: now,
    updatedAt: now,
  });
}

/** Words that do not state an amount ("थोड़ा सा", "to taste", "थोड़ी देर"). */
const VAGUE = /(taste|स्वाद|according|अनुसार|थोड़|thoda|thodi|a little|little bit|\bsome\b|as needed|ज़रूरत|जरूरत|इतना|इतनी|इतने|itna|andaaz|अंदाज़|अंदाज|jitna|जितना|a while|देर)/i;

/**
 * The stamp a value has earned. A vague phrase with no number was not "said"
 * as an amount, whatever an older ledger recorded, so it shows as estimated.
 */
export function honestProvenance<P extends string>(p: P, words: string | null | undefined, amount: number | null | undefined): P | "estimated" {
  if (p === "said" && amount == null && (!words || (VAGUE.test(words) && !/\d/.test(words)))) return "estimated";
  return p;
}

const UNHEARD_QUANTITY = /^(?:[[(<]\s*)?(?:foreign(?: language)?|inaudible|unintelligible|unclear|unknown|not (?:heard|given|specified))(?:\s*[\])>])?[.!?।]*$/iu;

/** Transcript placeholders carry no quantity, even when labeled as spoken. */
export function isUnheardQuantityText(text: string | null | undefined): boolean {
  return UNHEARD_QUANTITY.test(text?.trim() ?? "");
}

const COUNT_WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5,
  chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10, darjan: 12,
  aadha: 0.5, aadhi: 0.5, dedh: 1.5, dhai: 2.5, half: 0.5,
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5,
  छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, दर्जन: 12,
  आधा: 0.5, आधी: 0.5, डेढ़: 1.5, ढाई: 2.5,
};

/** One spelling for a word however it was typed: Hindi is often written without the nukta ("प्याज" for "प्याज़"). */
const foldWord = (text: string) => text.normalize("NFD").replace(/\u093C/g, "").normalize("NFC").toLowerCase();
const COUNTS = new Map(Object.entries(COUNT_WORDS).map(([word, count]) => [foldWord(word), count]));

/** Devanagari digits written as Latin ones ("२५०" as "250"). */
export const latinDigits = (text: string) => text.replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x0966));

/** The number one word states ("चार", "two", "२", "1.5"), or null when it is not a number. */
export function countWord(word: string): number | null {
  const token = foldWord(word);
  const count = COUNTS.get(token) ?? (token ? Number(latinDigits(token)) : NaN);
  return Number.isFinite(count) && count > 0 ? count : null;
}

function normalizeCountWords(text: string): string {
  return foldWord(text).trim().replace(/\s+/g, " ");
}

/** Fold a simple English plural: onions → onion, tomatoes → tomato, berries → berry. */
const singular = (w: string) => w.replace(/ies$/, "y").replace(/(o|s|x|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1");

/** Read a count only when the entire phrase names this ingredient and a number. */
export function countFromIngredientWords(text: string, name: Bilingual): number | null {
  const phrase = normalizeCountWords(text).replace(/[.!।]+$/u, "");
  const countAndName = /^([\p{L}\p{M}]+|[0-9०-९]+(?:\.[0-9०-९]+)?) (.+)$/u.exec(phrase);
  if (!countAndName) return null;

  const token = countAndName[1]!;
  const named = countAndName[2]!;
  const english = normalizeCountWords(name.en);
  const hindi = normalizeCountWords(name.hi);
  if (named !== hindi && (!english || singular(named) !== singular(english))) return null;
  return countWord(token);
}
