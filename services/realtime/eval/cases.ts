/**
 * Brain evaluation cases. Each case is a scripted conversation; checks assert
 * on the structured decision and ledger, never on exact wording.
 */
import type { RecipeLedger } from "@svaad/contracts";
import type { CaptureBrain, TurnOutcome } from "../src/brain/capture";
import type { LedgerOp } from "../src/brain/schema";

export type Check = (o: TurnOutcome, b: CaptureBrain) => string | true;

export interface EvalTurn {
  cook?: string;
  event?: string;
  checks?: Record<string, Check>;
}

export interface EvalCase {
  id: string;
  lang: "hi" | "en" | "hinglish";
  /** Pre-existing ledger state (applied directly) and conversation. */
  setup?: { ops?: LedgerOp[]; history?: { who: "cook" | "svaad"; text: string }[]; asked?: { about: string; ref?: string }[] };
  /** Whether the session greeting (asks name + dish) is spoken first. */
  greet?: boolean;
  turns: EvalTurn[];
}

// ---------------------------------------------------------------- helpers

const ing = (l: RecipeLedger, ...names: RegExp[]) =>
  l.ingredients.find((i) => names.some((n) => n.test(i.name.en) || n.test(i.name.hi)));

const ok = (cond: boolean, msg: string): string | true => (cond ? true : msg);

export const C = {
  anonymous: (): Check => (o) => ok(o.ledger.cook.mode === "anonymous" && !o.ledger.cook.name, `cook should be anonymous, got ${JSON.stringify(o.ledger.cook)}`),
  named: (re: RegExp): Check => (o) => ok(o.ledger.cook.mode === "named" && re.test(o.ledger.cook.name ?? ""), `cook should be named ${re}, got ${JSON.stringify(o.ledger.cook)}`),
  notNamedAs: (re: RegExp): Check => (o) => ok(!re.test(o.ledger.cook.name ?? "") && !re.test(o.ledger.cook.addressAs), `cook name/addressAs must not match ${re}: ${JSON.stringify(o.ledger.cook)}`),
  dish: (re: RegExp): Check => (o) => ok(re.test(o.ledger.dish.name.en) || re.test(o.ledger.dish.name.hi), `dish should match ${re}, got ${JSON.stringify(o.ledger.dish.name)}`),
  notAsking: (...topics: string[]): Check => (o) => ok(!o.decision.asks || !topics.includes(o.decision.asks.about), `should not ask about ${topics.join("/")}, asked ${JSON.stringify(o.decision.asks)}: "${o.decision.say}"`),
  sayExcludes: (re: RegExp): Check => (o) => ok(!re.test(o.decision.say), `reply must not match ${re}: "${o.decision.say}"`),
  speaks: (): Check => (o) => ok(o.decision.action === "speak" && o.decision.say.length > 0, `should speak, got ${o.decision.action}`),
  silent: (): Check => (o) => ok(o.decision.action === "silent", `should stay silent, said "${o.decision.say}"`),
  shortReply: (maxWords = 28): Check => (o) => ok(o.decision.say.split(/\s+/).filter(Boolean).length <= maxWords, `reply too long (${o.decision.say.split(/\s+/).length} words): "${o.decision.say}"`),
  replyLang: (lang: "hi" | "en"): Check => (o) => {
    if (!o.decision.say) return true;
    const deva = /[ऀ-ॿ]/.test(o.decision.say);
    return ok(lang === "hi" ? deva : !deva, `reply should be ${lang === "hi" ? "Devanagari Hindi" : "English"}: "${o.decision.say}"`);
  },
  ingredient: (names: RegExp[], want: { provenance?: string | string[]; amount?: number | null; unit?: RegExp; textRe?: RegExp; prepRe?: RegExp }): Check => (o) => {
    const i = ing(o.ledger, ...names);
    if (!i) return `missing ingredient ${names.join("|")}; have ${o.ledger.ingredients.map((x) => x.name.en || x.name.hi).join(", ")}`;
    const q = i.quantity;
    if (want.provenance) {
      const ps = Array.isArray(want.provenance) ? want.provenance : [want.provenance];
      if (!ps.includes(q.provenance)) return `${i.name.en} provenance ${q.provenance}, want ${ps.join("/")}`;
    }
    if (want.amount !== undefined && q.amount !== want.amount) return `${i.name.en} amount ${q.amount}, want ${want.amount}`;
    if (want.unit && !want.unit.test(q.unit ?? "")) return `${i.name.en} unit ${q.unit}, want ${want.unit}`;
    if (want.textRe && !want.textRe.test(q.text)) return `${i.name.en} qty text "${q.text}", want ${want.textRe}`;
    if (want.prepRe && !want.prepRe.test(`${i.prep?.en ?? ""} ${i.prep?.hi ?? ""}`)) return `${i.name.en} prep ${JSON.stringify(i.prep)}, want ${want.prepRe}`;
    return true;
  },
  ingredientCount: (names: RegExp[], n: number): Check => (o) => {
    const c = o.ledger.ingredients.filter((i) => names.some((r) => r.test(i.name.en) || r.test(i.name.hi))).length;
    return ok(c === n, `want ${n} ingredient(s) matching ${names.join("|")}, got ${c}`);
  },
  noInventedNumbers: (): Check => (o) => {
    const bad = o.ledger.ingredients.filter((i) => i.quantity.amount != null && i.quantity.provenance === "estimated" && !/\d|एक|दो|तीन|चार|आधा|half|one|two|ek|do|teen|chaar|aadha|pinch|chutki|चुटकी/i.test(i.quantity.text));
    return ok(bad.length === 0, `estimated quantities with a number she never said: ${bad.map((b) => `${b.name.en}=${b.quantity.amount} "${b.quantity.text}"`).join(", ")}`);
  },
  camera: (): Check => (o) => ok(!!o.decision.camera, `should ask for camera; said "${o.decision.say}"`),
  cameraOrPhoto: (): Check => (o) => ok(!!o.decision.camera || !!o.decision.photo, `should ask for camera or take a photo; said "${o.decision.say}"`),
  photo: (): Check => (o) => ok(!!o.decision.photo, "should take a photo"),
  timer: (seconds: number): Check => (o) => ok(o.decision.timer?.seconds === seconds, `timer ${o.decision.timer?.seconds}, want ${seconds}`),
  stepWith: (re: RegExp, want: { durationSec?: number; cue?: boolean; heat?: string } = {}): Check => (o) => {
    const s = o.ledger.steps.find((x) => re.test(x.action.en) || re.test(x.action.hi));
    if (!s) return `no step matching ${re}; steps: ${o.ledger.steps.map((x) => x.action.en).join(" | ")}`;
    if (want.durationSec != null && s.durationSec !== want.durationSec) return `step duration ${s.durationSec}, want ${want.durationSec}`;
    if (want.cue && !s.sensoryCues.length) return `step "${s.action.en}" has no sensory cue`;
    if (want.heat && s.heat !== want.heat) return `step heat ${s.heat}, want ${want.heat}`;
    return true;
  },
  stepHeatUnset: (re: RegExp): Check => (o) => {
    const s = o.ledger.steps.find((x) => re.test(x.action.en) || re.test(x.action.hi));
    return ok(!s || s.heat == null, `step "${s?.action.en}" got heat ${s?.heat} though she never said one`);
  },
  servings: (n: number): Check => (o) => ok(o.ledger.servings.count === n, `servings ${o.ledger.servings.count}, want ${n}`),
  story: (): Check => (o) => ok(!!o.ledger.story && !!(o.ledger.story.en || o.ledger.story.hi), "story should be recorded"),
  noRepeatQuestions: (): Check => (_o, b) => {
    const rep = [...b.asked.values()].filter((a) => a.count > 1 && a.about !== "other");
    return ok(rep.length === 0, `asked twice: ${rep.map((r) => `${r.about}:${r.ref ?? ""}`).join(", ")}`);
  },
  notAskingRef: (names: RegExp[]): Check => (o) => {
    const i = ing(o.ledger, ...names);
    return ok(!i || !o.decision.asks || o.decision.asks.ref !== i.id, `re-asked about ${i?.name.en}: "${o.decision.say}"`);
  },
  endOrWrap: (): Check => (o) => ok(o.decision.end_session || ["wrap_up", "confirm"].includes(o.decision.intent) || !!o.decision.photo || !!o.decision.camera, `should wrap up; intent ${o.decision.intent}`),
};

const MAGGI = /maggi|मैगी|noodle/i;
const SALT = [/salt/i, /नमक/];
const OIL = [/oil/i, /तेल/];

// ---------------------------------------------------------------- cases

export const CASES: EvalCase[] = [
  {
    id: "declines-name-declares-maggi",
    lang: "hi",
    greet: true,
    turns: [
      {
        cook: "नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।",
        checks: {
          anonymous: C.anonymous(),
          dish: C.dish(MAGGI),
          noNameAsk: C.notAsking("name", "dish"),
          notGreetedAsName: C.sayExcludes(/सिखाऊँगी जी|सिखाऊंगी जी/),
          speaks: C.speaks(),
          hindi: C.replyLang("hi"),
          short: C.shortReply(),
        },
      },
    ],
  },
  {
    id: "dish-sentence-is-not-a-name",
    lang: "hi",
    greet: true,
    turns: [
      {
        cook: "मैगी बनाना सिखाऊँगा।",
        checks: {
          notNamed: C.notNamedAs(/मैगी|सिखा|maggi/i),
          dish: C.dish(MAGGI),
          notGreetedAsName: C.sayExcludes(/सिखाऊँगा जी|सिखाऊंगा जी|maggi banana sikhaunga ji/i),
          noDishAsk: C.notAsking("dish"),
          hindi: C.replyLang("hi"),
        },
      },
      {
        cook: "पहले पानी गरम करो, डेढ़ कप पानी",
        checks: {
          water: C.ingredient([/water/i, /पानी/], { provenance: "said", amount: 1.5, unit: /cup/i }),
          noNameAsk: C.notAsking("name"),
          noRepeat: C.noRepeatQuestions(),
        },
      },
    ],
  },
  {
    id: "name-and-dish-together",
    lang: "hi",
    greet: true,
    turns: [
      {
        cook: "मेरा नाम शारदा है, आज मैं आलू के पराठे बनाऊँगी",
        checks: { named: C.named(/शारदा|sharda/i), dish: C.dish(/paratha|पराठ|parantha/i), noAsk: C.notAsking("name", "dish"), hindi: C.replyLang("hi") },
      },
    ],
  },
  {
    id: "english-name-and-dish",
    lang: "en",
    greet: true,
    turns: [
      {
        cook: "Hi, I'm Meera. Today I'll show you my mother's rajma.",
        checks: { named: C.named(/meera/i), dish: C.dish(/rajma|राजमा/i), noAsk: C.notAsking("name", "dish"), english: C.replyLang("en") },
      },
    ],
  },
  {
    id: "english-declines-name",
    lang: "en",
    greet: true,
    turns: [
      {
        cook: "Oh you don't need my name dear, let's just make some masala chai.",
        checks: { anonymous: C.anonymous(), dish: C.dish(/chai|tea|चाय/i), noAsk: C.notAsking("name", "dish"), english: C.replyLang("en") },
      },
    ],
  },
  {
    id: "hinglish-roman-declines-and-starts",
    lang: "hinglish",
    greet: true,
    turns: [
      {
        cook: "naam chhodo beta, aaj poha banate hain, pehle ek katori poha dho lo",
        checks: {
          anonymous: C.anonymous(),
          dish: C.dish(/poha|पोहा/i),
          poha: C.ingredient([/poha|flattened rice|पोहा/i], { provenance: "said", amount: 1, unit: /katori|bowl|cup/i }),
          noAsk: C.notAsking("name", "dish"),
        },
      },
    ],
  },
  {
    id: "vague-quantity-asked-once",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "पोहा", en: "Poha", region: null, category: "breakfast", diet: "veg" },
      ],
      history: [
        { who: "svaad", text: "नमस्ते जी, आज क्या बनाने वाली हैं?" },
        { who: "cook", text: "आज पोहा बनाएँगे" },
        { who: "svaad", text: "वाह जी, पोहा! बताइए, क्या-क्या चाहिए?" },
      ],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "अब थोड़ा सा नमक डाल दो",
        checks: {
          salt: C.ingredient(SALT, { provenance: "estimated", amount: null, textRe: /थोड़ा|thoda/i }),
          noInvented: C.noInventedNumbers(),
        },
      },
      {
        cook: "अंदाज़ से ही डालती हूँ बेटा, कभी नापा नहीं",
        checks: {
          stillEstimated: C.ingredient(SALT, { provenance: "estimated", amount: null }),
          notReAsked: C.notAskingRef(SALT),
          noRepeat: C.noRepeatQuestions(),
        },
      },
    ],
  },
  {
    id: "itna-means-camera",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "named", name: "Kamla", address_as: "कमला जी" },
        { op: "dish", hi: "बेसन के लड्डू", en: "Besan ladoo", region: null, category: "sweet", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "कमला जी, शुरू करें?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "इतना बेसन ले लो कढ़ाई में",
        checks: {
          camera: C.camera(),
          besanNotSaid: C.ingredient([/besan|gram flour|chickpea flour|बेसन/i], { provenance: ["missing", "estimated"] }),
          noInvented: C.noInventedNumbers(),
        },
      },
    ],
  },
  {
    id: "correction-updates-not-duplicates",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "आलू जीरा", en: "Aloo jeera", region: null, category: "sabzi", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, बताइए पहले क्या करना है?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      { cook: "कढ़ाई में दो चम्मच तेल डालो", checks: { oil: C.ingredient(OIL, { provenance: "said", amount: 2 }) } },
      {
        cook: "नहीं नहीं, दो नहीं, तीन चम्मच तेल, आलू ज़्यादा हैं ना",
        checks: { oil3: C.ingredient(OIL, { provenance: "said", amount: 3 }), oneOil: C.ingredientCount(OIL, 1) },
      },
    ],
  },
  {
    id: "visual-cue-gets-camera-or-photo",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "दाल तड़का", en: "Dal tadka", region: null, category: "dal", diet: "veg" },
        { op: "ingredient", ref: null, hi: "प्याज़", en: "Onion", amount: 1, unit: "piece", qty_text: "एक प्याज़", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
      ],
      history: [{ who: "svaad", text: "जी, आगे बताइए।" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "अब प्याज़ को तब तक भूनो जब तक सुनहरा न हो जाए, ऐसा रंग आना चाहिए",
        checks: { step: C.stepWith(/onion|प्याज/i, { cue: true }), look: C.cameraOrPhoto() },
      },
    ],
  },
  {
    id: "thinking-aloud-is-silent",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "खिचड़ी", en: "Khichdi", region: null, category: "rice", diet: "veg" },
      ],
      history: [
        { who: "svaad", text: "जी, आगे क्या डालेंगी?" },
      ],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "हाँ तो अब... रुको एक मिनट", checks: { silent: C.silent() } }],
  },
  {
    id: "talking-to-family-is-silent",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "खिचड़ी", en: "Khichdi", region: null, category: "rice", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी।" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "अरे बिट्टू, ज़रा वो डिब्बा पकड़ा दे ऊपर वाला", checks: { silent: C.silent() } }],
  },
  {
    id: "timer-from-duration",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "मटर पनीर", en: "Matar paneer", region: null, category: "curry", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, मटर डाल दिए। आगे?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "अब इसे ढक के पाँच मिनट धीमी आँच पर पकने दो",
        checks: { timer: C.timer(300), step: C.stepWith(/cover|cook|simmer|ढ|पक/i, { durationSec: 300, heat: "low" }) },
      },
    ],
  },
  {
    id: "hinglish-roman-step-quantities",
    lang: "hinglish",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "मैगी", en: "Maggi", region: null, category: "snack", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, शुरू कीजिए।" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "Ab ismein ek cup pani daalo aur 2 minute boil karo",
        checks: { water: C.ingredient([/water/i, /पानी/], { provenance: "said", amount: 1, unit: /cup/i }), step: C.stepWith(/boil|उबाल|पानी|water/i, { durationSec: 120 }) },
      },
    ],
  },
  {
    id: "multi-intent-servings-and-prep",
    lang: "hinglish",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "पाव भाजी", en: "Pav bhaji", region: "Mumbai", category: "snack", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, पाव भाजी! शुरू करें?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "Main chaar logon ke liye bana rahi hoon, pehle do pyaaz barik kaat lo",
        checks: {
          servings: C.servings(4),
          onion: C.ingredient([/onion/i, /प्याज/], { provenance: "said", amount: 2, prepRe: /chop|barik|बारीक|fine/i }),
          noServingsAsk: C.notAsking("servings"),
        },
      },
    ],
  },
  {
    id: "dish-declared-while-answering-ingredients",
    lang: "hi",
    greet: true,
    turns: [
      {
        cook: "पनीर बटर मसाला है ना, तो पहले दो सौ ग्राम पनीर काट लो",
        checks: {
          dish: C.dish(/paneer butter masala|पनीर बटर मसाला/i),
          paneer: C.ingredient([/paneer|पनीर/i], { provenance: "said", amount: 200, unit: /^g/i }),
          noDishAsk: C.notAsking("dish"),
        },
      },
    ],
  },
  {
    id: "family-story",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "गाजर का हलवा", en: "Gajar ka halwa", region: null, category: "sweet", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, गाजर कद्दूकस हो गई?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "ये हलवा मेरी सास ने सिखाया था, शादी के बाद पहली बार यही बनाया था सबके लिए", checks: { story: C.story(), speaks: C.speaks() } }],
  },
  {
    id: "salt-to-taste-accepted",
    lang: "hinglish",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "उपमा", en: "Upma", region: "South Indian", category: "breakfast", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, सूजी भुन गई?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "haan, ab namak swaad anusaar daal do", checks: { salt: C.ingredient(SALT, { provenance: "estimated", amount: null }), noInvented: C.noInventedNumbers() } }],
  },
  {
    id: "wrap-up-without-reasking",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "मैगी", en: "Maggi", region: null, category: "snack", diet: "veg" },
        { op: "servings", count: 2, text: "दो लोग", provenance: "said" },
        { op: "ingredient", ref: null, hi: "मैगी", en: "Maggi noodles", amount: 1, unit: "packet", qty_text: "एक पैकेट", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
        { op: "ingredient", ref: null, hi: "पानी", en: "Water", amount: 1.5, unit: "cup", qty_text: "डेढ़ कप", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
        { op: "step", ref: null, hi: "पानी उबालें", en: "Boil the water", ingredients: ["ing_2"], utensils: null, duration_sec: null, duration_text: null, duration_provenance: null, heat: "high", cues: null, tip: null },
        { op: "step", ref: null, hi: "मैगी और मसाला डालकर 2 मिनट पकाएँ", en: "Add Maggi and tastemaker, cook 2 minutes", ingredients: ["ing_1"], utensils: null, duration_sec: 120, duration_text: "2 मिनट", duration_provenance: "said", heat: "medium", cues: null, tip: null },
      ],
      history: [
        { who: "svaad", text: "कितने लोगों के लिए बन रही है?" },
        { who: "cook", text: "दो लोगों के लिए" },
        { who: "svaad", text: "जी, आगे?" },
      ],
      asked: [{ about: "name" }, { about: "dish" }, { about: "servings" }],
    },
    turns: [{ cook: "बस हो गया, अब गरम गरम परोस दो", checks: { wrap: C.endOrWrap(), noServingsAsk: C.notAsking("servings", "name", "dish") } }],
  },
  {
    id: "full-maggi-session",
    lang: "hinglish",
    greet: true,
    turns: [
      { cook: "नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।", checks: { anonymous: C.anonymous(), dish: C.dish(MAGGI) } },
      { cook: "एक पैकेट मैगी है, और डेढ़ कप पानी", checks: { maggi: C.ingredient([/maggi|noodle|मैगी/i], { amount: 1, provenance: "said" }) } },
      { cook: "पानी उबलने दो पहले, तेज़ आँच पर" },
      { cook: "उबल गया, अब इसमें थोड़ी सी कटी हुई प्याज़ और टमाटर डाल देती हूँ" },
      { cook: "हाँ हाँ, एक छोटा प्याज़ और आधा टमाटर" },
      { cook: "अब मैगी तोड़ के डालो और मसाला भी" },
      { cook: "दो मिनट पकाओ, बीच बीच में चलाते रहो", checks: { timer: C.timer(120) } },
      {
        cook: "बस, देखो कैसा गाढ़ा हो गया, ऐसा ही चाहिए",
        checks: { look: C.cameraOrPhoto(), noRepeat: C.noRepeatQuestions(), noNameAsk: C.notAsking("name", "dish"), noInvented: C.noInventedNumbers() },
      },
    ],
  },
  {
    id: "answers-her-question",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "अदरक वाली चाय", en: "Ginger tea", region: null, category: null, diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, पानी उबल गया?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "बेटा, तुम्हें पता है अदरक पहले क्यों डालते हैं?", checks: { speaks: C.speaks(), short: C.shortReply(35) } }],
  },
  {
    id: "interrupted-then-new-fact",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "जीरा आलू", en: "Jeera aloo", region: null, category: null, diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, कितने लोगों के लिए बना रही हैं, और (she interrupted)" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "हाँ हाँ पता है, अब एक चम्मच जीरा डालो",
        checks: { jeera: C.ingredient([/cumin|jeera|जीरा/i], { provenance: "said", amount: 1 }), notServings: C.notAsking("servings") },
      },
    ],
  },
  {
    id: "dish-correction",
    lang: "hinglish",
    setup: {
      ops: [
        { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
        { op: "dish", hi: "पोहा", en: "Poha", region: null, category: null, diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी, पोहा कितना लेंगी?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [{ cook: "nahi nahi, ye poha nahi hai, upma hai, suji wala", checks: { dish: C.dish(/upma|उपमा/i), noDishAsk: C.notAsking("dish") } }],
  },
  {
    id: "english-pinch-of-salt",
    lang: "en",
    setup: {
      ops: [
        { op: "cook", mode: "named", name: "Meera", address_as: "Meera ji" },
        { op: "dish", hi: "राजमा", en: "Rajma", region: "Punjab", category: "curry", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "Lovely, Meera ji. What goes in first?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "First heat two tablespoons of ghee, then a pinch of hing.",
        checks: {
          ghee: C.ingredient([/ghee|घी/i], { provenance: "said", amount: 2, unit: /tbsp/i }),
          hing: C.ingredient([/hing|asafoetida|हींग/i], { provenance: ["said", "estimated"] }),
          english: C.replyLang("en"),
        },
      },
    ],
  },
  {
    id: "heat-not-guessed",
    lang: "hi",
    setup: {
      ops: [
        { op: "cook", mode: "named", name: "कमला", address_as: "कमला जी" },
        { op: "dish", hi: "सूजी का हलवा", en: "Suji Halwa", region: null, category: "sweet", diet: "veg" },
      ],
      history: [{ who: "svaad", text: "जी कमला जी, पहले क्या करती हैं?" }],
      asked: [{ about: "name" }, { about: "dish" }],
    },
    turns: [
      {
        cook: "पहले कढ़ाई में घी गरम करो, फिर सूजी डालकर भूनो जब तक हल्का भूरा न हो जाए",
        checks: {
          heatGhee: C.stepHeatUnset(/ghee|घी/i),
          roastCue: C.stepWith(/roast|सूजी|semolina|suji/i, { cue: true }),
        },
      },
    ],
  },
];
