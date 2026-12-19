/**
 * Capture brain: an LLM-driven dialogue manager for recording a recipe.
 *
 * Every turn (a final transcript, a camera frame or a system event) produces a
 * structured Decision: what she meant, ledger operations, and the next action
 * (speak / stay silent / ask for the camera / take a photo / set a timer).
 * The whole recent conversation and the current ledger go into every call, so
 * the model never needs to re-ask something it already knows.
 */
import { stampEvidence, turnNotes, type Note } from "./notes";
import type { RecipeLedger } from "@svaad/contracts";
import { unclearAmount } from "@svaad/contracts/kitchen-sense";
import { config } from "../config";
import { GUARDRAIL_LINE, GuardrailBlocked, streamJson } from "../llm/bedrock";
import { applyOps } from "./ledger-ops";
import { buildTurnPrompt, CAPTURE_SYSTEM_PROMPT } from "./prompt";
import { Decision, parseOps, type AskTopic, type LedgerOp } from "./schema";

export interface HistoryItem {
  who: "cook" | "svaad" | "event";
  text: string;
}

export interface InterruptedReply {
  text: string;
  asks?: Decision["asks"];
}

interface WaitingQuestion {
  question: string;
  about: string;
  ref: string | null;
  askedTurn: number;
  reminded: boolean;
  seen: { steps: number; ingredients: number };
}

export interface TurnInput {
  utterance?: string | null;
  event?: string | null;
  /** A question the session asked by itself, which these words may answer. */
  clarification?: string;
  images?: Uint8Array[];
  /** Part of Svaad's response that the cook spoke over before these words. */
  interruptedReply?: InterruptedReply | null;
  /** Where in the session this turn happens, so new values can say where they came from. */
  at?: { sessionId: string; t: number | null; frameKey?: string | null };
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
  /** What changed, for the live "thinking" strip. */
  notes: Note[];
}

export interface BrainOptions {
  model?: string;
  visionModel?: string;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * The event that opens a capture session. The model writes the greeting itself
 * from the ledger (new cook, returning cook, known dish), so nothing about the
 * cook (gender, dish, name) is assumed in fixed text.
 */
export function sessionStartEvent(lang: "hi" | "en" | "hinglish" | "auto"): string {
  const l = lang === "en" ? "English" : lang === "auto" ? "Hindi unless the cook speaks English" : "Hindi (Devanagari)";
  return `The session has just started; the cook is waiting to hear you. Greet now as described under "Starting a session". Session language: ${l}.`;
}

export class CaptureBrain {
  ledger: RecipeLedger;
  history: HistoryItem[] = [];
  asked = new Map<string, { about: string; ref: string | null; count: number }>();
  cameraPending: string | null = null;
  /** Whether the cook's camera is on; null until the phone says. */
  cameraOn: boolean | null = null;
  /** Questions asked and not answered yet; the cook may answer after finishing a thought. */
  waiting: WaitingQuestion[] = [];
  cookTurns = 0;
  /** Cook memory as a prompt section ("" when nothing is known); set by the session. */
  cookMemory = "";
  private readonly photoKeys = new Set<string>();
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
    if (asks) {
      this.markAsked(asks.about, asks.ref);
      if (text) this.wait(text, asks.about, asks.ref);
    }
  }

  /**
   * Which item a question is about. The model often leaves the ref empty, so read
   * it from the question itself ("कितना दूध?" → the milk), or the latest step for
   * heat, time and signs.
   */
  private refFor(about: string, question: string, ref: string | null): string | null {
    if (ref && (this.ledger.ingredients.some((i) => i.id === ref) || this.ledger.steps.some((s) => s.id === ref))) return ref;
    const text = question.toLowerCase();
    if (about === "quantity" || about === "ingredients") {
      const named = this.ledger.ingredients.filter((i) => [i.name.hi, i.name.en].some((n) => n && text.includes(n.toLowerCase())));
      // The longest name wins ("नारियल का दूध" over "दूध").
      return named.sort((a, b) => (b.name.hi.length || b.name.en.length) - (a.name.hi.length || a.name.en.length))[0]?.id ?? null;
    }
    if (about === "heat" || about === "duration" || about === "cue") return this.ledger.steps.at(-1)?.id ?? null;
    return null;
  }

  /** Hold a question open; asking the same thing again counts as its one reminder. */
  private wait(question: string, about: string, given: string | null) {
    const ref = this.refFor(about, question, given);
    // Without a known item, only the exact topic of a general question can match.
    const same = this.waiting.find((w) => w.about === about && w.ref === ref && (ref != null || ["dish", "name", "servings"].includes(about)));
    if (same) {
      same.reminded = true;
      same.askedTurn = this.cookTurns;
    } else
      this.waiting = [
        ...this.waiting,
        this.waitingQuestion(question, about, ref),
      ].slice(-3);
  }

  private waitingQuestion(question: string, about: string, ref: string | null): WaitingQuestion {
    return { question, about, ref, askedTurn: this.cookTurns, reminded: false, seen: { steps: this.ledger.steps.length, ingredients: this.ledger.ingredients.length } };
  }

  /**
   * The reminder Svaad owes, if any: the oldest unanswered question, asked at
   * least three cook turns ago, not reminded yet. The model often forgets it in
   * favour of the newest ingredient, so the code keeps the promise.
   */
  private reminderFor(lang: string): { text: string; about: string; ref: string | null } | null {
    const w = this.waiting.find((x) => !x.reminded && this.cookTurns - x.askedTurn >= 3);
    if (!w) return null;
    // Reuse the question as first asked, so its grammar stays right ("कितना दूध", "कितनी चीनी").
    const ing = w.ref ? this.ledger.ingredients.find((i) => i.id === w.ref) : undefined;
    // "I noted “X” for the cheese. How much is that?" makes no sense cut down to its question.
    const asked = ing && unclearAmount(ing) ? undefined : w.question.split(/(?<=[।.!])\s+/).filter((x) => x.includes("?")).at(-1)?.trim();
    const hindi = lang !== "en";
    const text = asked
      ? (hindi ? `और, ${asked}` : `And, ${asked.charAt(0).toLowerCase()}${asked.slice(1)}`)
      : ing
        ? hindi
          ? `और ${ing.name.hi || ing.name.en} की मात्रा?`
          : `And how much ${ing.name.en || ing.name.hi}?`
        : null;
    return text ? { text, about: w.about, ref: w.ref } : null;
  }

  private questionAnswered(w: WaitingQuestion) {
    const l = this.ledger;
    const q = w.ref ? l.openQuestions.find((x) => !x.fromBuyers && !x.check && x.refId === w.ref &&
      (x.about === w.about || (x.about === "ingredient" && ["quantity", "ingredients"].includes(w.about)))) : undefined;
    const ing = w.ref ? l.ingredients.find((i) => i.id === w.ref) : undefined;
    // Words that do not tell how much fill the gap but do not answer the question.
    if (ing && (w.about === "quantity" || w.about === "ingredients") && q?.status !== "dismissed" && unclearAmount(ing)) return false;
    if (q && (q.status === "answered" || q.status === "dismissed")) return true;
    if (ing && (w.about === "quantity" || w.about === "ingredients") && ing.quantity.provenance !== "missing") return true;
    const step = w.ref ? l.steps.find((s) => s.id === w.ref) : undefined;
    if (step && w.about === "heat" && step.heat) return true;
    if (step && w.about === "duration" && (step.durationSec || step.durationText)) return true;
    if (step && w.about === "cue" && step.sensoryCues.length) return true;
    if (w.about === "servings" && l.servings.provenance !== "missing") return true;
    if (w.about === "dish" && (l.dish.name.en || l.dish.name.hi)) return true;
    if (w.about === "name" && l.cook.mode !== "unknown") return true;
    // "What goes in first?" is answered once the recipe moves on.
    if (!w.ref && w.about === "step" && l.steps.length > w.seen.steps) return true;
    if (!w.ref && w.about === "ingredients" && l.ingredients.length > w.seen.ingredients) return true;
    // A question about nothing we can track is dropped after a while rather than nagged about.
    return !w.ref && this.cookTurns - w.askedTurn > 6;
  }

  private settleWaiting() {
    this.waiting = this.waiting.filter((question) => !this.questionAnswered(question));
  }

  markAsked(about: string, ref: string | null) {
    const key = `${about}:${ref ?? ""}`;
    const prev = this.asked.get(key);
    this.asked.set(key, { about, ref, count: (prev?.count ?? 0) + 1 });
    if (about === "name") this.turnsSinceNameAsked = 0;
    // Mirror into the ledger's open questions.
    for (const q of this.ledger.openQuestions) {
      if (q.fromBuyers) continue;
      const match = (ref && q.refId === ref) || (!ref && about === q.about);
      if (match && (q.status === "open" || q.status === "asked")) {
        q.status = "asked";
        q.askedCount += 1;
      }
    }
  }

  /** Apply reply effects only when the session has selected this reply to play. */
  deliverReply(decision: Decision) {
    if (decision.photo) {
      const caption = `${decision.photo.caption_en ?? ""} ${decision.photo.caption_hi ?? ""}`;
      const finished = /finish|final|ready|serv|plated|तैयार|परोस/i.test(caption);
      const step = finished ? "finished-dish" : (decision.photo.step_ref ?? this.ledger.steps.at(-1)?.id ?? "");
      if (decision.camera || this.photoKeys.has(step)) decision.photo = null;
      else this.photoKeys.add(step);
    }
    if (decision.camera) {
      const finished = /finish|final|ready|serv|plated|तैयार|परोस/i.test(decision.camera.reason);
      this.photoKeys.add(finished ? "finished-dish" : (decision.camera.step_ref ?? this.ledger.steps.at(-1)?.id ?? ""));
      this.cameraPending = decision.camera.reason;
    }
    if (decision.say) this.recordSvaad(decision.say, decision.asks);
    else if (decision.asks) this.markAsked(decision.asks.about, decision.asks.ref);
  }

  async turn(
    input: TurnInput,
    hooks: {
      onSay?: (say: string, action: string | null) => void;
      onSayDelta?: (sayPrefix: string, closed: boolean, action: string | null) => void;
      signal?: AbortSignal;
      deferReply?: boolean;
      /** Speculative inference must not mutate the recipe before quiet. */
      beforeCommit?: (discardPending: boolean) => Promise<void>;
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
      cameraOn: this.cameraOn ?? undefined,
      waiting: this.waiting.map((w) => ({ ...w, turnsAgo: this.cookTurns - w.askedTurn })),
      cookMemory: this.cookMemory || undefined,
      interruptedReply: input.interruptedReply?.text,
      clarification: input.clarification,
    });

    let decision: Decision;
    let timings = { firstTokenMs: null as number | null, sayMs: null as number | null, totalMs: 0 };
    let failed: string | undefined;
    try {
      const call = () =>
        streamJson({
          modelId: model,
          system: CAPTURE_SYSTEM_PROMPT,
          user,
          images: input.images,
          timeoutMs: this.timeoutMs,
          onSay: hooks.onSay,
          onSayDelta: hooks.onSayDelta,
          signal: hooks.signal,
          guardText: input.utterance ?? null,
        });
      // An event with nobody speaking (the session opening) has no later utterance to recover
      // on, and the first call of a session can be slow while the model route warms: try twice.
      const res = input.utterance == null ? await call().catch((e) => {
        if (hooks.signal?.aborted) throw e;
        return call();
      }) : await call();
      hooks.signal?.throwIfAborted();
      timings = { firstTokenMs: res.firstTokenMs, sayMs: res.sayMs, totalMs: res.totalMs };
      decision = Decision.parse(res.json);
    } catch (e) {
      failed = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      if (hooks.signal?.aborted) {
        // Superseded by a newer utterance: leave all state untouched.
        return { decision: Decision.parse({ action: "silent" }), ops: [], opErrors: [], ledger: this.ledger, changes: [], timings, model, failed: "aborted", notes: [] };
      }
      if (e instanceof GuardrailBlocked) {
        // Amazon Bedrock Guardrails stopped this turn: a short polite line, and the session carries on.
        failed = undefined;
        const hi = /[\u0900-\u097F]/.test(input.utterance ?? "") || this.ledger.language !== "en";
        decision = Decision.parse({ heard: "(guardrail)", action: "speak", say: hi ? GUARDRAIL_LINE.hi : GUARDRAIL_LINE.en, lang: hi ? "hi" : "en", intent: "answer", ops: [] });
      } else {
        // Fail quiet: never hang the turn and never say something wrong.
        decision = Decision.parse({ heard: "", action: "silent", say: "", ops: [] });
      }
    }

    if (hooks.beforeCommit) await hooks.beforeCommit(!!failed || decision.heard === "(guardrail)" || decision.action === "silent");
    if (hooks.signal?.aborted) {
      return { decision: Decision.parse({ action: "silent" }), ops: [], opErrors: [], ledger: this.ledger, changes: [], timings, model, failed: "aborted", notes: [] };
    }
    if (decision.action === "silent") decision.say = "";
    const { ops: parsed, errors } = parseOps(decision.ops);
    const ops = parsed.filter((op) => {
      if (op.op !== "resolve_question") return true;
      const q = this.ledger.openQuestions.find((item) => item.id === op.id);
      if (q?.check && !input.utterance?.trim()) return false;
      return !q?.fromBuyers || (q.status === "asked" && !!input.utterance?.trim());
    });

    if (input.utterance) {
      this.history.push({ who: "cook", text: input.utterance });
      this.cookTurns += 1;
    }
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

    const before = this.ledger;
    const waitingBefore = this.waiting.map((w) => ({ ...w }));
    const interruptedReply = input.interruptedReply;
    const interrupted = interruptedReply
      ? this.waiting.find((w) => {
          const question = w.question.split(/(?<=[।॥.?!])\s+/u).find((part) => part.endsWith("?"));
          return question && interruptedReply.text.includes(question);
        }) ?? (interruptedReply.asks
          ? this.waitingQuestion(interruptedReply.text, interruptedReply.asks.about,
              this.refFor(interruptedReply.asks.about, interruptedReply.text, interruptedReply.asks.ref))
          : undefined)
      : undefined;
    // Backstop for the prompt's gender rule: the cook's own first-person verb form
    // ("सिखाऊंगा", "बना रही हूँ") reveals it even when the model misses it. Only while
    // unknown, and never from the dish, the voice or the name.
    const spoken = input.utterance ? genderFromOwnWords(input.utterance) : null;
    if (spoken && this.ledger.cook.gender === "unknown" && !ops.some((o) => o.op === "cook" && o.gender)) {
      ops.push({ op: "cook", mode: null, name: null, address_as: null, gender: spoken } as LedgerOp);
    }
    const applied = applyOps(this.ledger, ops);
    this.ledger = applied.ledger;
    for (const op of ops) {
      if (op.op !== "resolve_question" || !input.utterance) continue;
      const q = this.ledger.openQuestions.find((item) => item.id === op.id);
      if (!q?.fromBuyers) continue;
      const at = new Date(this.now()).toISOString();
      q.fromBuyers.settledAt = at;
      if (op.status === "answered") {
        q.fromBuyers.evidence = {
          via: "cook", words: input.utterance, at, frameKey: null,
          sessionId: input.at?.sessionId ?? null, t: input.at?.t ?? null,
        };
      }
    }
    if (input.at) {
      const words = input.utterance ?? "";
      this.ledger = stampEvidence(before, this.ledger, {
        sessionId: input.at.sessionId,
        t: input.at.t,
        words,
        frameKey: input.at.frameKey ?? null,
        via: "live",
        at: new Date(this.now()).toISOString(),
      });
    }
    this.settleWaiting();
    if (interrupted && this.questionAnswered(interrupted) && decision.say) {
      const sameTopic = decision.asks?.about === interrupted.about &&
        this.refFor(decision.asks.about, decision.say, decision.asks.ref) === interrupted.ref;
      const pieces = decision.say.split(/(?<=[।॥.?!])\s+/u);
      const keep = pieces.filter((part) => !part.endsWith("?") || (!sameTopic && !interrupted.question.includes(part)));
      if (keep.length !== pieces.length) {
        decision.say = keep.join(" ");
        decision.asks = null;
        if (!decision.say) decision.action = "silent";
      }
    }
    let reminded: { about: string; ref: string | null } | null = null;

    if (hasImage) this.cameraPending = null;

    // Keep the promise of one reminder: when the cook has moved on and this reply
    // asks nothing new, add the old question at its end. Never during a story.
    if (input.utterance && !input.clarification && !decision.end_session && !input.interruptedReply && decision.action === "speak" && decision.say && !decision.asks && !ops.some((o) => o.op === "story")) {
      const r = this.reminderFor(decision.lang);
      if (r) {
        decision.say = `${decision.say.trim()} ${r.text}`;
        decision.asks = { about: r.about as AskTopic, ref: r.ref };
        reminded = { about: r.about, ref: r.ref };
      }
    }
    if (!hooks.deferReply) {
      this.deliverReply(decision);
      if (decision.end_session) this.ledger = { ...this.ledger, status: "complete" };
    }

    const notes = turnNotes(before, this.ledger, waitingBefore, this.waiting, { reminded, cookTurns: this.cookTurns });
    return { decision, ops, opErrors: errors, ledger: this.ledger, changes: applied.changes, timings, model, failed, notes };
  }
}

/**
 * Gender from the speaker's own first-person Hindi verb forms only:
 * "मैं ... सिखाऊंगा / बनाता हूँ / कर रहा हूँ / गया था" → male, the "-ी" forms → female.
 * Both spellings of the nasal (ं / ँ) count, since speech recognition writes either.
 * Third-person sentences ("वो बनाती है") and anything ambiguous give null.
 */
export function genderFromOwnWords(text: string): "male" | "female" | null {
  const t = text.normalize("NFC");
  // Future first person: -ऊंगा/-ऊँगा/-ूंगा/-ूँगा (male), -ऊंगी/... (female). Only "मैं" uses these endings.
  const future = /[ऊू][ंँ]ग([ाी])(?=[\s।॥,.!?]|$)/.exec(t);
  // Present/progressive/past with "हूँ" (first person): "बनाता हूँ", "कर रही हूं", "बना चुका हूँ".
  const withHoon = /([ाी])\s+ह[ूु][ंँ]?(?=[\s।॥,.!?]|$)/.exec(t);
  const hits = new Set<string>();
  for (const m of [future, withHoon]) if (m) hits.add(m[1] === "ा" ? "male" : "female");
  return hits.size === 1 ? ([...hits][0] as "male" | "female") : null;
}
