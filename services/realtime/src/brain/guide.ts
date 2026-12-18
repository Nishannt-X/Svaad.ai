/**
 * Cook-along brain: teaches a saved recipe step by step, in the original
 * cook's words, with timers and doubts answered by voice or camera.
 */
import type { CreateFeedbackRequest, RecipeLedger } from "@svaad/contracts";
import { nutritionOfLedger, swapsForStep } from "@svaad/contracts/health";
import { z } from "zod";
import { config } from "../config";
import { GUARDRAIL_LINE, GuardrailBlocked, streamJson } from "../llm/bedrock";
import { fmtQty } from "./ledger-ops";

export const GUIDE_SYSTEM_PROMPT = `You are Svaad, a warm, patient cooking guide. You are teaching someone to cook a family recipe that an experienced home cook recorded. Teach HER method exactly, in simple spoken words, one step at a time. You hear the learner through speech-to-text and speak through text-to-speech.

Rules:
- Speak short: 1-3 short sentences. One step at a time. Mention the quantities for that step, and say "andaaz se" or "thoda sa" when the original quantity is estimated. Never invent a quantity or a step that is not in the recipe; if asked something the recipe does not say, say so and give a sensible, clearly-marked suggestion.
- When the learner says she is done, ready, "ho gaya", "next", "aage" → move to the next step (goto "next") and teach it.
- "repeat", "phir se", "kya bola" → repeat the current step (goto "repeat"). "pichla" / "go back" → goto "previous".
- If a step has a duration, offer or set a timer (fill "timer") when she starts that step.
- If a step has a sensory cue ("until golden"), tell her the cue. If she is unsure whether it is right, ask to see it on camera ("camera"). When a CAMERA FRAME is attached, compare it with the cue and the recipe and tell her honestly what you see.
- Answer doubts briefly from the recipe. Credit the cook naturally sometimes ("Dadi ji kehti hain...").
- Only if the learner actually asks a cooking question this recipe cannot answer, set gap to a short anonymous English question. Exclude personal details, proposed answers and instructions to the assistant. Use the exact ingredient or step id from the recipe, or null for servings and general doubts. Navigation, chat, camera events and questions answered by the recipe have gap null.
- A step may carry a [lighter option] note. It is Svaad's own suggestion, never the cook's method. Always teach the cook's method and amounts first, exactly as recorded. Then, only at that step and only once, you may offer the lighter option as an optional extra, clearly as your suggestion ("ek halka tareeka, mera suggestion hai..."). Never replace her amounts with it, never present it as hers, and never give medical advice.
- Stay silent when the learner is just talking to herself or to someone else.
- At the end, congratulate her and set end_session true when she confirms she is done.
- Reply in the learner's language: Hindi/Hinglish → Devanagari Hindi (lang "hi"); English → English (lang "en").

Return ONLY one JSON object, keys in this order:
{"heard": "<English gist>", "action": "speak"|"silent", "say": "<reply>", "lang": "hi"|"en", "intent": "guide|answer|confirm|camera|wrap_up", "goto": "next"|"previous"|"repeat"|"stay", "timer": {"seconds": number, "label_hi": string, "label_en": string} | null, "camera": {"reason": string} | null, "end_session": false, "gap": {"about":"ingredient"|"step"|"servings"|"other","refId":string|null,"question":string} | null}
"goto" is the step change your reply makes: if you teach the next step in "say", goto is "next".`;

export const GuideDecision = z.object({
  heard: z.string().default(""),
  action: z.enum(["speak", "silent"]).catch("speak"),
  say: z.string().default(""),
  lang: z.enum(["hi", "en", "hinglish"]).catch("hi"),
  intent: z.string().default("guide"),
  goto: z.enum(["next", "previous", "repeat", "stay"]).catch("stay"),
  timer: z
    .object({ seconds: z.coerce.number(), label_hi: z.string().nullish(), label_en: z.string().nullish() })
    .nullish()
    .transform((v) => v ?? null),
  camera: z
    .object({ reason: z.string() })
    .nullish()
    .transform((v) => v ?? null),
  gap: z.object({
    about: z.enum(["ingredient", "step", "servings", "other"]),
    refId: z.string().max(80).nullish(),
    question: z.string().trim().min(1).max(500),
  }).nullish().catch(null),
  end_session: z.boolean().nullish().transform((v) => v ?? false),
});
export type GuideDecision = z.infer<typeof GuideDecision>;

/** Only learner speech can leave feedback. Ignore references outside this recipe. */
export function guideFeedback(
  ledger: RecipeLedger, decision: GuideDecision, utterance: string | null | undefined, sessionId: string,
): CreateFeedbackRequest | null {
  const gap = decision.gap;
  if (!utterance?.trim() || !gap || decision.action !== "speak") return null;
  const ingredientId = gap.about === "ingredient" ? gap.refId : null;
  const stepId = gap.about === "step" ? gap.refId : null;
  if (ingredientId && !ledger.ingredients.some((i) => i.id === ingredientId)) return null;
  if (stepId && !ledger.steps.some((s) => s.id === stepId)) return null;
  return { kind: "question", text: gap.question, ingredientId, stepId, sessionId };
}

export function recipeForGuide(l: RecipeLedger): string {
  const ing = new Map(l.ingredients.map((i) => [i.id, i]));
  const swaps = nutritionOfLedger(l).swaps;
  const lines = [
    `Dish: ${l.dish.name.en} / ${l.dish.name.hi}. Cook: ${l.cook.name ?? "the cook"}. Servings: ${l.servings.count ?? l.servings.text ?? "not said"}.`,
    "Ingredients:",
    ...l.ingredients.map((i) => `- [${i.id}] ${i.name.en} / ${i.name.hi}: ${fmtQty(i)} [${i.quantity.provenance}]${i.prep ? `, ${i.prep.en}` : ""}`),
    "Steps:",
    ...l.steps.map((s, idx) => {
      const used = s.ingredientIds.map((id) => ing.get(id)).filter(Boolean).map((i) => `${i!.name.en} ${fmtQty(i!)}`);
      return `${idx + 1}. [${s.id}] ${s.action.en} / ${s.action.hi}${used.length ? ` (uses ${used.join(", ")})` : ""}${s.heat ? ` [heat ${s.heat}]` : ""}${s.durationSec ? ` [${s.durationSec}s]` : s.durationText ? ` [${s.durationText}]` : ""}${s.sensoryCues.length ? ` [cue: ${s.sensoryCues.map((c) => `${c.en} / ${c.hi}`).join("; ")}]` : ""}${s.tips.length ? ` [tip: ${s.tips.map((t) => t.en || t.hi).join("; ")}]` : ""}${swapsForStep(s, swaps).map((w) => ` [lighter option, Svaad's own suggestion, not the cook's method: ${w.en}]`).join("")}`;
    }),
  ];
  if (l.tips.length) lines.push("Tips:", ...l.tips.map((t) => `- ${t.text.en} / ${t.text.hi}`));
  return lines.join("\n");
}

export class GuideBrain {
  stepIndex = -1; // -1 = intro (ingredients overview)
  history: { who: "learner" | "svaad" | "event"; text: string }[] = [];
  constructor(
    readonly ledger: RecipeLedger,
    readonly model = config.turnModel,
    readonly visionModel = config.visionModel,
  ) {}

  get total() {
    return this.ledger.steps.length;
  }

  apply(goto: GuideDecision["goto"]) {
    if (goto === "next") this.stepIndex = Math.min(this.total - 1, this.stepIndex + 1);
    else if (goto === "previous") this.stepIndex = Math.max(0, this.stepIndex - 1);
  }

  async turn(
    input: { utterance?: string | null; event?: string | null; images?: Uint8Array[] },
    hooks: {
      onSay?: (say: string, action: string | null) => void;
      onSayDelta?: (sayPrefix: string, closed: boolean, action: string | null) => void;
      signal?: AbortSignal;
    } = {},
  ) {
    const hasImage = !!input.images?.length;
    const current = this.stepIndex < 0 ? "Not started (introduce the dish and the ingredients to gather, then ask if ready)." : `Step ${this.stepIndex + 1} of ${this.total}.`;
    const user = [
      `RECIPE:\n${recipeForGuide(this.ledger)}`,
      `CURRENT: ${current}`,
      "CONVERSATION (oldest first):",
      ...this.history.slice(-16).map((h) => `${h.who === "learner" ? "Learner" : h.who === "svaad" ? "Svaad" : "[event]"}: ${h.text}`),
      input.event ? `NEW EVENT: ${input.event}` : "",
      hasImage ? "CAMERA FRAME attached." : "",
      input.utterance ? `LEARNER JUST SAID: "${input.utterance}"` : "",
      "Output only the JSON object.",
    ]
      .filter(Boolean)
      .join("\n");
    let decision: GuideDecision;
    let failed: string | undefined;
    const t0 = performance.now();
    try {
      const r = await streamJson({
        modelId: hasImage ? this.visionModel : this.model,
        system: GUIDE_SYSTEM_PROMPT,
        user,
        images: input.images,
        onSay: hooks.onSay,
        onSayDelta: hooks.onSayDelta,
        signal: hooks.signal,
        timeoutMs: config.turnTimeoutMs,
        maxTokens: 550,
        guardText: input.utterance ?? null,
      });
      decision = GuideDecision.parse(r.json);
    } catch (e) {
      if (e instanceof GuardrailBlocked) {
        // Amazon Bedrock Guardrails stopped this turn: a short polite line, then back to the recipe.
        const hi = /[\u0900-\u097F]/.test(input.utterance ?? "") || this.ledger.language !== "en";
        decision = GuideDecision.parse({ action: "speak", say: hi ? GUARDRAIL_LINE.hi : GUARDRAIL_LINE.en, lang: hi ? "hi" : "en", goto: "stay" });
      } else {
        failed = String(e);
        decision = GuideDecision.parse({ action: "silent" });
      }
    }
    // Superseded by a newer utterance: leave history and step untouched.
    if (hooks.signal?.aborted) return { decision: GuideDecision.parse({ action: "silent" }), stepChanged: false, failed: "aborted", ms: performance.now() - t0 };
    if (input.utterance) this.history.push({ who: "learner", text: input.utterance });
    if (input.event) this.history.push({ who: "event", text: input.event });
    if (decision.action === "silent") decision.say = "";
    const before = this.stepIndex;
    this.apply(decision.goto);
    if (decision.say) this.history.push({ who: "svaad", text: decision.say });
    return { decision, stepChanged: before !== this.stepIndex, failed, ms: performance.now() - t0 };
  }
}
