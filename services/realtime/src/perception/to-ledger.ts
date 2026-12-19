/**
 * Converts the investigator's evidence-backed report into the RecipeLedger the
 * rest of Svaad uses (book, library, marketplace, cook-along). Step photos are
 * the frames of the real session at the moment the investigator picked.
 * Open doubts become open questions for the cook.
 */
import type { RecipeLedger } from "@svaad/contracts";

type Heat = "low" | "medium" | "high" | "off";
import type { Report } from "./investigator";

const HEATS: Heat[] = ["low", "medium", "high", "off"];
function heatOf(h: string | null): Heat | null {
  const t = (h ?? "").toLowerCase();
  return HEATS.find((x) => t.includes(x)) ?? null;
}

export function reportToLedger(r: Report, opts: { id: string; photoKeyAt?: (t: number) => string | null }): RecipeLedger {
  const now = new Date().toISOString();
  const split = (q: string | null) => {
    const [hi, en] = (q ?? "").split(" / ");
    return { hi: hi ?? "", en: en ?? hi ?? "" };
  };
  return {
    id: opts.id,
    version: 1,
    status: r.doubts.length ? "draft" : "complete",
    dish: { name: r.dish, region: null, category: null, diet: null, description: null, meals: [], tastes: [] },
    servings: { count: null, text: null, provenance: "missing" },
    cook: { mode: "anonymous", name: null, addressAs: "aap", gender: "unknown", userId: null },
    language: "hinglish",
    ingredients: r.ingredients.map((i, n) => {
      const q = split(i.quantity);
      return {
        id: `ing_${n + 1}`,
        name: { hi: i.hi, en: i.en },
        quantity: { amount: null, unit: null, text: q.hi || q.en, provenance: i.provenance, note: q.en && q.en !== q.hi ? q.en : null },
        prep: null,
        optional: false,
      };
    }),
    utensils: [],
    steps: [...r.steps]
      .sort((a, b) => a.t - b.t)
      .map((s, n) => {
        const key = s.photo_t != null ? opts.photoKeyAt?.(s.photo_t) : null;
        return {
          id: `step_${n + 1}`,
          order: n + 1,
          action: { hi: s.hi, en: s.en },
          ingredientIds: [],
          utensilIds: [],
          durationSec: null,
          durationText: s.duration,
          durationProvenance: s.duration ? "said" : "missing",
          heat: heatOf(s.heat),
          // Cues carry their source so the book can show what was seen on camera.
          sensoryCues: s.cues.map((c) => ({ hi: c.hi, en: c.en })),
          photos: key ? [{ id: `ph_${n + 1}`, key, url: null, stepId: `step_${n + 1}`, caption: null, source: "agent" as const, takenAt: now }] : [],
          tips: [],
          startedAt: null,
          cueAt: null,
          timedSec: null,
        };
      }),
    openQuestions: r.doubts.map((d, n) => ({
      id: `q_${n + 1}`,
      about: "other" as const,
      refId: null,
      question: { hi: d.question_hi, en: d.question_en },
      status: "open" as const,
      askedCount: 0,
    })),
    tips: [],
    story: null,
    totalTimeMin: null,
    createdAt: now,
    updatedAt: now,
  };
}
