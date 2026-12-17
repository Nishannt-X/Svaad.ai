// Renders a sample bilingual recipe book PDF (synthetic recipe) to the given path, for checking Hindi shaping.
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { renderBookHtml } from "../src/book/template";
import { renderBookPdf } from "../src/book/render";
const out = process.argv[2] ?? "sample-book.pdf";
const I = (o: any) => ({ op: "ingredient", ref: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o });
let l = emptyLedger("sample");
l = applyOps(l, [
  { op: "cook", mode: "named", name: "शारदा", address_as: "शारदा जी" },
  { op: "dish", hi: "आलू के पराठे", en: "Aloo paratha", region: "Punjab", category: "bread", diet: "veg", description_hi: "सर्दियों की सुबह, मक्खन के साथ गरम पराठे।", description_en: "Hot parathas with butter on a winter morning." },
  { op: "servings", count: 4, text: "चार लोग", provenance: "said" },
  I({ hi: "गेहूँ का आटा", en: "Wheat flour", amount: 2, unit: "katori", qty_text: "दो कटोरी", provenance: "said" }),
  I({ hi: "उबले आलू", en: "Boiled potatoes", amount: 4, unit: "piece", qty_text: "चार", provenance: "said", prep_hi: "मसले हुए", prep_en: "mashed" }),
  I({ hi: "नमक", en: "Salt", qty_text: "स्वाद अनुसार", provenance: "estimated" }),
  I({ hi: "अजवाइन", en: "Carom seeds", qty_text: "एक चुटकी", amount: 1, unit: "pinch", provenance: "said" }),
  I({ hi: "हरी मिर्च", en: "Green chilli" }),
  { op: "step", ref: null, hi: "आटे में पानी डालकर नरम गूँथ लें और दस मिनट ढककर रखें", en: "Knead a soft dough with water and rest it covered for ten minutes", ingredients: ["ing_1"], duration_sec: 600, duration_text: "दस मिनट", cues: [{ hi: "आटा उँगली से दबाने पर वापस आए", en: "dough springs back when pressed" }] },
  { op: "step", ref: null, hi: "आलू में नमक, अजवाइन और मिर्च मिलाएँ", en: "Mix salt, carom and chilli into the potatoes", ingredients: ["ing_2", "ing_3", "ing_4", "ing_5"] },
  { op: "step", ref: null, hi: "तवे पर घी लगाकर दोनों तरफ़ सुनहरा सेंकें", en: "Cook on a greased tawa until golden on both sides", heat: "medium", cues: [{ hi: "भूरे-सुनहरे धब्बे आ जाएँ", en: "golden-brown spots appear" }], tip: { hi: "किनारों को दबाते रहें, पराठा फूलेगा", en: "Press the edges so it puffs up" } },
  { op: "story", hi: "ये पराठे मेरी माँ हर रविवार बनाती थीं। क्षत्रिय, श्रृंगार, द्वार, कृष्ण — सब सही दिखना चाहिए।", en: "My mother made these every Sunday." },
] as any).ledger;
const html = renderBookHtml(l);
const t0 = performance.now();
const pdf = await renderBookPdf(html);
await Bun.write(out, pdf);
await Bun.write(out.replace(/\.pdf$/, ".html"), html);
console.log(out, pdf.length, "bytes", Math.round(performance.now() - t0), "ms");
