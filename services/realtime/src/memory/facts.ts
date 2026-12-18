/**
 * Cook memory: durable facts about one cook, kept across sessions, so Svaad
 * stops re-asking what she already told it and uses her own measures.
 *
 * Only what she said or showed is kept. Every fact quotes her words (or names
 * the camera picture it was read from); nothing is inferred.
 */
import type { CookFact, MeasureUnit } from "@svaad/contracts";
import type { HomeMeasures } from "@svaad/contracts/health";
import { newId } from "../app/context";

export const MEASURE_UNITS: MeasureUnit[] = ["katori", "chammach", "glass", "cup"];

/** Ledger units that are one of her vessels (tsp/tbsp are standard spoons and are left alone). */
export function vesselOf(unit: string | null | undefined): MeasureUnit | null {
  const u = (unit ?? "").trim().toLowerCase();
  if (u === "katori" || u === "katoris" || u === "bowl") return "katori";
  if (u === "glass" || u === "glasses") return "glass";
  if (u === "spoon" || u === "chammach" || u === "spoons") return "chammach";
  if (u === "cup" || u === "cups") return "cup";
  return null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Two facts are the same when they are the same measure, or say the same thing. */
function sameFact(a: CookFact, b: CookFact): boolean {
  if (a.id === b.id) return true;
  if (a.kind === "measure" && b.kind === "measure") return !!a.value && !!b.value && a.value.unit === b.value.unit;
  if (a.kind !== b.kind) return false;
  const ea = norm(a.text.en);
  const eb = norm(b.text.en);
  if (ea && ea === eb) return true;
  // One durable fact per topic for these kinds: her household size and her diet change as a whole.
  return a.kind === "household" || a.kind === "diet" ? sameTopic(ea, eb) : false;
}

/** "Cooks for 4 people" and "cooks for 5 people" are the same topic; "Jain" and "no onion" are not compared. */
function sameTopic(a: string, b: string): boolean {
  const strip = (s: string) => s.replace(/\d+(\.\d+)?/g, "#");
  return !!a && strip(a) === strip(b);
}

/**
 * Merge new facts into what is known. A newer fact replaces the older one on
 * the same topic (it keeps the old id, so links and deletes stay stable).
 * A camera measurement is not replaced by a spoken one.
 */
export function mergeFacts(existing: CookFact[], incoming: CookFact[]): { facts: CookFact[]; changed: CookFact[] } {
  const out = existing.map((f) => ({ ...f }));
  const changed: CookFact[] = [];
  for (const f of incoming) {
    const i = out.findIndex((x) => sameFact(x, f));
    if (i < 0) {
      out.push(f);
      changed.push(f);
      continue;
    }
    const old = out[i]!;
    if (old.kind === "measure" && old.value?.how === "camera" && f.value?.how === "said") continue;
    if (Date.parse(f.at) < Date.parse(old.at)) continue;
    const next = { ...f, id: old.id };
    out[i] = next;
    changed.push(next);
  }
  return { facts: out, changed };
}

/** Her measures for nutrition: unit → millilitre range. */
export function measuresOf(facts: CookFact[]): HomeMeasures {
  const m: HomeMeasures = {};
  for (const f of facts) {
    if (f.kind !== "measure" || !f.value) continue;
    const prev = m[f.value.unit];
    // A camera measurement wins over a spoken one for the same vessel.
    if (prev && prev.how === "camera" && f.value.how === "said") continue;
    m[f.value.unit] = { ml: f.value.ml, how: f.value.how };
  }
  return m;
}

const mlText = (r: { lo: number; hi: number }) => (Math.round(r.lo) === Math.round(r.hi) ? `${Math.round(r.lo)} ml` : `${Math.round(r.lo)}–${Math.round(r.hi)} ml`);

const UNIT_HI: Record<MeasureUnit, string> = { katori: "कटोरी", chammach: "चम्मच", glass: "गिलास", cup: "कप" };

/** A measure fact from a measurement (camera) or her words. */
export function measureFact(
  unit: MeasureUnit,
  ml: { lo: number; hi: number },
  how: "camera" | "said",
  source: CookFact["source"],
  at = new Date().toISOString(),
): CookFact {
  const r = { lo: Math.round(ml.lo), hi: Math.round(ml.hi) };
  const by = how === "camera" ? { en: "measured on camera", hi: "कैमरे पर नापा" } : { en: "as she said", hi: "उनके बताए अनुसार" };
  return {
    id: newId("mem"),
    kind: "measure",
    text: { en: `Her ${unit} holds about ${mlText(r)} (${by.en})`, hi: `उनकी ${UNIT_HI[unit]} में लगभग ${mlText(r)} आता है (${by.hi})` },
    value: { unit, ml: r, how },
    source,
    at,
  };
}

/** The note shown when Svaad uses a fact ("Remembered: her katori is about 150 ml"). */
export function rememberedNote(f: CookFact): { en: string; hi: string } {
  return { en: `Remembered: ${lowerFirst(f.text.en || f.text.hi)}`, hi: `याद है: ${f.text.hi || f.text.en}` };
}
const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/**
 * The "WHAT YOU KNOW ABOUT THIS COOK" section of the capture prompt, or ""
 * when nothing is known. The rules travel with the facts, so the static system
 * prompt does not change.
 */
export function memoryPromptSection(facts: CookFact[]): string {
  if (!facts.length) return "";
  const lines = facts.slice(-20).map((f) => {
    const words = f.source.words ? ` (her words: "${f.source.words.slice(0, 120)}")` : f.value?.how === "camera" ? " (measured on camera)" : "";
    return `- ${f.id} [${f.kind}]: ${f.text.en || f.text.hi}${words}`;
  });
  return [
    "WHAT YOU KNOW ABOUT THIS COOK (from earlier sessions; she told or showed you these):",
    ...lines,
    "How to use it:",
    "- Do not ask again for something listed here. Use it to suggest and let her confirm, briefly and warmly (\"पिछली बार 4 लोगों के लिए बनाया था, आज भी उतना ही?\"), gender-neutral unless the LEDGER shows it.",
    "- NEVER fill an amount, servings, heat or time from this list on your own: a remembered fact is a suggestion until she confirms it today. A measure here only tells you what her katori/chammach/glass holds; the amount itself still comes from her.",
    "- If she says something different today, today's words win.",
    `- When your reply uses one of these facts, add "memory_used": ["<id>"] as the last key of your JSON.`,
  ].join("\n");
}
