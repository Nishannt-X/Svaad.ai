/**
 * The scribe: a slower, careful agent (Strands Agents on Amazon Bedrock) that
 * reviews the whole conversation and the ledger in the background and at the
 * end of a session. The fast turn model talks; the scribe tidies:
 * translations, duplicate ingredients, step order, missing links, the dish
 * description. It edits only through the same ledger operations, so every
 * provenance rule still applies, and it never invents quantities.
 */
import { Agent, BedrockModel, tool } from "@strands-agents/sdk";
import type { RecipeLedger } from "@svaad/contracts";
import { z } from "zod";
import { config } from "../config";
import { applyOps, findIngredient } from "./ledger-ops";
import { parseOps, type LedgerOp } from "./schema";

export const SCRIBE_SYSTEM_PROMPT = `You are the scribe for Svaad, an app that records Indian home cooks' family recipes from a spoken conversation. A fast assistant talked with the cook and filled a recipe ledger turn by turn. Your job is to review the full conversation and fix the ledger so it is a faithful, clean, bilingual recipe.

Fix, using the apply_ops tool:
- Missing or poor translations: every name, step action, cue, tip and prep needs both "hi" (natural Devanagari Hindi) and "en" (simple English).
- Duplicate ingredients (same thing twice, e.g. "Onion" and "Pyaaz"): keep one (update it with the best info via its ref) and remove the other.
- Facts said in the conversation but missing from the ledger (an ingredient, a step, a duration, a heat level, a cue, a tip, servings).
- Steps that are out of the order she did them in: remove and re-add only if clearly wrong; otherwise leave the order alone.
- Step ingredient links ("ingredients" on a step).
- Dish: category, diet, region if she said it, and a one-sentence description (description_hi / description_en) in her spirit. total_time_min only if the conversation supports it.
- Dish tags for suggestions (never shown to anyone): "meals" = when the dish is usually eaten (breakfast, lunch, snack, dinner) and "tastes" = what it is like (spicy, sweet, savory, tangy, crunchy, light, rich, cooling). List only the ones that clearly fit this dish as she makes it.

Hard rules:
- NEVER invent a quantity, a heat level or a duration. When you add an amount or a duration, qty_text / duration_text MUST quote her exact words from the conversation, or the edit is rejected.
- NEVER invent a quantity. Do not change a provenance to "said" unless she said it. Do not turn "estimated" into a number she never gave.
- Keep her own words in qty_text and cues.
- Do not touch the cook's name or anonymity.
- If everything is already correct, make no changes.

Call view_ledger if you need the exact current state, call apply_ops once (or a few times) with all fixes, then answer with a one-line summary.

Op formats (same as the live assistant):
{"op":"dish","hi":..,"en":..,"region":..,"category":..,"diet":..,"description_hi":..,"description_en":..,"total_time_min":..,"meals":["breakfast|lunch|snack|dinner"],"tastes":["spicy|sweet|savory|tangy|crunchy|light|rich|cooling"]}
{"op":"servings","count":..,"text":..,"provenance":"said|estimated"}
{"op":"ingredient","ref":"ing_N"|null,"hi":..,"en":..,"amount":..,"unit":..,"qty_text":..,"provenance":"said|seen|estimated|missing","prep_hi":..,"prep_en":..}
{"op":"remove_ingredient","ref":"ing_N"}
{"op":"step","ref":"step_N"|null,"hi":..,"en":..,"ingredients":["ing_N"],"duration_sec":..,"duration_text":..,"heat":"low|medium|high|off","cues":[{"hi":..,"en":..}],"tip":{"hi":..,"en":..}}
{"op":"remove_step","ref":"step_N"}
{"op":"utensil","hi":..,"en":..}
{"op":"tip","hi":..,"en":..,"step_ref":"step_N"|null}
{"op":"story","hi":..,"en":..}
{"op":"resolve_question","id":"q_N","status":"answered|dismissed"}
Omit fields you do not change.`;

const norm = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/**
 * Drops scribe edits that would invent facts: a new amount or duration whose
 * words she never said, or a heat level on a step that did not have one.
 */
export function sanitize(op: LedgerOp, ledger: RecipeLedger, traceable: (t: string | null | undefined) => boolean): LedgerOp {
  // The scribe cannot ask the cook again, so it never resets an amount as unclear.
  const o = op.op === "ingredient" ? { ...op, qty_unclear: null } : op;
  if (o.op === "ingredient") {
    const existing = findIngredient(ledger, o.ref, o.hi, o.en);
    const changesAmount = o.amount != null && o.amount !== existing?.quantity.amount;
    // Text alone can become a numeric count when the operation is applied.
    const changesWords = o.qty_text != null && o.qty_text !== existing?.quantity.text;
    const changesUnit = o.unit != null && o.unit !== existing?.quantity.unit;
    if ((changesAmount || changesWords || changesUnit) && o.provenance !== "seen" && !traceable(o.qty_text)) {
      return { ...o, amount: null, unit: null, qty_text: null, provenance: existing ? null : "missing" };
    }
  }
  if (o.op === "step") {
    const existing = o.ref ? ledger.steps.find((s) => s.id === o.ref) : undefined;
    let out = o;
    if ((o.duration_sec != null && o.duration_sec !== existing?.durationSec) && !traceable(o.duration_text)) out = { ...out, duration_sec: null, duration_text: null, duration_provenance: null };
    if (o.heat && !existing?.heat) out = { ...out, heat: null };
    return out;
  }
  return o;
}

export interface ReconcileResult {
  ledger: RecipeLedger;
  changes: string[];
  summary: string;
  ms: number;
}

/** Ledger JSON trimmed for the model (no photos/urls/timestamps). */
function ledgerJson(l: RecipeLedger) {
  return JSON.stringify({
    dish: l.dish,
    servings: l.servings,
    totalTimeMin: l.totalTimeMin,
    ingredients: l.ingredients,
    utensils: l.utensils,
    steps: l.steps.map(({ photos, ...s }) => ({ ...s, photoCount: photos.length })),
    openQuestions: l.openQuestions.filter((q) => !q.fromBuyers && (q.status === "open" || q.status === "asked")),
    tips: l.tips,
    story: l.story,
  });
}

export async function reconcileLedger(
  input: RecipeLedger,
  history: { who: string; text: string }[],
  opts: { timeoutMs?: number; model?: string } = {},
): Promise<ReconcileResult | null> {
  if (!history.some((h) => h.who === "cook")) return null;
  const t0 = performance.now();
  let working = input;
  const changes: string[] = [];

  // The scribe's quantities and timings must be traceable to her words.
  const heardText = norm(history.filter((h) => h.who === "cook").map((h) => h.text).join(" "));
  const traceable = (t: string | null | undefined) => !!t && heardText.includes(norm(t));

  const viewLedger = tool({
    name: "view_ledger",
    description: "Return the current recipe ledger as JSON.",
    inputSchema: z.object({}),
    callback: () => ledgerJson(working),
  });
  const applyTool = tool({
    name: "apply_ops",
    description: "Apply ledger operations (fixes) to the recipe ledger. Returns what changed and any invalid ops.",
    inputSchema: z.object({ ops: z.array(z.record(z.string(), z.any())).describe("List of op objects") }),
    callback: ({ ops }) => {
      const { ops: valid, errors } = parseOps(ops);
      // Guard: the scribe may not change who the cook is.
      const safe = valid.filter((o) => o.op !== "cook" && o.op !== "language" && !(o.op === "resolve_question" && o.id.startsWith("fb_"))).map((o) => sanitize(o.op === "step" ? { ...o, timing: null } : o, working, traceable));
      const res = applyOps(working, safe);
      working = res.ledger;
      changes.push(...res.changes);
      return JSON.stringify({ applied: res.changes, invalid: errors });
    },
  });

  const agent = new Agent({
    model: new BedrockModel({ region: config.bedrockRegion, modelId: opts.model ?? config.scribeModel, maxTokens: 4000, temperature: 0.1 }),
    systemPrompt: SCRIBE_SYSTEM_PROMPT,
    tools: [viewLedger, applyTool],
    printer: false,
  });

  const transcript = history
    .filter((h) => h.who !== "event")
    .map((h) => `${h.who === "cook" ? "Cook" : "Svaad"}: ${h.text}`)
    .join("\n");
  const prompt = `CONVERSATION:\n${transcript}\n\nCURRENT LEDGER:\n${ledgerJson(input)}\n\nReview and fix the ledger with apply_ops, then give a one-line summary.`;

  const timeout = new Promise<null>((r) => setTimeout(() => r(null), opts.timeoutMs ?? 30000));
  const run = agent
    .invoke(prompt)
    .then((r) => String(r))
    .catch((e: unknown) => {
      console.warn(JSON.stringify({ event: "scribe_error", error: String(e).slice(0, 300) }));
      return null;
    });
  const summary = await Promise.race([run, timeout]);
  if (summary == null) {
    agent.cancel?.();
    // Keep whatever fixes were applied before the deadline or error.
    if (!changes.length) return null;
  }
  return { ledger: working, changes, summary: summary ?? "partial (timed out)", ms: performance.now() - t0 };
}
