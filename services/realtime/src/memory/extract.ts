/**
 * After a capture session: one scribe-model call reads the conversation and
 * proposes durable facts about the cook (who she cooks for, the oil she always
 * uses, Jain or no onion-garlic, what she calls a teaspoon, her katori size if
 * she said it). Each fact must quote her words, and the quote must really be
 * in what she said, or it is dropped. Failures are ignored by the caller.
 */
import { CookFactKind, MeasureUnit, type CookFact } from "@svaad/contracts";
import { z } from "zod";
import { newId } from "../app/context";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import { measureFact } from "./facts";

export const EXTRACT_SYSTEM_PROMPT = `You read a conversation between Svaad (a recipe-recording assistant) and a home cook, and list DURABLE facts about the cook that will still be true in their next cooking session.

Keep only facts the cook said about themselves or their kitchen:
- household: who they usually cook for ("ghar mein hum 4 log hain", "for my two kids").
- habit: what they always do or use ("main hamesha sarson ka tel use karti hoon", "I always use a pressure cooker").
- diet: their diet rules (Jain, no onion or garlic, eggless, vegan, no sugar for a diabetic family member).
- measure: what their own katori, chammach, glass or cup holds, ONLY if they gave a size in ml or grams ("meri katori 150 ml ki hai", "my spoon is about 10 ml").
- preference: lasting taste preferences ("hum kam teekha khaate hain").
- other: anything else durable about how they cook.

Do NOT include:
- anything about only this recipe (its ingredients, amounts, steps, servings for this dish);
- anything Svaad said, guessed or suggested;
- guesses or inferences of your own; if unsure, leave it out.

Every fact must quote the cook's exact words from the conversation in "words" (copy them, same script).
Answer ONLY with JSON:
{"facts":[{"kind":"household|habit|diet|measure|preference|other","en":"<short English, about them in the third person>","hi":"<same in Devanagari Hindi>","words":"<their exact words>","unit":"katori|chammach|glass|cup"|null,"ml":<number>|null}]}
Return {"facts":[]} when there is nothing durable.`;

const Proposed = z.object({
  kind: CookFactKind,
  en: z.string().min(2).max(200),
  hi: z.string().max(200).nullish(),
  words: z.string().min(2).max(300),
  unit: MeasureUnit.nullish(),
  ml: z.number().positive().max(2000).nullish(),
});
const Proposal = z.object({ facts: z.array(z.unknown()).max(20) });

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/** True when the quoted words are (nearly all) in what the cook said. */
export function quotedFromCook(words: string, cookText: string): boolean {
  const q = norm(words);
  const all = norm(cookText);
  if (!q) return false;
  if (all.includes(q)) return true;
  // Small transcription differences: most of the quoted words must appear in order-free form.
  const have = new Set(all.split(" "));
  const w = q.split(" ");
  return w.length >= 2 && w.filter((x) => have.has(x)).length / w.length >= 0.85;
}

export interface ExtractContext {
  sessionId: string;
  at?: string;
}

/**
 * Validates a model proposal into facts: schema, quote really from the cook,
 * and for a measure, the number must be in her words (never invented).
 */
export function validateProposal(json: unknown, cookLines: string[], ctx: ExtractContext): CookFact[] {
  const parsed = Proposal.safeParse(json);
  if (!parsed.success) return [];
  const cookText = cookLines.join(" \n ");
  const at = ctx.at ?? new Date().toISOString();
  const out: CookFact[] = [];
  for (const raw of parsed.data.facts) {
    const p = Proposed.safeParse(raw);
    if (!p.success) continue;
    const f = p.data;
    if (!quotedFromCook(f.words, cookText)) continue;
    const source = { sessionId: ctx.sessionId, t: null, words: f.words.trim(), frameKey: null };
    if (f.kind === "measure") {
      // A size only counts when her own words carry the number.
      if (!f.unit || f.ml == null) continue;
      const digits = f.words.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      if (!digits.includes(f.ml)) continue;
      out.push(measureFact(f.unit, { lo: f.ml, hi: f.ml }, "said", source, at));
      continue;
    }
    out.push({ id: newId("mem"), kind: f.kind, text: { en: f.en.trim(), hi: (f.hi ?? "").trim() }, value: null, source, at });
  }
  return out;
}

export type ExtractCall = (system: string, user: string) => Promise<unknown>;

const defaultCall: ExtractCall = async (system, user) =>
  (await streamJson({ modelId: config.scribeModel, system, user, maxTokens: 900, temperature: 0, timeoutMs: 30000 })).json;

/** Durable facts from one session's conversation. Throws only if the model call fails. */
export async function extractCookFacts(
  history: { who: "cook" | "svaad" | "event"; text: string }[],
  ctx: ExtractContext,
  call: ExtractCall = defaultCall,
): Promise<CookFact[]> {
  const cookLines = history.filter((h) => h.who === "cook").map((h) => h.text);
  if (!cookLines.length) return [];
  const convo = history
    .filter((h) => h.who !== "event")
    .slice(-160)
    .map((h) => `${h.who === "cook" ? "Cook" : "Svaad"}: ${h.text}`)
    .join("\n");
  const json = await call(EXTRACT_SYSTEM_PROMPT, `CONVERSATION:\n${convo}\n\nList the durable facts about the cook as JSON.`);
  return validateProposal(json, cookLines, ctx);
}
