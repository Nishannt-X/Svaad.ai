// Runs the scribe (Strands agent) on a small sample conversation and prints the result.
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { reconcileLedger } from "../src/brain/scribe";
const model = process.argv[2];
let l = emptyLedger("demo");
l = applyOps(l, [
  { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
  { op: "dish", hi: "मैगी", en: "", region: null, category: null, diet: null },
  { op: "ingredient", ref: null, hi: "मैगी", en: "Maggi", amount: 1, unit: "packet", qty_text: "एक पैकेट", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
  { op: "ingredient", ref: null, hi: "पानी", en: "", amount: 1.5, unit: "cup", qty_text: "डेढ़ कप", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
  { op: "ingredient", ref: null, hi: "प्याज़", en: "Onion", amount: null, unit: null, qty_text: "थोड़ी सी", provenance: "estimated", qty_note: null, prep_hi: null, prep_en: null, optional: null },
  { op: "ingredient", ref: null, hi: "", en: "Pyaaz", amount: 1, unit: "piece", qty_text: "एक छोटा", provenance: "said", qty_note: null, prep_hi: null, prep_en: null, optional: null },
  { op: "step", ref: null, hi: "पानी उबालें", en: "", ingredients: ["ing_2"], utensils: null, duration_sec: null, duration_text: null, duration_provenance: null, heat: "high", cues: null, tip: null },
] as any).ledger;
const history = [
  { who: "svaad", text: "नमस्ते जी, मैं स्वाद हूँ। आज क्या बनाने वाली हैं?" },
  { who: "cook", text: "नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।" },
  { who: "cook", text: "एक पैकेट मैगी है, और डेढ़ कप पानी" },
  { who: "cook", text: "पानी उबलने दो पहले, तेज़ आँच पर" },
  { who: "cook", text: "उबल गया, अब इसमें थोड़ी सी कटी हुई प्याज़ और टमाटर डाल देती हूँ" },
  { who: "cook", text: "हाँ हाँ, एक छोटा प्याज़ और आधा टमाटर" },
  { who: "cook", text: "अब मैगी तोड़ के डालो और मसाला भी, दो मिनट पकाओ, बीच बीच में चलाते रहो" },
];
const t0 = performance.now();
const r = await reconcileLedger(l, history, { timeoutMs: 60000, model });
console.log("ms", Math.round(performance.now() - t0));
console.log(r?.summary, r?.changes);
console.log(JSON.stringify({ dish: r?.ledger.dish, ingredients: r?.ledger.ingredients.map((i) => [i.id, i.name, i.quantity.amount, i.quantity.unit, i.quantity.provenance]), steps: r?.ledger.steps.map((s) => [s.action, s.durationSec, s.heat]) }, null, 1));
