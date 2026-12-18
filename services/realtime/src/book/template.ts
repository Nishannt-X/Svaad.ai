/**
 * Recipe book HTML (bilingual, print-ready A5). Fonts are embedded as data
 * URLs (Noto Sans/Serif Devanagari, SIL OFL) so Chromium shapes Hindi
 * correctly with no network or system fonts. Photos are embedded too.
 */
import type { Ingredient, Nutrition, Range, RecipeLedger } from "@svaad/contracts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FONT_DIR = process.env.BOOK_FONT_DIR ?? join(import.meta.dir, "../../assets/fonts");
let fontCss: string | null = null;
function fonts(): string {
  if (fontCss) return fontCss;
  const b64 = (f: string) => readFileSync(join(FONT_DIR, f)).toString("base64");
  fontCss = `
@font-face{font-family:"Svaad Sans";src:url(data:font/ttf;base64,${b64("NotoSansDevanagari.ttf")}) format("truetype");font-weight:100 900;}
@font-face{font-family:"Svaad Serif";src:url(data:font/ttf;base64,${b64("NotoSerifDevanagari.ttf")}) format("truetype");font-weight:100 900;}`;
  return fontCss;
}

const esc = (s: string | null | undefined) =>
  (s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type BookLanguage = "bilingual" | "hi" | "en";

function qty(i: Ingredient, lang: "hi" | "en"): string {
  const q = i.quantity;
  if (q.provenance === "missing") return `<span class="q missing">${lang === "hi" ? "मात्रा नहीं बताई" : "amount not given"}</span>`;
  const num = q.amount != null ? `${q.amount}${q.unit ? " " + q.unit : ""}` : "";
  const words = q.text && q.text !== num ? q.text : "";
  const mark = q.provenance === "estimated" ? `<span class="badge est">${lang === "hi" ? "अंदाज़ से" : "approx."}</span>` : q.provenance === "seen" ? `<span class="badge seen">${lang === "hi" ? "कैमरे से देखा" : "seen on camera"}</span>` : "";
  return `<span class="q">${esc(lang === "hi" ? words || num : num || words)}</span>${lang === "en" && num && words ? ` <span class="said">“${esc(words)}”</span>` : ""} ${mark}`;
}

function fmtTime(sec: number | null, text: string | null) {
  if (sec == null) return text ?? "";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m ? `${m} min${s ? ` ${s}s` : ""}` : `${s}s`;
}

/** Time measured by Svaad's clock: "6 min 20 s". */
function clock(sec: number, en: boolean) {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (!m) return en ? `${s} s` : `${s} सेकंड`;
  return en ? `${m} min${s ? ` ${s} s` : ""}` : `${m} मिनट${s ? ` ${s} सेकंड` : ""}`;
}

const num = (n: number) => (n >= 100 ? Math.round(n).toLocaleString("en-IN") : n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));
const span = (r: Range, unit: string) => (num(r.lo) === num(r.hi) ? num(r.lo) : `${num(r.lo)}–${num(r.hi)}`) + ` ${unit}`;

/** The nutrition page: per serving (or the whole dish), as ranges, with its sources. */
function nutritionHtml(n: Nutrition, showHi: boolean, showEn: boolean): string {
  if (!n.items.some((i) => i.basis !== "none" && i.food)) return "";
  const v = n.servings ? n.perServing : n.whole;
  const both = (hi: string, en: string) => [showHi ? hi : "", showEn ? en : ""].filter(Boolean).join(" · ");
  const rows: [string, string, Range, string][] = [
    ["ऊर्जा", "Energy", v.kcal, "kcal"],
    ["प्रोटीन", "Protein", v.protein, "g"],
    ["कार्बोहाइड्रेट", "Carbohydrate", v.carbs, "g"],
    ["फ़ैट", "Fat", v.fat, "g"],
    ["सैचुरेटेड फ़ैट", "Saturated fat", v.satFat, "g"],
    ["शक्कर", "Sugar", v.sugar, "g"],
    ["फ़ाइबर", "Fibre", v.fibre, "g"],
    ["सोडियम", "Sodium", v.sodium, "mg"],
  ];
  const servings = n.servings ? (n.servings.lo === n.servings.hi ? `${n.servings.lo}` : `${n.servings.lo}–${n.servings.hi}`) : "";
  const sub = n.servings ? both(`एक हिस्सा (${servings} लोगों के लिए), अनुमान`, `Per serving (serves ${servings}), estimated`) : both("पूरी डिश, अनुमान", "Whole dish, estimated");
  const notes = [...n.highlights.filter((h) => h.kind !== "info").slice(0, 3), ...n.swaps.slice(0, 2).map((text) => ({ kind: "swap", text }))];
  const ifct = n.items.some((i) => i.db === "IFCT 2017");
  const src = ifct
    ? both("इस रेसिपी की हर कच्ची सामग्री से गिना गया: भारतीय खाद्य संरचना तालिका 2017 (NIN, ICMR), कुछ चीज़ें USDA FoodData Central और इंडियन न्यूट्रिएंट डेटाबैंक से। सामान्य जानकारी, डॉक्टरी सलाह नहीं।", "Worked out from each raw ingredient: Indian Food Composition Tables 2017 (NIN, ICMR), a few foods from USDA FoodData Central and the Indian Nutrient Databank. General information, not medical advice.")
    : both("इस रेसिपी की हर कच्ची सामग्री से गिना गया (USDA FoodData Central)। सामान्य जानकारी, डॉक्टरी सलाह नहीं।", "Worked out from each raw ingredient (USDA FoodData Central). General information, not medical advice.");
  return `<div class="nutrition"><h2>${showHi ? "पोषण" : "Nutrition"}${showHi && showEn ? "<small>Nutrition</small>" : ""}</h2>
<div class="legend">${esc(sub)}</div>
<table class="nut">${rows.map(([hi, en, r, unit]) => `<tr><td>${esc(both(hi, en))}</td><td>${esc(span(r, unit))}</td></tr>`).join("")}</table>
${notes.map((x) => `<div class="tip">${showHi && x.text.hi ? `<div class="hi">${esc(x.text.hi)}</div>` : ""}${showEn && x.text.en ? `<div class="en">${esc(x.text.en)}</div>` : ""}</div>`).join("")}
<div class="src">${esc(src)}</div></div>`;
}

export function renderBookHtml(l: RecipeLedger, opts: { language?: BookLanguage; photos?: Record<string, string>; nutrition?: Nutrition | null } = {}): string {
  const lang = opts.language ?? "bilingual";
  const photos = opts.photos ?? {};
  const showHi = lang !== "en";
  const showEn = lang !== "hi";
  const pair = (hi: string | null | undefined, en: string | null | undefined, cls = "") =>
    `${showHi && hi ? `<div class="hi ${cls}">${esc(hi)}</div>` : ""}${showEn && en ? `<div class="en ${cls}">${esc(en)}</div>` : ""}`;
  const cookName = l.cook.mode === "named" && l.cook.name ? l.cook.name : null;
  const byline = cookName ? { hi: `${cookName} की रसोई से`, en: `From ${cookName}'s kitchen` } : { hi: "घर की रसोई से", en: "From a family kitchen" };
  const allPhotos = l.steps.flatMap((s) => s.photos);
  const cover = allPhotos.at(-1);
  const ingById = new Map(l.ingredients.map((i) => [i.id, i]));
  const meta: string[] = [];
  if (l.servings.count || l.servings.text) meta.push(`${showHi ? "परोसें" : "Serves"}: ${esc(String(l.servings.count ?? l.servings.text))}${l.servings.provenance === "estimated" ? " (≈)" : ""}`);
  if (l.totalTimeMin) meta.push(`${showHi ? "समय" : "Time"}: ${l.totalTimeMin} min`);
  if (l.dish.region) meta.push(esc(l.dish.region));

  const steps = l.steps
    .map((s, idx) => {
      const used = s.ingredientIds.map((id) => ingById.get(id)).filter(Boolean) as Ingredient[];
      const info: string[] = [];
      if (s.heat) info.push(`🔥 ${{ low: showHi ? "धीमी आँच" : "low heat", medium: showHi ? "मध्यम आँच" : "medium heat", high: showHi ? "तेज़ आँच" : "high heat", off: showHi ? "आँच बंद" : "heat off" }[s.heat]}`);
      if (s.durationSec || s.durationText) info.push(`⏱ ${esc(fmtTime(s.durationSec, s.durationText))}${s.durationProvenance === "estimated" ? " (≈)" : ""}`);
      if (s.timedSec) info.push(`${showEn ? "Svaad's clock" : "स्वाद की घड़ी"}: ${esc(clock(s.timedSec, showEn))}`);
      return `<section class="step">
  <div class="num">${idx + 1}</div>
  <div class="body">
    ${pair(s.action.hi, s.action.en, "action")}
    ${used.length ? `<div class="uses">${used.map((i) => esc(showHi ? i.name.hi || i.name.en : i.name.en || i.name.hi)).join(" · ")}</div>` : ""}
    ${info.length ? `<div class="info">${info.join("&nbsp;&nbsp;")}</div>` : ""}
    ${s.sensoryCues.map((c) => `<div class="cue"><b>${showHi ? "पहचान" : "How to tell"}:</b> ${pair(c.hi, c.en)}</div>`).join("")}
    ${s.tips.map((t) => `<div class="tip">💡 ${pair(t.hi, t.en)}</div>`).join("")}
    ${s.photos.filter((p) => photos[p.id]).map((p) => `<figure><img src="${photos[p.id]}"/>${p.caption ? `<figcaption>${esc(showHi ? p.caption.hi || p.caption.en : p.caption.en || p.caption.hi)}</figcaption>` : ""}</figure>`).join("")}
  </div>
</section>`;
    })
    .join("\n");

  return `<!doctype html><html lang="${showHi ? "hi" : "en"}"><head><meta charset="utf-8"/>
<title>${esc(l.dish.name.en || l.dish.name.hi || "Recipe")}</title>
<style>
${fonts()}
@page{size:A5;margin:14mm 12mm 16mm}
*{box-sizing:border-box}
body{font-family:"Svaad Sans",sans-serif;color:#2b1d14;font-size:10.5pt;line-height:1.55;margin:0}
.hi{font-family:"Svaad Sans",sans-serif}
h1,h2,.serif{font-family:"Svaad Serif",serif}
.cover{height:178mm;display:flex;flex-direction:column;justify-content:center;text-align:center;page-break-after:always}
.cover .kicker{letter-spacing:.2em;text-transform:uppercase;font-size:8pt;color:#9a5b2c}
.cover h1{font-size:30pt;line-height:1.25;margin:6mm 0 2mm;color:#7a2e12}
.cover .en-title{font-family:"Svaad Serif",serif;font-size:16pt;color:#5a3a26}
.cover img{width:100%;max-height:82mm;object-fit:cover;border-radius:4mm;margin:7mm 0}
.cover .by{font-size:11pt;color:#5a3a26}
.meta{font-size:9pt;color:#7b5a44;margin-top:3mm}
.desc{margin-top:4mm;font-size:10pt;color:#4a3426}
h2{font-size:15pt;color:#7a2e12;border-bottom:1.5px solid #e8c9a6;padding-bottom:1.5mm;margin:0 0 4mm}
h2 small{font-family:"Svaad Sans",sans-serif;font-size:9pt;color:#9a7a64;font-weight:400;margin-left:2mm}
.ings{width:100%;border-collapse:collapse;margin-bottom:6mm}
.ings td{padding:1.6mm 1mm;border-bottom:1px dotted #e3cdb6;vertical-align:top}
.ings td.name .en{font-size:8.5pt;color:#8a6a54}
.q{font-weight:600}.q.missing{font-weight:400;color:#b08a70;font-style:italic}
.said{color:#8a6a54;font-size:8.5pt}
.badge{display:inline-block;font-size:7pt;padding:0 1.6mm;border-radius:2mm;margin-left:1mm;vertical-align:1px}
.badge.est{background:#fbecd9;color:#9a5b2c}.badge.seen{background:#e5f0e6;color:#3d6b45}
.utensils{font-size:9pt;color:#5a3a26;margin:-2mm 0 6mm}
.step{display:flex;gap:4mm;margin-bottom:5mm;page-break-inside:avoid}
.step .num{flex:0 0 8mm;height:8mm;border-radius:50%;background:#7a2e12;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:10pt}
.step .body{flex:1}
.action.hi{font-size:11pt;font-weight:500}.action.en{font-size:9.5pt;color:#5a3a26}
.uses{font-size:8.5pt;color:#9a7a64;margin-top:1mm}
.info{font-size:8.5pt;color:#5a3a26;margin-top:1mm}
.cue,.tip{font-size:9pt;margin-top:1.5mm;padding:1.5mm 2.5mm;border-radius:2mm}
.cue{background:#fff6ea;border-left:2px solid #e3a868}.tip{background:#f3f7ef;border-left:2px solid #8bb07c}
.cue .hi,.cue .en,.tip .hi,.tip .en{display:inline}.cue .en,.tip .en{color:#6a4a36;margin-left:1.5mm}
figure{margin:2.5mm 0 0}figure img{width:100%;max-height:60mm;object-fit:cover;border-radius:2.5mm}
figcaption{font-size:8pt;color:#8a6a54;margin-top:1mm}
.story{page-break-before:always;font-family:"Svaad Serif",serif;font-size:11pt;line-height:1.7}
.story .en{font-size:10pt;color:#5a3a26;margin-top:3mm}
.footer{margin-top:10mm;text-align:center;font-size:8pt;color:#b08a70}
.legend{font-size:8pt;color:#9a7a64;margin:-2mm 0 4mm}
.nutrition{page-break-before:always}
table.nut{width:100%;border-collapse:collapse;margin-bottom:5mm;font-variant-numeric:tabular-nums}
table.nut td{padding:1.6mm 1mm;border-bottom:1px dotted #e3cdb6}
table.nut td:last-child{text-align:right;font-weight:600}
table.nut tr:first-child td{font-size:12pt;font-weight:700}
.nutrition .src{font-size:7.5pt;color:#9a7a64;margin-top:5mm}
</style></head><body>
<div class="cover">
  <div class="kicker">${showHi ? "पारिवारिक नुस्खा" : ""}${showHi && showEn ? " · " : ""}${showEn ? "Family recipe" : ""}</div>
  ${showHi && l.dish.name.hi ? `<h1>${esc(l.dish.name.hi)}</h1>` : `<h1>${esc(l.dish.name.en)}</h1>`}
  ${showHi && showEn && l.dish.name.en ? `<div class="en-title">${esc(l.dish.name.en)}</div>` : ""}
  ${cover && photos[cover.id] ? `<img src="${photos[cover.id]}"/>` : ""}
  <div class="by">${pair(byline.hi, byline.en)}</div>
  ${meta.length ? `<div class="meta">${meta.join(" · ")}</div>` : ""}
  ${l.dish.description ? `<div class="desc">${pair(l.dish.description.hi, l.dish.description.en)}</div>` : ""}
</div>
<h2>${showHi ? "सामग्री" : "Ingredients"}${showHi && showEn ? "<small>Ingredients</small>" : ""}</h2>
<div class="legend">${showHi ? "“अंदाज़ से” = उन्होंने अंदाज़े से बताया" : ""}${showHi && showEn ? " · " : ""}${showEn ? "“approx.” = the cook measures by eye" : ""}</div>
<table class="ings">
${l.ingredients
  .map(
    (i) => `<tr><td class="name">${pair(i.name.hi, i.name.en)}${i.prep ? `<div class="en">${esc(showHi ? i.prep.hi || i.prep.en : i.prep.en)}</div>` : ""}</td><td>${showHi ? qty(i, "hi") : qty(i, "en")}${showHi && showEn && i.quantity.amount != null && i.quantity.text ? `<div class="said">${esc(`${i.quantity.amount}${i.quantity.unit ? " " + i.quantity.unit : ""}`)}</div>` : ""}</td></tr>`,
  )
  .join("\n")}
</table>
${l.utensils.length ? `<div class="utensils"><b>${showHi ? "बर्तन" : "Utensils"}:</b> ${l.utensils.map((u) => esc(showHi ? u.name.hi || u.name.en : u.name.en)).join(", ")}</div>` : ""}
<h2>${showHi ? "बनाने की विधि" : "Method"}${showHi && showEn ? "<small>Method</small>" : ""}</h2>
${steps}
${l.tips.length ? `<h2>${showHi ? "ख़ास बातें" : "Tips"}${showHi && showEn ? "<small>Tips</small>" : ""}</h2>${l.tips.map((t) => `<div class="tip">💡 ${pair(t.text.hi, t.text.en)}</div>`).join("")}` : ""}
${opts.nutrition ? nutritionHtml(opts.nutrition, showHi, showEn) : ""}
${l.story && (l.story.hi || l.story.en) ? `<div class="story"><h2>${showHi ? "इस नुस्ख़े की कहानी" : "The story"}</h2>${pair(l.story.hi, l.story.en)}</div>` : ""}
<div class="footer">${showHi ? "स्वाद के साथ रिकॉर्ड किया गया" : ""}${showHi && showEn ? " · " : ""}${showEn ? "Recorded with Svaad.ai" : ""}</div>
</body></html>`;
}
