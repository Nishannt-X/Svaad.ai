/**
 * Nutrition and the session walkthrough for books that live in the browser:
 * the sample archive and demo recordings. Recipes on the service get both
 * from the API instead.
 */
import type { HealthTag, Moment, Nutrition, NutritionSummary, SessionStory, Understanding } from "@svaad/contracts";
import { computeNutrition, matchByName, nutritionOfLedger, summarize } from "@svaad/contracts/health";
import { load } from "./api/store";
import { demoStoryKey } from "./session/replay";
import type { Book } from "./model";

/**
 * Nutrition computed here, matching ingredients to the food table by name only.
 * The INDB dish list is loaded only now, so pages that never show a nutrition
 * card do not carry it.
 */
export async function localNutrition(book: Book): Promise<Nutrition> {
  const l = book.ledger;
  const foods = new Map(l.ingredients.map((i) => [i.id, matchByName(i.name)]));
  const computed = computeNutrition(l, foods);
  const { referenceFor } = await import("@svaad/contracts/health/dishes");
  return { recipeId: book.id, version: l.version, computedAt: l.updatedAt, ...computed, reference: referenceFor(l, computed) };
}

/** Marks the walkthrough rebuilt from a sample book (no recorded session behind it). */
export const SAMPLE_SESSION = "sample";

const qtyWords = (q: Book["ledger"]["ingredients"][number]["quantity"]) =>
  q.text || (q.amount != null ? `${q.amount}${q.unit ? " " + q.unit : ""}` : "");

/**
 * A walkthrough rebuilt from the book itself, step by step: the cook's words
 * for each amount as the book records them, the notes Svaad would make, the
 * clock and the pictures. Times are spaced evenly unless the book has them.
 */
export function rebuiltStory(book: Book): SessionStory {
  const l = book.ledger;
  const moments: Moment[] = [];
  let t = 0;
  const at = (gap = 12) => (t += gap);
  const add = (m: Omit<Moment, "hi" | "note" | "imageUrl"> & Partial<Moment>) => moments.push({ hi: null, note: null, imageUrl: null, ...m });
  const steps = [...l.steps].sort((a, b) => a.order - b.order);
  const used = new Set(steps.flatMap((s) => s.ingredientIds));
  const ingById = new Map(l.ingredients.map((i) => [i.id, i]));

  const ingredient = (id: string) => {
    const i = ingById.get(id);
    if (!i) return;
    const q = i.quantity;
    const name = { en: i.name.en || i.name.hi, hi: i.name.hi || i.name.en };
    const words = q.evidence?.words || (q.text ? `${q.text} ${name.hi}` : "");
    const when = q.evidence?.t ?? at();
    if (words && q.provenance !== "missing") add({ t: when, kind: "cook", text: words });
    if (q.provenance === "said") add({ t: when + 1, kind: "note", note: "filled", text: `Amount filled: ${name.en}, ${qtyWords(q)}`, hi: `मात्रा भरी: ${name.hi}, ${qtyWords(q)}` });
    else if (q.provenance === "seen") add({ t: when + 1, kind: "note", note: "check", text: `Seen on camera: ${name.en}, ${qtyWords(q)}`, hi: `कैमरे पर देखा: ${name.hi}, ${qtyWords(q)}` });
    else if (q.provenance === "estimated") add({ t: when + 1, kind: "note", note: "estimate", text: `Kept as her words: ${name.en}${q.text ? `, “${q.text}”` : ""}`, hi: `उनके शब्दों में रखा: ${name.hi}${q.text ? `, “${q.text}”` : ""}` });
    else add({ t: when, kind: "note", note: "asked", text: `Remembering the question: how much: ${name.en}`, hi: `सवाल याद है: कितना: ${name.hi}` });
  };

  if (l.servings.count || l.servings.text) {
    add({ t: at(4), kind: "note", note: "filled", text: `Servings: ${l.servings.count ?? l.servings.text}`, hi: `हिस्से: ${l.servings.count ?? l.servings.text}` });
  }
  for (const i of l.ingredients) if (!used.has(i.id)) ingredient(i.id);
  for (const s of steps) {
    add({ t: at(), kind: "note", note: "clock", text: `Step ${s.order}: ${s.action.en || s.action.hi}`, hi: `चरण ${s.order}: ${s.action.hi || s.action.en}` });
    for (const id of s.ingredientIds) ingredient(id);
    for (const c of s.sensoryCues) add({ t: at(6), kind: "note", note: "check", text: `Sign it is done: ${c.en || c.hi}`, hi: `पहचान: ${c.hi || c.en}` });
    for (const p of s.photos)
      add({ t: at(6), kind: "photo", text: p.caption?.en ? `Picture kept: ${p.caption.en}` : "Picture kept", hi: p.caption?.hi ? `फ़ोटो रखी: ${p.caption.hi}` : null, imageUrl: p.url });
    if (s.timedSec) {
      at(s.timedSec);
      const m = Math.floor(s.timedSec / 60);
      const sec = Math.round(s.timedSec % 60);
      add({ t, kind: "note", note: "clock", text: `Clock: step ${s.order} took ${m ? `${m} min ` : ""}${sec} s`, hi: `घड़ी: चरण ${s.order} में ${m ? `${m} मिनट ` : ""}${sec} सेकंड` });
    }
  }
  moments.sort((a, b) => a.t - b.t);
  const n = (k: Moment["kind"]) => moments.filter((x) => x.kind === k).length;
  return {
    sessionId: SAMPLE_SESSION,
    startedAt: null,
    durationSec: moments.at(-1)?.t ?? 0,
    moments,
    counts: { heard: n("cook"), said: n("svaad"), seen: n("seen") + n("looked"), photos: n("photo"), notes: n("note") },
    review: null,
  };
}

/** The demo recording's own moments when there are any, otherwise the walkthrough rebuilt from the book. */
export function localUnderstanding(book: Book): Understanding {
  const kept = load<Understanding | null>(demoStoryKey(book.id), null);
  if (kept?.sessions.length) return kept;
  return { recipeId: book.id, sessions: [rebuiltStory(book)] };
}

/** The nutrition line for a book: what it carries, or worked out from its full ledger. Locked previews have no amounts, so they only ever carry it. */
export function healthOf(book: Book): NutritionSummary | null {
  if (book.health !== undefined) return book.health;
  if (!book.unlocked || !book.ledger.ingredients.length) return null;
  return summarize(nutritionOfLedger(book.ledger));
}

/** Short names for the tags, as shown on cards and in the filter. */
export const HEALTH_LABEL: Record<HealthTag, { en: string; hi: string; help: { en: string; hi: string } }> = {
  high_protein: { en: "High protein", hi: "प्रोटीन भरपूर", help: { en: "10 g or more protein a serving", hi: "हर हिस्से में 10 g या ज़्यादा प्रोटीन" } },
  light: { en: "Light", hi: "हल्का", help: { en: "Up to 250 kcal a serving", hi: "हर हिस्से में 250 kcal तक" } },
  low_salt: { en: "Low salt", hi: "कम नमक", help: { en: "Up to 400 mg sodium a serving", hi: "हर हिस्से में 400 mg सोडियम तक" } },
  high_fibre: { en: "High fibre", hi: "ज़्यादा फ़ाइबर", help: { en: "5 g or more fibre a serving", hi: "हर हिस्से में 5 g या ज़्यादा फ़ाइबर" } },
};
