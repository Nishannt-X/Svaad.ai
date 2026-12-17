/**
 * Capture brain: an LLM-driven dialogue manager for recording a recipe.
 *
 * Every turn (a final transcript, a camera frame or a system event) produces a
 * structured Decision: what she meant, ledger operations, and the next action
 * (speak / stay silent / ask for the camera / take a photo / set a timer).
 * The whole recent conversation and the current ledger go into every call, so
 * the model never needs to re-ask something it already knows.
 */
import type { RecipeLedger } from "@svaad/contracts";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import { applyOps } from "./ledger-ops";
import { buildTurnPrompt, CAPTURE_SYSTEM_PROMPT } from "./prompt";
import { Decision, parseOps, type LedgerOp } from "./schema";

export interface HistoryItem {
  who: "cook" | "svaad" | "event";
  text: string;
}

export interface TurnInput {
  utterance?: string | null;
  event?: string | null;
  images?: Uint8Array[];
}

export interface TurnOutcome {
  decision: Decision;
  ops: LedgerOp[];
  opErrors: string[];
  ledger: RecipeLedger;
  changes: string[];
  timings: { firstTokenMs: number | null; sayMs: number | null; totalMs: number };
  model: string;
  failed?: string;
}

export interface BrainOptions {
  model?: string;
  visionModel?: string;
  timeoutMs?: number;
  now?: () => number;
}

export function greeting(lang: "hi" | "en" | "hinglish" | "auto", ledger: RecipeLedger): { text: string; lang: "hi" | "en" } {
  const known = ledger.cook.mode !== "unknown";
  const dish = ledger.dish.name.hi || ledger.dish.name.en;
  if (lang === "en") {
    if (dish) return { text: `Welcome back! Shall we continue with the ${ledger.dish.name.en || dish}?`, lang: "en" };
    return {
      text: known ? "Hello! What are you cooking today?" : "Hello, I'm Svaad. What are you cooking today, and what should I call you?",
      lang: "en",
    };
  }
  if (dish) return { text: `नमस्ते जी! ${dish} वहीं से आगे बढ़ाएँ?`, lang: "hi" };
  return {
    text: known ? "नमस्ते जी! आज क्या बना रही हैं?" : "नमस्ते जी, मैं स्वाद हूँ। आज क्या बनाने वाली हैं, और आपको किस नाम से बुलाऊँ?",
    lang: "hi",
  };
}

export class CaptureBrain {
  ledger: RecipeLedger;
  history: HistoryItem[] = [];
  asked = new Map<string, { about: string; ref: string | null; count: number }>();
  cameraPending: string | null = null;
  readonly model: string;
  readonly visionModel: string;
  private readonly timeoutMs: number;
  private readonly startedAt: number;
  private readonly now: () => number;
  private turnsSinceNameAsked = -1;

  constructor(ledger: RecipeLedger, opts: BrainOptions = {}) {
    this.ledger = ledger;
    this.model = opts.model ?? config.turnModel;
    this.visionModel = opts.visionModel ?? config.visionModel;
    this.timeoutMs = opts.timeoutMs ?? config.turnTimeoutMs;
    this.now = opts.now ?? Date.now;
    this.startedAt = this.now();
  }

  /** Record what Svaad said (greeting or a reply) so later turns see it. */
  recordSvaad(text: string, asks?: { about: string; ref: string | null } | null) {
    if (text) this.history.push({ who: "svaad", text });
    if (asks) this.markAsked(asks.about, asks.ref);
  }

  markAsked(about: string, ref: string | null) {
    const key = `${about}:${ref ?? ""}`;
    const prev = this.asked.get(key);
    this.asked.set(key, { about, ref, count: (prev?.count ?? 0) + 1 });
    if (about === "name") this.turnsSinceNameAsked = 0;
    // Mirror into the ledger's open questions.
    for (const q of this.ledger.openQuestions) {
      const match = (ref && q.refId === ref) || (!ref && about === q.about);
      if (match && (q.status === "open" || q.status === "asked")) {
        q.status = "asked";
        q.askedCount += 1;
      }
    }
  }

  /** Removes Svaad's last line when a reply was superseded before she heard it. */
  forgetUnsaid(say: string) {
    const last = this.history[this.history.length - 1];
    if (last?.who === "svaad" && last.text === say) this.history.pop();
  }

  async turn(
    input: TurnInput,
    hooks: {
      onSay?: (say: string, action: string | null) => void;
      onSayDelta?: (sayPrefix: string, closed: boolean, action: string | null) => void;
      signal?: AbortSignal;
    } = {},
  ): Promise<TurnOutcome> {
    const hasImage = !!input.images?.length;
    const model = hasImage ? this.visionModel : this.model;
    const user = buildTurnPrompt({
      ledger: this.ledger,
      history: this.history,
      asked: [...this.asked.values()],
      utterance: input.utterance ?? null,
      event: input.event ?? (hasImage ? `CAMERA FRAME attached${this.cameraPending ? ` (you asked to see: ${this.cameraPending})` : ""}.` : null),
      cameraPending: hasImage ? null : this.cameraPending,
      elapsedSec: (this.now() - this.startedAt) / 1000,
    });

    let decision: Decision;
    let timings = { firstTokenMs: null as number | null, sayMs: null as number | null, totalMs: 0 };
    let failed: string | undefined;
    try {
      const res = await streamJson({
        modelId: model,
        system: CAPTURE_SYSTEM_PROMPT,
        user,
        images: input.images,
        timeoutMs: this.timeoutMs,
        onSay: hooks.onSay,
        onSayDelta: hooks.onSayDelta,
        signal: hooks.signal,
      });
      timings = { firstTokenMs: res.firstTokenMs, sayMs: res.sayMs, totalMs: res.totalMs };
      decision = Decision.parse(res.json);
    } catch (e) {
      failed = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      if (hooks.signal?.aborted) {
        // Superseded by a newer utterance: leave all state untouched.
        return { decision: Decision.parse({ action: "silent" }), ops: [], opErrors: [], ledger: this.ledger, changes: [], timings, model, failed: "aborted" };
      }
      // Fail quiet: never hang the turn and never say something wrong.
      decision = Decision.parse({ heard: "", action: "silent", say: "", ops: [] });
    }

    if (decision.action === "silent") decision.say = "";
    const { ops, errors } = parseOps(decision.ops);

    if (input.utterance) this.history.push({ who: "cook", text: input.utterance });
    if (input.event) this.history.push({ who: "event", text: input.event });
    if (hasImage) this.history.push({ who: "event", text: "Cook showed the camera." });

    // Policy guard: once her name was asked and she answered something else,
    // treat her as anonymous so it is never asked again.
    if (this.ledger.cook.mode === "unknown" && this.turnsSinceNameAsked >= 0 && input.utterance) {
      this.turnsSinceNameAsked += 1;
      if (this.turnsSinceNameAsked >= 2 && !ops.some((o) => o.op === "cook")) {
        ops.push({ op: "cook", mode: "anonymous", name: null, address_as: "aap" });
      }
    }

    const applied = applyOps(this.ledger, ops);
    this.ledger = applied.ledger;

    if (decision.camera) this.cameraPending = decision.camera.reason;
    else if (hasImage) this.cameraPending = null;

    if (decision.say) this.recordSvaad(decision.say, decision.asks);
    else if (decision.asks) this.markAsked(decision.asks.about, decision.asks.ref);
    if (decision.end_session) this.ledger = { ...this.ledger, status: "complete" };

    return { decision, ops, opErrors: errors, ledger: this.ledger, changes: applied.changes, timings, model, failed };
  }
}
