/**
 * Kitchen sense in the service: the deterministic rules (shared with the
 * browser, in @svaad/contracts/kitchen-sense) plus one cheap model pass at the
 * end of a session for doubts the rules cannot express.
 *
 * Neither ever changes an amount. The model may only write questions: any
 * doubt that carries a number is thrown away, and a failed call adds nothing.
 */
import type { RecipeLedger } from "@svaad/contracts";
import { applyChecks, kitchenSense, type Check } from "@svaad/contracts/kitchen-sense";
import { z } from "zod";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";

export { applyChecks, checkQuestionId, kitchenSense, LIMITS, type Check } from "@svaad/contracts/kitchen-sense";

const SYSTEM = `You check a home recipe that a cook dictated, for things that do not make kitchen sense: a step that cannot work in that order, a contradiction between steps, a step that needs an ingredient the list lacks, a food-safety slip. You do NOT judge taste, style or authenticity, and the cook is the expert.
Rules:
- Output only questions for the cook, polite and short, as she would hear them spoken.
- Never state, suggest or correct an amount, a number, a time or a temperature. No digits at all.
- Skip anything in ALREADY ASKED.
- At most 3 doubts; none is fine and usual.
Output only JSON: {"doubts":[{"ref":"<ingredient or step id, or null>","about":"ingredient"|"step"|"servings"|"other","en":"<question in English>","hi":"<the same question in Devanagari Hindi>","why":"<one plain English sentence>"}]}`;

const Doubt = z.object({
  ref: z.string().nullish().transform((v) => v ?? null),
  about: z.enum(["ingredient", "step", "servings", "other"]).catch("other"),
  en: z.string().min(4).max(200),
  hi: z.string().min(2).max(200),
  why: z.string().min(4).max(300),
});
const Reply = z.object({ doubts: z.array(z.unknown()).max(10).default([]) });

/** Digits (Latin or Devanagari) or number words: a doubt that names an amount is never kept. */
const NUMBERISH = /[0-9०-९]|\b(one|two|three|four|five|six|seven|eight|nine|ten|half|dozen|twice|thrice)\b|(एक|दो|तीन|चार|पाँच|आधा|आधी)/i;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

function compact(l: RecipeLedger) {
  return JSON.stringify({
    dish: l.dish.name.en || l.dish.name.hi,
    servings: l.servings.text ?? l.servings.count,
    ingredients: l.ingredients.map((i) => `${i.id}: ${i.name.en || i.name.hi} = ${i.quantity.text || `${i.quantity.amount ?? "?"} ${i.quantity.unit ?? ""}`} (${i.quantity.provenance})`),
    steps: l.steps.map((s) => `${s.id} [${s.order}]: ${s.action.en || s.action.hi}${s.durationText ? ` | time ${s.durationText}` : ""}${s.heat ? ` | heat ${s.heat}` : ""}${s.ingredientIds.length ? ` | uses ${s.ingredientIds.join(",")}` : ""}`),
  });
}

/**
 * One model call that may add doubts the rules cannot express. Strictly
 * validated: unknown refs become null, doubts with numbers are dropped, and
 * any failure returns no doubts.
 */
export async function modelChecks(l: RecipeLedger, known: Check[], opts: { timeoutMs?: number; model?: string; call?: typeof streamJson } = {}): Promise<Check[]> {
  if (l.ingredients.length + l.steps.length < 3) return [];
  const asked = [...known.map((c) => c.text.en), ...l.openQuestions.map((q) => q.question.en)].filter(Boolean);
  try {
    const res = await (opts.call ?? streamJson)({
      modelId: opts.model ?? config.scribeModel,
      system: SYSTEM,
      user: `RECIPE: ${compact(l)}\nALREADY ASKED: ${asked.length ? asked.join(" | ") : "nothing"}\nOutput only the JSON object.`,
      maxTokens: 600,
      temperature: 0,
      timeoutMs: opts.timeoutMs ?? 15000,
    });
    const ids = new Set([...l.ingredients.map((i) => i.id), ...l.steps.map((s) => s.id)]);
    const taken = new Set(known.map((c) => c.refId).filter(Boolean));
    const out: Check[] = [];
    for (const raw of Reply.parse(res.json).doubts) {
      const d = Doubt.safeParse(raw);
      if (!d.success) continue;
      const { en, hi, why, about } = d.data;
      if (NUMBERISH.test(en) || NUMBERISH.test(hi) || !/[ऀ-ॿ]/.test(hi) || !en.includes("?")) continue;
      const ref = d.data.ref && ids.has(d.data.ref) ? d.data.ref : null;
      if (ref && taken.has(ref)) continue;
      if (ref) taken.add(ref);
      out.push({ id: `model-${ref ?? "recipe"}-${slug(en)}`, severity: "note", refId: ref, about: ref ? about : about === "servings" ? "servings" : "other", text: { en, hi }, why });
      if (out.length >= 3) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * The full check on a finished recipe: every rule (including those that judge
 * what is absent), then the model pass. Returns the ledger with the doubts
 * added as open questions, or null when nothing changed.
 */
export async function finalKitchenSense(l: RecipeLedger, opts: { model?: boolean; timeoutMs?: number; call?: typeof streamJson } = {}): Promise<{ ledger: RecipeLedger; added: Check[] } | null> {
  const rules = kitchenSense(l, { final: true });
  const a = applyChecks(l, rules, { source: "rules" });
  const extra = opts.model === false ? [] : await modelChecks(a.ledger, rules, { timeoutMs: opts.timeoutMs, call: opts.call });
  const b = applyChecks(a.ledger, extra, { source: "model" });
  if (!a.added.length && !a.resolved.length && !b.added.length) return null;
  const ledger = b.ledger;
  ledger.version = l.version + 1;
  ledger.updatedAt = new Date().toISOString();
  return { ledger, added: [...a.added, ...b.added] };
}
