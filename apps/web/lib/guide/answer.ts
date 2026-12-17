/**
 * Demo cook-along answers. Grounded only in the recipe ledger: a quantity
 * is quoted in her words with its provenance, never made up. The realtime
 * service answers open questions with the full brain; this covers the
 * common doubts at the stove when the demo runs without it.
 */
import type { RecipeLedger } from "@svaad/contracts";
import { bi, type Bi } from "../model";

type Step = RecipeLedger["steps"][number];
type Ingredient = RecipeLedger["ingredients"][number];

export type AnswerKind = "quantity" | "time" | "heat" | "step" | "unknown";
export interface Answer {
  kind: AnswerKind;
  text: Bi;
  /** Ingredient ids the answer is about, for highlighting. */
  ingredientIds: string[];
}

/** Hinglish/English spellings for common kitchen words, mapped to Hindi. */
const aliases: Record<string, string[]> = {
  घी: ["ghee", "ghi"],
  जीरा: ["jeera", "jira", "zeera", "cumin"],
  हल्दी: ["haldi", "turmeric"],
  नमक: ["namak", "salt"],
  मिर्च: ["mirch", "mirchi", "chilli", "chili", "chillies"],
  दाल: ["dal", "daal", "lentil", "lentils"],
  पानी: ["paani", "pani", "water"],
  तेल: ["tel", "oil"],
  हींग: ["hing", "heeng", "asafoetida"],
  राई: ["rai", "mustard", "sarson"],
  आम: ["aam", "mango"],
  प्याज़: ["pyaz", "pyaaz", "onion", "kanda"],
  चावल: ["chawal", "rice"],
  घोल: ["ghol", "batter"],
  चीनी: ["cheeni", "chini", "sugar"],
  दूध: ["doodh", "dudh", "milk"],
  अदरक: ["adrak", "ginger"],
  लहसुन: ["lehsun", "lahsun", "garlic"],
  टमाटर: ["tamatar", "tomato"],
  आटा: ["atta", "aata", "flour"],
  गुड़: ["gud", "gur", "jaggery"],
  इमली: ["imli", "tamarind"],
  नारियल: ["nariyal", "coconut"],
  पोहा: ["poha"],
};

const norm = (s: string) => s.toLowerCase().replace(/[.,!?;:'"()।]/g, " ");

const QUANTITY =
  /\b(kitna|kitni|kitne|kitna|how much|how many|quantity|amount|measure|matra)\b|कितना|कितनी|कितने|मात्रा/;
const TIME =
  /\b(kab tak|kitni der|kitna time|how long|when|done|ready|minute|minutes|seeti|whistle|ho gaya|ho gayi)\b|कब तक|कितनी देर|कब|तैयार|हो गया|हो गई|सीटी|मिनट/;
const HEAT = /\b(aanch|anch|flame|heat|gas|stove|tez|dheemi|dhimi|high|low)\b|आँच|आंच|गैस|तेज़|धीमी/;

/** Find ingredients the question names, by English, Hindi or a common spelling. */
export function findIngredients(question: string, ingredients: Ingredient[]): Ingredient[] {
  const q = " " + norm(question) + " ";
  return ingredients.filter((ing) => {
    const words = new Set<string>();
    for (const w of norm(ing.name.en).split(/\s+/)) if (w.length > 2) words.add(w);
    if (ing.name.hi) words.add(ing.name.hi.toLowerCase());
    for (const [hi, spellings] of Object.entries(aliases)) {
      if (ing.name.hi.includes(hi) || spellings.some((s) => norm(ing.name.en).split(/\s+/).includes(s)))
        spellings.concat(hi).forEach((s) => words.add(s));
    }
    return [...words].some((w) =>
      /[a-z]/.test(w) ? q.includes(" " + w + " ") || q.includes(" " + w + "s ") : q.includes(w),
    );
  });
}

/** Her words for an amount, with where it came from. Never invents a number. */
export function quantityAnswer(ing: Ingredient): Bi {
  const q = ing.quantity;
  const normd = [q.amount, q.unit].filter((v) => v !== null && v !== "").join(" ");
  const words = q.text || normd;
  const extra = q.text && normd && q.text !== normd ? ` (${normd})` : "";
  switch (q.provenance) {
    case "said":
      return bi(
        `${ing.name.en}: the cook said “${words}”${extra}.`,
        `${ing.name.hi || ing.name.en}: उन्होंने बताया “${words}”${extra}।`,
      );
    case "seen":
      return bi(
        `${ing.name.en}: Svaad saw it on camera, about ${normd || words}${q.text && normd ? ` (“${q.text}”)` : ""}.`,
        `${ing.name.hi || ing.name.en}: Svaad ने कैमरे पर देखा, लगभग ${normd || words}${q.text && normd ? ` (“${q.text}”)` : ""}।`,
      );
    case "estimated":
      return bi(
        `${ing.name.en}: the cook goes by andaaz, “${words}”${extra}. Start with a little and taste.`,
        `${ing.name.hi || ing.name.en}: वे अंदाज़ से डालती हैं, “${words}”${extra}। थोड़ा डालें, फिर चखें।`,
      );
    default:
      return bi(
        `${ing.name.en}: the cook didn't say how much. Use your own andaaz and taste as you go.`,
        `${ing.name.hi || ing.name.en}: उन्होंने मात्रा नहीं बताई। अपने अंदाज़ से डालें और चखते रहें।`,
      );
  }
}

function join(parts: Bi[]): Bi {
  return bi(parts.map((p) => p.en).join(" "), parts.map((p) => p.hi).join(" "));
}

const heatWords: Record<string, Bi> = {
  low: bi("low", "धीमी"),
  medium: bi("medium", "मध्यम"),
  high: bi("high", "तेज़"),
  off: bi("off", "बंद"),
};

/** What she said about the cues and time for a step. */
export function doneAnswer(step: Step): Bi {
  const parts: Bi[] = [];
  if (step.sensoryCues.length)
    parts.push(
      bi(
        `You'll know when: ${step.sensoryCues.map((c) => c.en || c.hi).join("; ")}.`,
        `पहचान: ${step.sensoryCues.map((c) => c.hi || c.en).join("; ")}।`,
      ),
    );
  if (step.durationText || step.durationSec) {
    const mins = step.durationSec ? Math.round(step.durationSec / 60) : 0;
    const time = step.durationText || "";
    const approx = mins ? ` (${mins} min)` : "";
    parts.push(
      step.durationProvenance === "estimated"
        ? bi(`The cook's time is an andaaz: “${time}”${approx}.`, `समय उनका अंदाज़ है: “${time}”${approx}।`)
        : bi(`The cook said “${time}”${approx}.`, `उन्होंने कहा “${time}”${approx}।`),
    );
  }
  if (step.timedSec) {
    const m = Math.floor(step.timedSec / 60);
    const s = Math.round(step.timedSec % 60);
    parts.push(
      bi(
        `When the cook made it, this took ${m ? `${m} min ` : ""}${s ? `${s} s` : ""}`.trim() + " on Svaad's clock.",
        `बनाते समय इसमें ${m ? `${m} मिनट ` : ""}${s ? `${s} सेकंड` : ""}`.trim() + " लगे थे।",
      ),
    );
  }
  if (!parts.length)
    parts.push(
      bi(
        "The cook didn't give a time or a sign for this step. Go by look and smell, and taste before moving on.",
        "इस कदम का समय या पहचान उन्होंने नहीं बताई। रंग और खुशबू देखकर, चखकर आगे बढ़ें।",
      ),
    );
  return join(parts);
}

export function heatAnswer(step: Step): Bi {
  if (!step.heat)
    return bi(
      "The cook didn't say the flame for this step. Keep it medium and watch the pan.",
      "इस कदम की आँच उन्होंने नहीं बताई। मध्यम रखें और कड़ाही पर नज़र रखें।",
    );
  const h = heatWords[step.heat];
  return step.heat === "off"
    ? bi("Turn the flame off for this step.", "इस कदम में आँच बंद कर दें।")
    : bi(`Keep the flame ${h.en}.`, `आँच ${h.hi} रखें।`);
}

/** Answer a spoken doubt about the current step from the ledger alone. */
export function answer(question: string, ledger: RecipeLedger, stepIndex: number): Answer {
  const step = ledger.steps[Math.max(0, Math.min(stepIndex, ledger.steps.length - 1))];
  const q = norm(question);
  const named = findIngredients(question, ledger.ingredients);

  if (step && HEAT.test(q) && !named.length) return { kind: "heat", text: heatAnswer(step), ingredientIds: [] };
  if (QUANTITY.test(q) || (named.length && !TIME.test(q) && !HEAT.test(q))) {
    const list = named.length
      ? named
      : ledger.ingredients.filter((i) => step?.ingredientIds.includes(i.id));
    if (list.length)
      return { kind: "quantity", text: join(list.map(quantityAnswer)), ingredientIds: list.map((i) => i.id) };
  }
  if (step && HEAT.test(q)) return { kind: "heat", text: heatAnswer(step), ingredientIds: [] };
  if (step && TIME.test(q)) return { kind: "time", text: doneAnswer(step), ingredientIds: [] };
  if (step) {
    const parts: Bi[] = [];
    if (step.tips.length)
      parts.push(
        bi(
          `Cook's tip: ${step.tips.map((t) => t.en || t.hi).join("; ")}.`,
          `उनकी सलाह: ${step.tips.map((t) => t.hi || t.en).join("; ")}।`,
        ),
      );
    if (step.sensoryCues.length) parts.push(doneAnswer({ ...step, durationText: null, durationSec: null }));
    if (parts.length)
      return {
        kind: "step",
        text: join([
          bi("The cook didn't talk about that exactly. For this step:", "इस बारे में उन्होंने ठीक से नहीं बताया। इस कदम के लिए:"),
          ...parts,
        ]),
        ingredientIds: [],
      };
  }
  return {
    kind: "unknown",
    text: bi(
      "The cook didn't mention that in the recipe. Trust your eye, and taste as you go.",
      "यह बात उन्होंने अपनी विधि में नहीं बताई। अपनी नज़र पर भरोसा करें और चखते रहें।",
    ),
    ingredientIds: [],
  };
}

/** What to compare a camera photo against, from her own cue. */
export function cameraAnswer(step: Step | undefined): Bi {
  if (step?.sensoryCues.length)
    return bi(
      `Compare with the cook's cue: ${step.sensoryCues.map((c) => c.en || c.hi).join("; ")}. If it matches, you're ready for the next step.`,
      `उनकी पहचान से मिलाइए: ${step.sensoryCues.map((c) => c.hi || c.en).join("; ")}। ऐसा दिखे तो अगले कदम पर चलिए।`,
    );
  return bi(
    "The cook didn't describe how this step should look. Go by colour and smell; the demo can't judge the photo itself.",
    "इस कदम का रंग-रूप उन्होंने नहीं बताया। रंग और खुशबू से परखें; डेमो फ़ोटो को खुद नहीं परख सकता।",
  );
}

/** What Svaad reads aloud for a step. */
export function stepSpeech(step: Step, index: number, total: number, lang: "en" | "hi"): string {
  const cue = step.sensoryCues[0];
  if (lang === "hi")
    return `कदम ${index + 1}, ${total} में से। ${step.action.hi || step.action.en}${cue ? `। पहचान: ${cue.hi || cue.en}` : ""}`;
  return `Step ${index + 1} of ${total}. ${step.action.en || step.action.hi}${cue ? `. You'll know when: ${cue.en || cue.hi}` : ""}`;
}
