/**
 * One realtime session (one WebSocket): streams the cook's audio to STT, runs
 * a brain turn for every final transcript / camera frame / event, speaks the
 * reply through streaming TTS, and keeps the recipe ledger saved.
 *
 * Turn-taking rules:
 * - A new transcript while the previous turn is still thinking (nothing spoken
 *   yet) cancels that turn and re-runs with both utterances merged, so a pause
 *   mid-sentence does not produce a reply to half a thought.
 * - Voice activity while Svaad is speaking = barge-in: TTS stops at once.
 * - Transcripts that match what Svaad just said are dropped as echo.
 * - Every model call has a deadline; a failed turn stays silent rather than
 *   hanging or saying something wrong.
 *
 * Capture waits for speech to end and combines nearby transcripts. Replies
 * can stream from the model once the cook is quiet.
 *
 * Finishing a capture keeps the call open while Svaad asks the remaining key
 * questions aloud, one at a time (see advanceFinish).
 */
import {
  ClientMessage,
  type AgentStateValue,
  type Photo,
  type RecipeLedger,
  type ServerMessage,
  type SessionMode,
} from "@svaad/contracts";
import { ignoreGuideTranscript } from "@svaad/contracts/guide";
import { CaptureBrain, sessionStartEvent, type InterruptedReply } from "../brain/capture";
import { CaptureVoice } from "./capture-voice";
import { captureClarifications, clarificationPrompt, type Clarification } from "./clarification";
import { cameraNote, LiveTimeline, worthATurn } from "./live-timeline";
import { withBuyerQuestions } from "@svaad/contracts/feedback";
import { getFeedbackDigest, recordFeedback } from "../feedback";
import { GuideBrain, guideFeedback, type GuideAction } from "../brain/guide";
import { reconcileLedger } from "../brain/scribe";
import { applyChecks, checkQuestionId, finalKitchenSense, kitchenSense } from "../brain/kitchen-sense";
import { config } from "../config";
import { startReview } from "../review/start";
import { getApp, newId, newRecipeRecord, recipeAccess, withPhotoUrls } from "../app/context";
import { warmBedrock } from "../llm/bedrock";
import { log, metric } from "../metrics";
import type { RecipeRecord, SessionRecord } from "../store/types";
import { pickStt, ttsChain } from "../voice";
import { SayStreamer } from "../voice/segment";
import { SessionMemory } from "../memory/session";
import { askToMeasure, measuredLine } from "../memory/measure";
import type { MeasureUnit } from "@svaad/contracts";
import type { SttProvider, SttStream, TtsProvider } from "../voice/types";

type Lang = "hi" | "en" | "hinglish";

interface Inflight {
  id: string;
  abort: AbortController;
  /** Speech for this turn has started. */
  spoke: boolean;
  /** The brain has applied this turn to the ledger and history. */
  committed: boolean;
  /** She started talking again before this reply played: hold it. */
  held: boolean;
  holdTimer: ReturnType<typeof setTimeout> | null;
  /** Plays what was held back; set by the turn. */
  flush: () => void;
  /** Wakes a turn that finished while held. */
  wake: (() => void) | null;
  utterance: string | null;
  interruptedReply?: InterruptedReply | null;
  speech?: Speaking;
  done: Promise<void>;
}

interface Speaking {
  utteranceId: string;
  /** Text sent so far (a prefix of the reply while it streams). */
  text: string;
  lang: Lang;
  intent: string;
  abort: AbortController;
  startedAt: number;
  firstAudioAt: number | null;
  transcriptAt?: number;
  lastAudioAt?: number;
  audioMs: number;
  endTimer: ReturnType<typeof setTimeout> | null;
  /** No more text will be added. */
  closed: boolean;
  /** Every piece has been synthesised (tts.end sent). */
  synthDone: boolean;
  failed: boolean;
  queue: Promise<void>;
  seq: number;
  replayed: boolean;
  asks?: InterruptedReply["asks"];
  /** Estimated playback position for capture's sentence-level resume. */
  parts: { text: string; endsAt: number | null }[];
  audioEndsAt: number;
  after: (() => void)[];
  onFirstAudio?: (ms: number) => void;
}

export interface SessionDeps {
  stt?: SttProvider | null;
  tts?: TtsProvider;
  model?: string;
}

const normWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * Echo score: the share of the heard words that Svaad just said. An echo is
 * (mostly) a subset of our own words; a real reply adds new words.
 */
export function similarity(heard: string, said: string): number {
  const A = new Set(normWords(heard));
  const B = new Set(normWords(said));
  if (A.size < 2 || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / A.size;
}

const isDevanagari = (s: string) => /[ऀ-ॿ]/.test(s);
const SENTENCE_GAP = /(?<=[।॥?!.])\s+/gu;
const PLAYBACK_LEAD_MS = 150; // Speaker's browser buffer at startup and after underruns.
/** How long Svaad waits for a spoken answer to a closing question. */
const FINISH_REPLY_MS = 12_000;
/** How long the closing questions wait for a picture that was asked for. */
const FINISH_CAMERA_MS = 30_000;
/** All closing questions together; the current exchange may complete after that, up to the grace time. */
const FINISH_WINDOW_MS = 180_000;
const FINISH_GRACE_MS = 15_000;

/** The cook is done cooking and the call stays open for the last questions. */
interface CaptureFinish {
  reason: "client" | "agent";
  /** The client has been told that questions follow. */
  announced: boolean;
  expired: boolean;
  /** Questions in a row without a reply. */
  unanswered: number;
  /** The question to ask once more, and those that already were. */
  retry: string | null;
  retried: Set<string>;
  /** Ends the questions after the window, then ends the call after the grace time. */
  deadline: ReturnType<typeof setTimeout>;
  /** Runs while waiting for the cook: a reply, or a picture. */
  wait: ReturnType<typeof setTimeout> | null;
}

export class Session {
  readonly id = newId("ses");
  private mode: SessionMode = "capture";
  private recipe: RecipeRecord | null = null;
  private capture: CaptureBrain | null = null;
  /** Heard + seen evidence with times, saved next to the recipe for the understanding workflow. */
  private timeline: LiveTimeline | null = null;
  private lastCameraTurn = 0;
  /** The photo saved for each camera request, so its clip can be attached when it arrives. */
  private photoFor = new Map<string, Promise<Photo | null>>();
  /** Last time anyone spoke (cook voice, a transcript, or Svaad), for quiet-moment questions. */
  private lastVoiceAt = performance.now();
  private quietTimer: ReturnType<typeof setInterval> | null = null;
  private lastQuietAsk = -Infinity;
  /** The session's own question that the cook has not replied to yet. */
  private clarification: Clarification | null = null;
  /** Asked while cooking. Without a reply it may be asked again at the end. */
  private readonly askedLive = new Set<string>();
  /** Not to be asked again in this session. */
  private readonly closedClarifications = new Set<string>();
  private finishing: CaptureFinish | null = null;
  /** Pictures and queued turns still being worked on; the call stays open for them. */
  private cameraSaves = 0;
  private queued = 0;
  /** Quiet-moment questions since the cook last spoke; stops nagging an absent cook. */
  private quietAsksUnanswered = 0;
  private sampleGuide = false;
  private guide: GuideBrain | null = null;
  private state: AgentStateValue = "idle";
  private stt: SttStream | null = null;
  private sttProvider: SttProvider | null;
  private tts: TtsProvider;
  private ttsEnabled = true;
  private lang: Lang | "auto" = "auto";
  private inflight: Inflight | null = null;
  private speaking: Speaking | null = null;
  private captureWords: string[] = [];
  private captureRevision = 0;
  private readonly captureVoice = new CaptureVoice(
    () => this.onCaptureQuiet(),
    undefined,
    () => log("speech_missing_endpoint", { session: this.id }),
  );
  private interruptedCapture: { speech: Speaking; remainder: string; heardEcho: boolean } | null = null;
  private interruptedByWords: InterruptedReply | null = null;
  private lastSaid: { text: string; endedAt: number } | null = null;
  private speechEndAt: number | null = null;
  private captureFinalAt: number | null = null;
  private photoRequests = new Map<string, { stepId: string | null; caption: Photo["caption"] }>();
  private cameraRequests = new Map<string, string>();
  private timers = new Map<string, { label: string; stepId: string | null }>();
  private record: SessionRecord | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private turnsSinceScribe = 0;
  private scribing = false;
  private ended = false;
  private queue: Promise<void> = Promise.resolve();
  private readonly model: string | undefined;
  /** Cook memory for this session (capture mode only). */
  private memory: SessionMemory | null = null;
  /** Camera asks to measure her vessel: requestId → unit. */
  private measureRequests = new Map<string, MeasureUnit>();

  constructor(
    private readonly userId: string,
    private readonly send: (m: ServerMessage) => void,
    deps: SessionDeps = {},
  ) {
    this.sttProvider = deps.stt === undefined ? pickStt() : deps.stt;
    this.tts = deps.tts ?? ttsChain();
    this.model = deps.model;
  }

  // ------------------------------------------------------------ inbound

  async onText(raw: string) {
    let msg: ClientMessage;
    try {
      msg = ClientMessage.parse(JSON.parse(raw));
    } catch (e) {
      this.error("bad_message", e instanceof Error ? e.message.slice(0, 300) : "invalid message");
      return;
    }
    if (msg.type !== "session.start" && msg.type !== "ping" && !this.recipe) {
      this.error("bad_message", "send session.start first");
      return;
    }
    switch (msg.type) {
      case "session.start":
        return this.start(msg);
      case "audio.chunk":
        return this.onAudio(Uint8Array.from(Buffer.from(msg.data, "base64")));
      case "text.input":
        if (msg.text.length > 2000) return this.error("bad_message", "text.input is limited to 2000 characters");
        this.send({ type: "stt.final", utteranceId: newId("utt"), text: msg.text, lang: isDevanagari(msg.text) ? "hi" : null });
        if (this.capture) {
          // A typed answer makes the rest of a closing question pointless.
          if (this.finishing) this.stopSpeaking(true);
          this.acceptCaptureWords(msg.text);
          this.onCaptureQuiet();
          return;
        }
        return this.onUtterance(msg.text);
      case "camera.frame":
        return this.savingPicture(() => this.onCameraFrame(msg.jpeg, msg.reason, msg.requestId, msg.stepId));
      case "camera.clip":
        return this.savingPicture(() => this.onCameraClip(msg.requestId, msg.mime, msg.data));
      case "camera.unavailable":
        // Declined measuring her vessel: drop it quietly, it is not asked again this session.
        if (msg.requestId && this.measureRequests.delete(msg.requestId)) {
          this.cameraRequests.delete(msg.requestId);
          this.advanceFinish();
          return;
        }
        if (msg.requestId) {
          this.cameraRequests.delete(msg.requestId);
          this.photoRequests.delete(msg.requestId);
        }
        if (this.guide) return this.enqueue(() => this.runTurn({guideAction:{kind:"skip"}}));
        if (this.capture) this.capture.cameraPending = null;
        if (this.finishing) return this.advanceFinish();
        return this.enqueue(() => this.runTurn({ event: "The cook did not send a picture this time (skipped, or the camera was unavailable). Continue without it; do not ask for this picture again, and do not say a photo was taken." }));
      case "camera.state":
        if (this.capture) {
          const was = this.capture.cameraOn;
          this.capture.cameraOn = msg.on;
          // Only a change mid-session is news; the first report is just the starting state.
          if (was != null && was !== msg.on)
            this.capture.history.push({ who: "event", text: msg.on ? "The cook turned the camera on." : "The cook turned the camera off." });
        }
        return;
      case "client.interrupt":
        if (this.capture) this.interruptedCapture = null;
        this.bargeIn("client");
        return this.advanceFinish();
      case "client.activity":
        this.lastVoiceAt = performance.now();
        // She is answering, so the wait for her reply starts over.
        this.clearFinishWait();
        return this.advanceFinish();
      case "client.playback": {
        // The client reports "ended" whenever its queue drains, which can
        // happen between two streamed pieces: only trust it once the whole
        // reply has been synthesised.
        const sp = this.speaking;
        if (sp && msg.utteranceId === sp.utteranceId && (msg.state === "stopped" || (msg.state === "ended" && sp.synthDone))) this.finishSpeaking();
        return;
      }
      case "timer.done": {
        const t = this.timers.get(msg.timerId);
        this.timers.delete(msg.timerId);
        if (this.finishing || !t) return;
        if (this.guide && t.stepId) {
          const id = t.stepId;
          if (msg.cancelled) return this.guide.flow.cancel(id);
          return this.enqueue(() => this.runTurn({ guideAction: { kind: "elapsed", id } }));
        }
        return this.enqueue(() => this.runTurn({ event: `The timer "${t?.label ?? "timer"}" has finished. Tell her briefly.` }));
      }
      case "guide.control":
        if (msg.lang && this.guide) this.guide.setLang(msg.lang);
        return this.onGuideControl(msg.action, msg.stepIndex);
      case "session.end":
        if (msg.clarify && this.capture) return this.requestFinish("client");
        return this.end("client");
      case "ping":
        this.send({ type: "pong", t: msg.t });
        return;
    }
  }

  onAudio(pcm: Uint8Array) {
    this.stt?.write(pcm);
  }

  async onClose() {
    if (!this.ended) await this.end("disconnect", false);
  }

  // ------------------------------------------------------------ session lifecycle

  private async start(msg: Extract<ClientMessage, { type: "session.start" }>) {
    if (this.recipe) return this.error("bad_message", "session already started");
    const { store, media } = getApp();
    this.mode = msg.mode;
    this.lang = msg.lang;
    this.ttsEnabled = msg.tts;

    if (msg.mode === "guide") {
      if (!msg.recipeId) return this.error("bad_message", "guide mode needs recipeId");
      // The bundled books are transient. Never sign, fetch, or persist client-supplied keys.
      if (msg.sampleLedger) {
        if (msg.recipeId !== "sample:" + msg.sampleLedger.id || JSON.stringify(msg.sampleLedger).length > 100000)
          return this.error("bad_message", "invalid sample");
        this.sampleGuide = true;
        this.recipe = {...newRecipeRecord(this.userId), recipeId:msg.recipeId, ledger:msg.sampleLedger};
      } else {
        const r = await store.getRecipe(msg.recipeId);
        if (!r || !(await recipeAccess(store, r, this.userId))) return this.error("not_found", "recipe not found");
        this.recipe = { ...r, ledger: { ...r.ledger, openQuestions: r.ledger.openQuestions.filter(q => !q.fromBuyers) } };
      }
      const ledger = this.recipe.ledger;
      if (!ledger.steps.length) return this.error("bad_message", "no cooking steps");
      const profile = await store.getUser(this.userId);
      const name = profile?.addressAs && profile.addressAs !== "aap" ? profile.addressAs : profile?.displayName;
      const lang: Lang = msg.lang === "auto" ? "hinglish" : msg.lang;
      this.guide = new GuideBrain(ledger, this.model, this.model, lang, name && name !== "Svaad cook" ? name : msg.learnerName, msg.guideStep);
    } else {
      let r = msg.recipeId ? await store.getRecipe(msg.recipeId) : null;
      if (r && r.ownerId !== this.userId) return this.error("not_found", "recipe not found");
      if (!r) {
        r = newRecipeRecord(this.userId);
        const profile = await store.getUser(this.userId);
        if (profile?.addressAs) {
          r.ledger.cook = { ...r.ledger.cook, mode: "named", name: profile.displayName, addressAs: profile.addressAs };
        }
        if (msg.lang !== "auto") r.ledger.language = msg.lang;
        await store.putRecipe(r);
      } else {
        // Use cached wording or deterministic questions. Never wait for an extra model turn to greet.
        try {
          const digest = await getFeedbackDigest(store, r.ledger, { useModel: false });
          const questions = digest.themes.filter((theme) => theme.about !== "other");
          r = { ...r, ledger: withBuyerQuestions(r.ledger, questions).ledger };
        } catch {
          log("feedback_load_failed", { session: this.id });
        }
      }
      this.recipe = r;
      this.capture = new CaptureBrain(r.ledger, this.model ? { model: this.model, visionModel: this.model } : {});
      // What Svaad remembers about this cook from earlier sessions.
      this.memory = new SessionMemory(this.userId, this.id);
      this.capture.cookMemory = await this.memory.load();
      this.quietTimer = setInterval(() => this.quietCheck(), 4000);
      this.timeline = new LiveTimeline({
        recipeId: r.recipeId,
        sessionId: this.id,
        media,
        onSeen: (e) => this.onCameraSaw(e),
        log: (event, data) => log(event, { session: this.id, ...data }),
      });
    }

    this.record = {
      sessionId: this.id,
      recipeId: this.recipe.recipeId,
      userId: this.userId,
      mode: this.mode,
      startedAt: new Date().toISOString(),
      endedAt: null,
      turns: [],
      metrics: [],
      model: this.capture?.model ?? this.guide?.model ?? config.turnModel,
    };

    // Warm the model route and the TTS socket while the greeting plays.
    if (this.capture) void warmBedrock(this.record.model);
    if (this.ttsEnabled) void this.tts.warm?.();

    if (this.sttProvider && !(await this.openStt())) {
      this.error("stt_unavailable", "speech recognition is unavailable; text input still works", true);
    }

    const ledger = this.sampleGuide ? this.recipe.ledger : await withPhotoUrls(media, this.recipe.ledger);
    this.send({
      type: "session.ready",
      sessionId: this.id,
      recipeId: this.recipe.recipeId,
      mode: this.mode,
      ledger,
      providers: { stt: this.stt ? this.sttProvider!.name : "none", tts: this.ttsEnabled ? this.tts.name : "none", llm: this.record.model },
      protocol: 1,
    });
    log("session_start", { session: this.id, user: this.userId, recipe: this.recipe.recipeId, mode: this.mode });

    if (this.capture) {
      // Say what Svaad already knows about the cook, so the strip shows why it greets by name.
      const cook = this.recipe.ledger.cook;
      if (cook.mode === "named" && cook.name) {
        const as = cook.addressAs && cook.addressAs !== "aap" ? cook.addressAs : cook.name;
        this.note("memory", { en: `Known from your profile: ${cook.name}, called ${as}`, hi: `आपकी प्रोफ़ाइल से: ${cook.name}, संबोधन ${as}` });
      }
      if (cook.gender !== "unknown") this.note("memory", { en: `Known: cook is ${cook.gender}`, hi: `पता है: रसोइया ${cook.gender === "male" ? "पुरुष" : "महिला"}` });
      const brain = this.capture;
      // Only the context-free introduction is fixed. Returning cooks still
      // get a personalized greeting based on profile, memory and recipe.
      if (!msg.recipeId && cook.mode === "unknown" && !brain.cookMemory) {
        const en = msg.lang === "en";
        const text = en
          ? "Hi, I’m Svaad AI. What should I call you?"
          : "नमस्ते, मैं स्वाद एआई हूँ। आपको किस नाम से बुलाऊँ?";
        const asks = { about: "name" as const, ref: null };
        brain.recordSvaad(text, asks);
        this.recordTurn("svaad", text);
        this.speak(text, en ? "en" : "hi", "greet").asks = asks;
        return;
      }
      this.enqueue(async () => {
        const before = brain.history.length;
        await this.runTurn({ event: sessionStartEvent(msg.lang) });
        if (!brain.history.slice(before).some((item) => item.who === "svaad")) return;
        if (brain.ledger.cook.mode === "unknown") brain.markAsked("name", null);
        if (!brain.ledger.dish.name.en && !brain.ledger.dish.name.hi) brain.markAsked("dish", null);
      });
    } else {
      this.enqueue(() => this.runTurn({ guideAction:{kind:"begin"} }));
    }
  }

  /**
   * Opens the STT stream. Gnani caps one stream at 15 minutes and closes idle
   * ones, so a close during the session reconnects (up to 3 quick tries).
   */
  private sttLang: "hi" | "en" | "hinglish" | "auto" = "auto";
  private sttRetries = 0;
  private sttGeneration = 0;
  private async openStt(): Promise<boolean> {
    if (!this.sttProvider || this.ended) return false;
    const generation = ++this.sttGeneration;
    const active = () => !this.ended && generation === this.sttGeneration;
    this.sttLang = this.lang;
    try {
      const opened = performance.now();
      const stream = await this.sttProvider.open({ lang: this.sttLang }, {
        onSpeechStart: () => { if (active()) this.onSpeechStart(); },
        onSpeechEnd: () => { if (active()) this.onSpeechEnd(); },
        onPartial: (text, utteranceId) => { if (active()) this.send({ type: "stt.partial", utteranceId, text }); },
        onTranscript: (text, utteranceId, lang) => { if (active()) this.onTranscript(text, utteranceId, lang); },
        onError: (e) => log("stt_error", { session: this.id, error: e.message }),
        onClose: () => {
          if (this.stt !== stream) return;
          this.stt = null;
          if (this.ended) return;
          ++this.sttGeneration;
          if (this.capture && this.captureVoice.busy) {
            // The lost stream cannot tell us whether the cook is still talking.
            // Drop pending audio, but keep the interruption for her next words.
            const interrupted = this.interruptedCapture;
            if (interrupted) this.interruptedByWords = { text: interrupted.remainder || interrupted.speech.text, asks: interrupted.speech.asks };
            this.interruptedCapture = null;
            ++this.captureRevision;
            this.captureVoice.disconnect();
          }
          if (performance.now() - opened > 60000) this.sttRetries = 0;
          if (this.sttRetries >= 3) return this.error("stt_unavailable", "speech recognition disconnected", true);
          const delay = [300, 1500, 4000][this.sttRetries++]!;
          log("stt_reconnect", { session: this.id, attempt: this.sttRetries });
          setTimeout(() => void this.openStt().then((ok) => !ok && !this.ended && this.error("stt_unavailable", "speech recognition disconnected", true)), delay);
        },
      });
      if (!active()) {
        stream.close();
        return false;
      }
      this.stt = stream;
      return true;
    } catch (e) {
      log("stt_open_failed", { session: this.id, error: String(e) });
      return false;
    }
  }

  private async end(reason: string, notify = true) {
    if (this.ended) return;
    this.ended = true;
    if (this.finishing) clearTimeout(this.finishing.deadline);
    this.clearFinishWait();
    if (this.capture) {
      if (reason === "agent" || this.finishing?.reason === "agent") {
        this.capture.ledger = { ...this.capture.ledger, status: "complete" };
      }
      const f = this.inflight;
      if (f?.utterance && !f.committed && !f.abort.signal.aborted) this.captureWords.unshift(f.utterance);
      if (this.captureWords.length) {
        this.capture.history.push({ who: "cook", text: this.captureWords.splice(0).join(" ") });
        this.capture.cookTurns++;
      }
    }
    this.captureVoice.reset();
    if (this.quietTimer) clearInterval(this.quietTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.inflight?.abort.abort();
    this.stopSpeaking(notify);
    this.tts.close?.();
    const stt = this.stt;
    this.stt = null;
    stt?.close();
    // Save what the call has now, so the recipe is in Drafts straight away and
    // the cook is not kept waiting; the slower write-up continues in the background.
    await this.persist(true, !!(this.capture && this.recipe));
    if (notify && this.recipe) {
      const { media } = getApp();
      this.send({ type: "session.ended", recipeId: this.recipe.recipeId, ledger: this.sampleGuide ? this.currentLedger() : await withPhotoUrls(media, this.currentLedger()) });
    }
    log("session_end", { session: this.id, reason });
    void this.finishInBackground();
  }

  /** After the call: the careful final pass, the timeline, then the review. */
  private async finishInBackground() {
    const t0 = performance.now();
    if (this.capture && this.recipe) {
      const { store } = getApp();
      const before = this.capture.ledger.version;
      let res: Awaited<ReturnType<typeof reconcileLedger>> = null;
      // Final careful pass over the whole ledger (translations, duplicates, order).
      try {
        res = await reconcileLedger(this.capture.ledger, this.capture.history, { timeoutMs: 30000 });
      } catch (e) {
        log("scribe_failed", { session: this.id, error: String(e) });
      }
      try {
        const fresh = await store.getRecipe(this.recipe.recipeId);
        if (fresh) {
          // The cook may already have edited the draft; their edits win over the tidy-up.
          if (res && fresh.ledger.version === before) {
            this.capture.ledger = res.ledger;
            fresh.ledger = res.ledger;
          }
          // Kitchen sense on the finished recipe (every rule, then one cheap model pass),
          // kept as open doubts for the review page. Never changes an amount.
          const ks = await finalKitchenSense(fresh.ledger).catch((e) => (log("kitchen_sense_failed", { session: this.id, error: String(e) }), null));
          if (ks) {
            fresh.ledger = ks.ledger;
            this.capture.ledger = ks.ledger;
            log("kitchen_sense", { session: this.id, added: ks.added.map((c) => c.id) });
          }
          fresh.finishing = false;
          fresh.updatedAt = new Date().toISOString();
          await store.putRecipe(fresh);
        }
      } catch (e) {
        log("persist_failed", { session: this.id, error: String(e) });
      }
      // Cook memory: durable facts she said about herself and her kitchen.
      if (this.memory && this.capture.cookTurns > 0) await this.memory.finish(this.capture.history);
    }
    if (this.timeline) {
      // Let the last watched frame finish (bounded), then store the final timeline.
      await Promise.race([this.timeline.settled(), new Promise((r) => setTimeout(r, 15000))]);
      const saved = await this.timeline
        .save(true)
        .then(() => true)
        .catch((e) => (log("timeline_save_failed", { session: this.id, error: String(e) }), false));
      // Look over the whole session again, after the call, and fix what the live pass missed.
      if (saved && this.recipe) {
        await startReview({ recipeId: this.recipe.recipeId, sessionId: this.id, durationSec: this.timeline.at() }).catch((e) =>
          log("review_start_failed", { session: this.id, error: String(e) }),
        );
      }
    }
    log("session_finished", { session: this.id, ms: Math.round(performance.now() - t0) });
  }

  // ------------------------------------------------------------ STT events

  private onSpeechStart() {
    if (this.ended) return;
    this.lastVoiceAt = performance.now();
    if (this.capture) {
      this.clearFinishWait();
      this.captureVoice.start();
      this.interruptCapturePlayback();
      if (!this.speaking) this.setState("listening");
      return;
    }
    // Guide speech onset can be speaker bleed. Only interrupt on an accepted transcript.
    // She is talking again while a reply to her last words is being prepared:
    // hold it until we know whether she is continuing the same thought.
    const f = this.inflight;
    if (!this.speaking && f && !f.spoke && f.utterance && !f.abort.signal.aborted) {
      f.held = true;
      if (f.holdTimer) clearTimeout(f.holdTimer);
      f.holdTimer = setTimeout(() => this.releaseHold(f), config.speechHoldMs);
    }
    if (this.state !== "speaking") this.setState("listening");
  }

  private interruptCapturePlayback() {
    const speech = this.speaking;
    if (!speech || !this.ttsEnabled || this.tts.name === "none") return;
    // The client reports only whole-utterance playback. Resume at the first
    // sentence that may still have been playing or waiting for audio.
    const now = performance.now();
    const index = speech.parts.findIndex((part) => part.endsAt == null || part.endsAt > now);
    const remainder = (index < 0 ? [] : speech.parts.slice(index)).map((part) => part.text).join(" ");
    this.interruptedCapture = { speech, remainder, heardEcho: false };
    this.stopSpeaking(true);
    this.setState("listening");
    metric("BargeIn", { Count: 1 }, { Source: "voice" });
  }

  /** Lets a held reply play (her new sound was noise, or nothing followed). */
  private releaseHold(f: Inflight) {
    if (!f.held) return;
    f.held = false;
    if (f.holdTimer) clearTimeout(f.holdTimer);
    f.holdTimer = null;
    if (f.abort.signal.aborted) return;
    f.flush();
    f.wake?.();
  }

  private onSpeechEnd() {
    if (this.ended) return;
    this.speechEndAt = performance.now();
    if (this.capture) this.captureVoice.end(this.sttProvider?.endpointSilenceMs ?? 0);
  }

  private onTranscript(text: string, utteranceId: string, lang: string | null) {
    if (this.ended) return;
    const clean = text.trim();
    const held = this.inflight?.held ? this.inflight : null;
    if (!clean || (this.capture && /^(?:\[(?:noise|cough|music|silence|inaudible)\]|[\p{P}\s]+)$/iu.test(clean))) {
      if (this.capture) this.captureVoice.final();
      if (held) this.releaseHold(held);
      return;
    }
    // Echo: our own voice picked up by the mic, during or just after playback.
    const ref = this.interruptedCapture?.speech.text ?? this.speaking?.text ?? (this.lastSaid && performance.now() - this.lastSaid.endedAt < 2500 ? this.lastSaid.text : null);
    const heardWords = normWords(clean);
    const heard = heardWords.join(" ");
    // "How much water?" and "I rinsed the dal" can share almost every
    // word with an instruction. Only reject an actual sentence replay.
    const echo = this.guide ? ignoreGuideTranscript(clean, ref) : ref && heardWords.length >= 3 &&
      [ref, ...ref.split(SENTENCE_GAP)].some((part) => normWords(part).join(" ") === heard);
    if (echo) {
      log("echo_dropped", { session: this.id, text: clean });
      if (this.capture) {
        if (this.interruptedCapture) this.interruptedCapture.heardEcho = true;
        this.captureVoice.final();
      }
      if (held) this.releaseHold(held);
      return;
    }
    this.lastVoiceAt = performance.now();
    this.quietAsksUnanswered = 0;
    this.send({ type: "stt.final", utteranceId, text: clean, lang: lang === "en" ? "en" : lang ? "hi" : null });
    if (this.capture) {
      // A delayed final can land after the missing-final timeout already
      // released a replay. Treat it as speech even without another onset.
      this.interruptCapturePlayback();
      this.acceptCaptureWords(clean);
      this.captureFinalAt = performance.now();
      this.captureVoice.final(true);
      // Overlap inference with the quiet window. The existing speech gate
      // buffers deltas and a continuation aborts the uncommitted turn.
      if (this.captureVoice.busy && this.captureVoice.resolved && !this.finishing) {
        this.enqueue(async () => {});
      }
      return;
    }
    this.onUtterance(clean);
  }

  private acceptCaptureWords(text: string) {
    this.recordTurn("cook", text);
    ++this.captureRevision;
    this.clearFinishWait();
    const interrupted = this.interruptedCapture;
    this.interruptedCapture = null;
    if (interrupted) {
      this.interruptedByWords = { text: interrupted.remainder || interrupted.speech.text, asks: interrupted.speech.asks };
      const line = this.capture?.history.slice().reverse().find((item) => item.who === "svaad" && item.text === interrupted.speech.text);
      if (line) line.text += " (the cook interrupted)";
    }
    const prev = this.inflight;
    if (prev?.utterance && !prev.committed && prev.speech?.firstAudioAt == null && !prev.abort.signal.aborted) {
      prev.abort.abort();
      this.captureWords.push(prev.utterance);
      this.interruptedByWords ??= prev.interruptedReply ?? null;
    }
    this.captureWords.push(text);
  }

  private onCaptureQuiet() {
    if (this.ended || this.captureVoice.busy) return;
    if (this.captureWords.length) {
      // The queue checks for the cook's pending words before starting any
      // other work. Wake it even when no event was queued.
      this.enqueue(async () => {});
      return;
    }
    const interrupted = this.interruptedCapture;
    if (!interrupted) {
      this.inflight?.flush();
      return this.advanceFinish();
    }
    if (!interrupted.speech.closed) return;
    this.interruptedCapture = null;
    if (interrupted.remainder && !(interrupted.speech.replayed && interrupted.heardEcho)) {
      const replay = this.speak(interrupted.remainder, interrupted.speech.lang, interrupted.speech.intent, undefined, true);
      replay.asks = interrupted.speech.asks;
      replay.after.push(...interrupted.speech.after);
    } else {
      for (const fn of interrupted.speech.after) fn();
      this.advanceFinish();
    }
  }

  private onUtterance(text: string) {
    // Some providers deliver a final without a speech_start event.
    if (this.guide && this.speaking) this.bargeIn("voice");
    const prev = this.inflight;
    if (prev && !prev.spoke && prev.utterance && !prev.abort.signal.aborted) {
      prev.abort.abort();
      prev.wake?.();
      if (!prev.committed) {
        // She continued before the brain finished: merge and re-decide.
        void this.runTurn({ utterance: `${prev.utterance} ${text}` });
        return;
      }
      // The brain already took her earlier words in but the reply never played:
      // drop that reply and answer what she said next (the earlier words stay
      // in the history).
    }
    this.enqueue(() => this.runTurn({ utterance: text }));
  }

  private enqueue(fn: () => Promise<void>) {
    ++this.queued;
    const run = async () => {
      if (this.capture) {
        for (;;) {
          while (this.captureVoice.busy && !(this.captureWords.length && this.captureVoice.resolved && !this.finishing)) {
            await this.captureVoice.waitQuiet();
          }
          if (this.ended) return;
          if (!this.captureWords.length) break;
          const utterance = this.captureWords.splice(0).join(" ");
          const interruptedReply = this.interruptedByWords;
          this.interruptedByWords = null;
          await this.runTurn({ utterance, interruptedReply });
        }
      }
      await fn();
    };
    this.queue = this.queue.then(run, run).catch((e) => log("turn_error", { session: this.id, error: String(e) })).then(() => {
      --this.queued;
      this.advanceFinish();
    });
  }

  // ------------------------------------------------------------ turns

  private async runTurn(input: { guideAction?: GuideAction; utterance?: string | null; event?: string | null; images?: Uint8Array[]; frameKey?: string | null; interruptedReply?: InterruptedReply | null }) {
    if (this.ended) return;
    const turnId = newId("turn");
    const abort = new AbortController();
    let resolveDone!: () => void;
    const inflight: Inflight = {
      id: turnId,
      abort,
      spoke: false,
      committed: false,
      held: false,
      holdTimer: null,
      flush: () => {},
      wake: null,
      utterance: input.utterance ?? null,
      interruptedReply: input.interruptedReply,
      done: new Promise((r) => (resolveDone = r)),
    };
    this.inflight = inflight;
    const captureRevision = this.captureRevision;
    const tTurn = performance.now();
    const finalAt = input.utterance ? this.captureFinalAt : null;
    const t0 = input.utterance ? this.speechEndAt ?? finalAt ?? tTurn : tTurn;
    if (input.utterance) {
      this.speechEndAt = null;
      this.captureFinalAt = null;
    }
    // Her words may answer the question the session asked last.
    const clarification = input.utterance ? this.clarification : null;
    this.setState("thinking");
    let ttsFirstAudioMs: number | null = null;
    const firstAudio = (ms: number) => {
      if (ttsFirstAudioMs != null) return;
      ttsFirstAudioMs = ms;
      if (finalAt != null) metric("CaptureResponse", {
        FinalToFirstAudioMs: performance.now() - finalAt,
        FinalToTurnMs: tTurn - finalAt,
      }, { Mode: "capture" });
    };
    let sayAt: number | null = null;
    let firstTokenMs: number | null = null;

    // Speech for this turn. Pieces stream in while the model is still writing;
    // while the turn is held they wait in `pending`.
    let sp: Speaking | null = null;
    let silent = false;
    const pending: [string, string][] = [];
    let speechIntent = "acknowledge";
    let guideLang: Lang | undefined;
    const emitPiece = (piece: string, prefix: string) => {
      if (abort.signal.aborted || silent || this.finishing) return;
      if (inflight.held || (this.capture && this.captureVoice.busy)) {
        pending.push([piece, prefix]);
        return;
      }
      if (this.capture && captureRevision !== this.captureRevision) return;
      if (!sp) {
        inflight.spoke = true;
        sayAt = performance.now();
        sp = this.beginSpeech(guideLang ?? (isDevanagari(prefix) ? "hi" : "en"), speechIntent, firstAudio);
        if (finalAt != null) sp.transcriptAt = finalAt;
        inflight.speech = sp;
      }
      if (this.capture) this.pushCaptureSpeech(sp, piece, prefix);
      else this.pushSpeech(sp, piece, prefix);
    };
    inflight.flush = () => {
      for (const [piece, prefix] of pending.splice(0)) emitPiece(piece, prefix);
    };
    const streamer = new SayStreamer(emitPiece, { sentenceOnly: !!this.capture });
    const onSayDelta = (prefix: string, closed: boolean, action: string | null) => {
      if (action === "silent") silent = true;
      else {
        if (this.capture && !this.captureVoice.busy) inflight.flush();
        streamer.update(prefix, closed);
      }
    };
    /** Waits while the reply is held (she started talking again). */
    const waitIfHeld = () =>
      inflight.held && !abort.signal.aborted
        ? new Promise<void>((r) => {
            inflight.wake = r;
            abort.signal.addEventListener("abort", () => r(), { once: true });
          })
        : Promise.resolve();

    try {
      if (this.capture) {
        // Where in the session this happens, so each new value can show where it came from.
        const at = { sessionId: this.id, t: this.timeline?.at() ?? null, frameKey: input.frameKey ?? null };
        const out = await this.capture.turn({ ...input, at, clarification: input.utterance ? clarificationPrompt(clarification, !!this.finishing) : undefined }, {
          // An interrupted question needs the latest decision and ledger ops
          // before we know whether it is still worth asking.
          onSayDelta: input.interruptedReply || this.finishing ? undefined : onSayDelta,
          signal: abort.signal,
          deferReply: true,
          beforeCommit: input.utterance ? async (discardPending) => {
            if (discardPending) pending.length = 0;
            while (this.captureVoice.busy && !abort.signal.aborted) await this.captureVoice.waitQuiet();
          } : undefined,
        });
        if (out.failed === "aborted") return;
        for (const n of out.notes) this.note(n.kind, n.text);
        for (const n of this.memory?.noteUsed(out.decision.memory_used) ?? []) this.note("memory", n);
        inflight.committed = true;
        firstTokenMs = out.timings.firstTokenMs;
        if (out.failed) {
          log("brain_failed", { session: this.id, error: out.failed });
          this.error(out.failed.includes("abort") ? "llm_timeout" : "llm_error", "Svaad could not think of a reply in time", true);
        }
        const d = out.decision;
        while (this.captureVoice.busy && !abort.signal.aborted && captureRevision === this.captureRevision) await this.captureVoice.waitQuiet();
        // While finishing (also when Finish was tapped during this turn) the facts
        // are recorded, but only the session speaks, so nothing new is started.
        if (this.finishing && d.heard !== "(guardrail)") {
          Object.assign(d, { action: "silent", say: "", asks: null, camera: null, photo: null, timer: null });
          const cut = (sp as Speaking | null)?.text;
          if (cut) {
            this.capture.recordSvaad(`${cut} (the cook finished the recording)`);
            this.recordTurn("svaad", cut);
          }
        }
        const superseded = abort.signal.aborted || captureRevision !== this.captureRevision;
        if (!superseded) {
          this.capture.deliverReply(d);
          if (d.say) {
            this.recordTurn("svaad", d.say);
            const speech = sp as Speaking | null;
            if (d.heard === "(guardrail)" && speech && this.speaking === speech) {
              this.stopSpeaking(true);
              sp = null;
            }
            if (this.interruptedCapture && this.interruptedCapture.speech === speech) {
              // The caption and audio may have stopped at the first streamed
              // sentence. Include the rest of the final reply when resuming.
              if (speech && d.say !== speech.text) {
                this.interruptedCapture.remainder = d.say.startsWith(speech.text)
                  ? `${this.interruptedCapture.remainder} ${d.say.slice(speech.text.length)}`.trim()
                  : d.say;
                speech.intent = d.intent;
                speech.lang = d.lang === "en" ? "en" : "hi";
                this.send({ type: "agent.say", utteranceId: speech.utteranceId, text: d.say, lang: d.lang === "en" ? "en" : "hi", intent: d.intent });
              }
            } else if (!sp) {
              inflight.spoke = true;
              sayAt = performance.now();
              sp = this.speak(d.say, d.lang === "en" ? "en" : "hi", d.intent, firstAudio);
              if (finalAt != null) sp.transcriptAt = finalAt;
            } else {
              (sp as Speaking).intent = d.intent;
              inflight.flush();
              streamer.update(d.say, true);
            }
            if (sp) (sp as Speaking).asks = d.asks;
          }
        } else {
          const speech = sp as Speaking | null;
          if (this.interruptedByWords && speech && d.say.startsWith(speech.text)) {
            this.interruptedByWords.text += d.say.slice(speech.text.length);
            this.interruptedByWords.asks ??= d.asks;
          } else if (input.interruptedReply && !this.interruptedByWords) {
            this.interruptedByWords = input.interruptedReply;
          }
        }
        let ledgerUpdate: Promise<void> | undefined;
        if (out.changes.length || out.ledger.version !== this.recipe!.ledger.version) {
          this.checkKitchenSense();
          ledgerUpdate = this.publishLedger(out.changes);
        }
        if (!superseded && clarification) this.settleClarification(clarification);
        metric("Turn", { LlmMs: out.timings.totalMs, SayReadyMs: out.timings.sayMs, FirstTokenMs: out.timings.firstTokenMs, Ops: out.ops.length, OpErrors: out.opErrors.length, Silent: d.action === "silent" ? 1 : 0 }, { Mode: "capture", Model: out.model });
        if (out.opErrors.length) log("op_errors", { session: this.id, errors: out.opErrors });
        if (d.timer?.seconds && d.timer.seconds > 0 && !this.ended) this.setTimer(d.timer.seconds, d.timer.label_hi, d.timer.label_en, out.ledger.steps.at(-1)?.id ?? null);
        if (superseded || this.ended) return await ledgerUpdate;
        if (d.camera) {
          const requestId = newId("cam");
          const step = d.camera.step_ref ? out.ledger.steps.find((s) => s.id === d.camera!.step_ref) : out.ledger.steps.at(-1);
          this.cameraRequests.set(requestId, d.camera.reason);
          this.send({ type: "agent.request_camera", requestId, reason: d.camera.reason, prompt: d.say, stepId: step?.id ?? null });
          if (!this.speaking && !this.captureVoice.busy) this.setState("watching");
        }
        // One ask at a time: a look already asks the cook for a picture.
        if (d.photo && !d.camera) {
          const requestId = newId("pho");
          const step = (d.photo.step_ref && out.ledger.steps.find((s) => s.id === d.photo!.step_ref)) || out.ledger.steps.at(-1);
          const caption = d.photo.caption_en || d.photo.caption_hi ? { hi: d.photo.caption_hi ?? "", en: d.photo.caption_en ?? "" } : null;
          this.photoRequests.set(requestId, { stepId: step?.id ?? null, caption });
          // The card shows what Svaad said only when that was the photo request; otherwise it names the photo.
          const hindi = isDevanagari(d.say) || (!d.say && this.lang !== "en");
          const prompt = /फ़ोटो|फोटो|photo|कैमरा|camera|वीडियो|video/i.test(d.say)
            ? d.say
            : caption
              ? hindi
                ? `एक फ़ोटो: ${caption.hi || caption.en}`
                : `A photo: ${caption.en || caption.hi}`
              : "";
          this.send({ type: "agent.capture_photo", requestId, prompt, stepId: step?.id ?? null, caption });
        }
        // She measured in her own katori/chammach/glass and Svaad does not know its size yet: ask once to see it.
        const vessel = this.finishing ? null : this.memory?.wantMeasure(out.ledger, this.capture.cameraOn) ?? null;
        if (vessel && !d.camera && !d.photo && !d.end_session && !this.cameraRequests.size && !this.photoRequests.size) this.askToMeasure(vessel);
        this.turnsSinceScribe++;
        if (this.turnsSinceScribe >= 6 && !this.finishing) void this.backgroundScribe();
        if (d.end_session && d.skip_clarification) this.afterSpeech(() => void this.end(this.finishing?.reason ?? "agent"), sp);
        else if (d.end_session && !this.finishing) this.afterSpeech(() => this.requestFinish("agent"), sp);
        await ledgerUpdate;
      } else if (this.guide) {
        const out = await this.guide.turn(input, { signal: abort.signal });
        if (out.failed === "aborted") return;
        inflight.committed = true;
        if (input.utterance) this.recordTurn("cook", input.utterance);
        const d = out.decision;
        speechIntent = d.intent;
        guideLang = d.lang;
        if (d.say) streamer.update(d.say, true);
        await waitIfHeld();
        if (abort.signal.aborted) return;
        if (d.say) this.recordTurn("svaad", d.say);
        const feedback = guideFeedback(this.guide.ledger, d, input.utterance, this.id);
        if (feedback && this.recipe?.ownerId !== this.userId) {
          void recordFeedback(getApp().store, this.guide.ledger, this.userId, feedback)
            .catch(() => log("guide_feedback_failed", { session: this.id }));
        }
        if (out.stepChanged) { this.cameraRequests.clear(); this.sendGuideStep(); }
        if (d.timer?.seconds && d.timer.seconds > 0) this.setTimer(Math.round(d.timer.seconds), d.timer.label_hi ?? null, d.timer.label_en ?? null, this.guide.ledger.steps[this.guide.stepIndex]?.id ?? null);
        if (d.camera) {
          const requestId = newId("cam");
          this.cameraRequests.set(requestId, d.camera.reason);
          this.send({ type: "agent.request_camera", requestId, reason: d.camera.reason, prompt: d.camera.reason, stepId: this.guide.ledger.steps[this.guide.stepIndex]?.id ?? null });
        }
        metric("Turn", { LlmMs: out.ms }, { Mode: "guide", Model: input.images?.length ? this.guide.visionModel : this.guide.model });
        if (d.end_session) this.afterSpeech(() => this.end("agent"));
      }
    } finally {
      if (inflight.holdTimer) clearTimeout(inflight.holdTimer);
      const speech = sp as Speaking | null;
      if (speech) this.closeSpeech(speech);
      if (this.capture && this.interruptedCapture?.speech === speech) this.onCaptureQuiet();
      if (this.inflight === inflight) this.inflight = null;
      resolveDone();
      if (!inflight.spoke && !abort.signal.aborted && !this.speaking && !this.ended) this.setState(this.cameraRequests.size ? "watching" : "listening");
      if (!abort.signal.aborted && (input.utterance || inflight.spoke)) {
        const llmMs = sayAt ? sayAt - tTurn : performance.now() - tTurn;
        const totalMs = ttsFirstAudioMs != null && sayAt != null ? sayAt + ttsFirstAudioMs - t0 : sayAt != null ? sayAt - t0 : null;
        const m = { turnId, sttFinalMs: input.utterance && t0 !== tTurn ? tTurn - t0 : null, llmMs, ttsFirstAudioMs, totalMs };
        this.record?.metrics.push(m);
        this.send({ type: "turn.metrics", ...m, model: this.record?.model ?? "", firstTokenMs });
        metric("TurnLatency", { TotalMs: totalMs, SttFinalMs: m.sttFinalMs, FirstSpeechMs: llmMs, TtsFirstAudioMs: ttsFirstAudioMs }, { Mode: this.mode });
      }
    }
  }

  // ------------------------------------------------------------ speech out

  /** Speaks a complete text (greeting, or any reply that is not streamed). */
  private speak(text: string, lang: Lang, intent: string, onFirstAudio?: (ms: number) => void, replayed = false): Speaking {
    const sp = this.beginSpeech(lang, intent, onFirstAudio);
    sp.replayed = replayed;
    if (this.capture) this.pushCaptureSpeech(sp, text, text);
    else this.pushSpeech(sp, text, text);
    this.closeSpeech(sp);
    return sp;
  }

  /** Starts a new spoken reply (stopping any previous one); add text with pushSpeech. */
  private beginSpeech(lang: Lang, intent: string, onFirstAudio?: (ms: number) => void): Speaking {
    this.stopSpeaking(true);
    const sp: Speaking = {
      utteranceId: newId("say"),
      text: "",
      lang,
      intent,
      abort: new AbortController(),
      startedAt: performance.now(),
      firstAudioAt: null,
      audioMs: 0,
      endTimer: null,
      closed: false,
      synthDone: false,
      failed: false,
      queue: Promise.resolve(),
      seq: 0,
      replayed: false,
      parts: [],
      audioEndsAt: 0,
      after: [],
      onFirstAudio,
    };
    this.speaking = sp;
    this.setState("speaking");
    return sp;
  }

  /**
   * Adds one piece of the reply. `prefix` is the whole reply so far; it is sent
   * as `agent.say` (same utteranceId, growing text) for the caption, and only
   * `piece` is synthesised. Pieces are synthesised strictly in order.
   */
  private pushSpeech(sp: Speaking, piece: string, prefix: string) {
    if (sp.abort.signal.aborted || sp.closed || !piece) return;
    sp.text = prefix;
    if (!sp.replayed) this.send({ type: "agent.say", utteranceId: sp.utteranceId, text: prefix, lang: this.guide ? sp.lang : sp.lang === "en" ? "en" : "hi", intent: sp.intent });
    if (!this.ttsEnabled || this.tts.name === "none") return;
    const part: Speaking["parts"][number] = { text: piece, endsAt: null };
    if (this.capture) sp.parts.push(part);
    const t0 = performance.now();
    sp.queue = sp.queue.then(async () => {
      if (sp.abort.signal.aborted || sp.failed) return;
      try {
        await this.tts.synthesize(
          piece,
          sp.lang,
          (c) => {
            if (sp.abort.signal.aborted) return;
            if (sp.firstAudioAt == null) {
              sp.firstAudioAt = performance.now();
              sp.onFirstAudio?.(sp.firstAudioAt - t0);
            }
            const ms = (c.data.length / 2 / c.sampleRate) * 1000;
            sp.audioMs += ms;
            const now = performance.now();
            sp.lastAudioAt = now;
            const start = sp.audioEndsAt > now + 5 ? sp.audioEndsAt : now + PLAYBACK_LEAD_MS;
            sp.audioEndsAt = start + ms;
            this.send({ type: "tts.audio", utteranceId: sp.utteranceId, seq: sp.seq++, data: Buffer.from(c.data).toString("base64"), encoding: c.encoding, sampleRate: c.sampleRate });
          },
          sp.abort.signal,
        );
        part.endsAt = sp.audioEndsAt;
      } catch (e) {
        if (sp.abort.signal.aborted) return;
        sp.failed = true;
        log("tts_failed", { session: this.id, error: String(e) });
        this.error("tts_unavailable", "voice output failed; showing text", true);
      }
    });
  }

  private pushCaptureSpeech(sp: Speaking, text: string, prefix: string) {
    let start = 0;
    const offset = prefix.length - text.length;
    for (const boundary of text.matchAll(SENTENCE_GAP)) {
      this.pushSpeech(sp, text.slice(start, boundary.index), prefix.slice(0, offset + boundary.index));
      start = boundary.index + boundary[0].length;
    }
    this.pushSpeech(sp, text.slice(start), prefix);
  }

  /** No more text for this reply: finish once the audio has played. */
  private closeSpeech(sp: Speaking) {
    if (sp.closed) return;
    sp.closed = true;
    if (sp.abort.signal.aborted) return;
    if (!sp.text) return this.finishSpeaking(sp.utteranceId);
    if (!this.ttsEnabled || this.tts.name === "none") {
      // Text-only: give the UI a moment to show the caption, then listen.
      sp.endTimer = setTimeout(() => this.finishSpeaking(sp.utteranceId), Math.min(4000, 400 + sp.text.length * 40));
      return;
    }
    void sp.queue.then(() => {
      if (sp.abort.signal.aborted) return;
      sp.synthDone = true;
      if (sp.transcriptAt != null && !sp.failed && sp.lastAudioAt != null) {
        metric("CaptureReply", { FinalToFullAudioMs: sp.lastAudioAt - sp.transcriptAt }, { Mode: "capture" });
      }
      this.send({ type: "tts.end", utteranceId: sp.utteranceId });
      if (sp.failed && sp.firstAudioAt == null) return this.finishSpeaking(sp.utteranceId);
      // If the client never reports playback end, assume it after the audio length.
      const now = performance.now();
      const expectedEnd = this.capture ? sp.audioEndsAt : (sp.firstAudioAt ?? sp.startedAt) + sp.audioMs;
      sp.endTimer = setTimeout(() => this.finishSpeaking(sp.utteranceId), Math.max(300, expectedEnd - now + 400));
    });
  }

  private finishSpeaking(utteranceId?: string) {
    const sp = this.speaking;
    if (!sp || (utteranceId && sp.utteranceId !== utteranceId)) return;
    if (sp.endTimer) clearTimeout(sp.endTimer);
    this.speaking = null;
    this.lastSaid = { text: sp.text, endedAt: performance.now() };
    this.lastVoiceAt = performance.now();
    const pending = this.capture ? sp.after.splice(0) : this.afterSpeechFns.splice(0);
    if (!this.ended) this.setState(this.cameraRequests.size ? "watching" : "listening");
    for (const fn of pending) fn();
    this.advanceFinish();
  }

  private stopSpeaking(notify: boolean) {
    const sp = this.speaking;
    if (!sp) return;
    sp.abort.abort();
    if (sp.endTimer) clearTimeout(sp.endTimer);
    if (notify) this.send({ type: "tts.stop", utteranceId: sp.utteranceId });
    this.speaking = null;
    this.lastSaid = { text: sp.text, endedAt: performance.now() };
  }

  private bargeIn(source: "voice" | "client") {
    if (!this.speaking) return;
    const text = this.speaking.text;
    this.stopSpeaking(true);
    const h = this.capture?.history ?? this.guide?.history;
    const last = h?.[h.length - 1];
    if (last && last.who === "svaad" && last.text === text) last.text = `${text} (she interrupted)`;
    metric("BargeIn", { Count: 1 }, { Source: source });
    this.setState("listening");
  }

  private afterSpeechFns: (() => void)[] = [];
  private afterSpeech(fn: () => void, speech = this.speaking) {
    if (this.capture && speech && (speech === this.speaking || speech === this.interruptedCapture?.speech)) speech.after.push(fn);
    else if (!this.capture && this.speaking) this.afterSpeechFns.push(fn);
    else fn();
  }

  // ------------------------------------------------------------ the session's own questions

  /**
   * The cook is done. Svaad asks what is still open aloud, then the call ends;
   * with nothing to ask it ends right away.
   */
  private requestFinish(reason: CaptureFinish["reason"]) {
    const c = this.capture;
    if (!c || this.ended) return;
    if (reason === "client") this.dropCameraAsks();
    if (this.finishing) return this.advanceFinish();
    if (reason === "client") {
      this.interruptedCapture = null;
      this.bargeIn("client");
    }
    const finish: CaptureFinish = {
      reason,
      announced: false,
      expired: false,
      unanswered: 0,
      retry: null,
      retried: new Set(),
      wait: null,
      deadline: setTimeout(() => {
        finish.expired = true;
        // Speech recognition that never reports the end of her words must not hold the call open.
        finish.deadline = setTimeout(() => void this.end(reason), FINISH_GRACE_MS);
        this.advanceFinish();
      }, FINISH_WINDOW_MS),
    };
    this.finishing = finish;
    // Words still waiting for their turn run before this task, and may answer a question asked while cooking.
    this.enqueue(async () => {
      this.clarification = null;
      this.checkKitchenSense();
    });
  }

  /**
   * Takes the next step of finishing, if nothing is going on. Everything that
   * can hold it up calls this again once it settles, so it may run at any time.
   */
  private advanceFinish() {
    const f = this.finishing;
    if (!f || this.ended) return;
    if (this.captureVoice.busy || this.captureWords.length || this.queued || this.inflight || this.speaking || this.interruptedCapture) return;
    // Out of time: no more questions, but the one just asked still gets its reply.
    if (f.expired && !this.clarification) return void this.end(f.reason);
    if (this.cameraSaves) return;
    if (this.cameraRequests.size || this.photoRequests.size) {
      f.wait ??= setTimeout(() => {
        f.wait = null;
        this.dropCameraAsks();
        this.advanceFinish();
      }, FINISH_CAMERA_MS);
      return;
    }
    if (this.clarification) {
      f.wait ??= setTimeout(() => {
        f.wait = null;
        this.clarification = null;
        f.unanswered++;
        this.advanceFinish();
      }, FINISH_REPLY_MS);
      return;
    }
    const open = f.unanswered >= 2 ? [] : captureClarifications(this.capture!.ledger, { final: true, skip: (key) => this.closedClarifications.has(key) });
    const retry = open.find((q) => q.id === f.retry);
    const next = retry ?? open[0];
    f.retry = null;
    if (!next) return void this.end(f.reason);
    const lang = this.replyLang();
    const lead = retry
      ? retry.about === "quantity" ? { en: "Sorry, I didn't catch that.", hi: "माफ़ कीजिए, ठीक से सुनाई नहीं दिया।" }[lang] : ""
      : f.announced ? "" : { en: "Before we finish, a quick question.", hi: "पूरा करने से पहले, एक छोटा सा सवाल।" }[lang];
    if (!f.announced) {
      f.announced = true;
      this.send({ type: "session.clarifying" });
    }
    for (const key of next.keys) this.closedClarifications.add(key);
    this.askClarification(next, lead);
  }

  private clearFinishWait() {
    const f = this.finishing;
    if (!f?.wait) return;
    clearTimeout(f.wait);
    f.wait = null;
  }

  private dropCameraAsks() {
    this.cameraRequests.clear();
    this.photoRequests.clear();
    if (this.capture) this.capture.cameraPending = null;
  }

  /** Keeps a finishing call open until the picture is stored and its turn is queued. */
  private async savingPicture(save: () => Promise<void>) {
    this.cameraSaves++;
    try {
      await save();
    } finally {
      this.cameraSaves--;
      this.advanceFinish();
    }
  }

  /** Says one of the session's own questions and notes in the ledger that it was asked. */
  private askClarification(q: Clarification, lead = "") {
    const c = this.capture!;
    const lang = this.replyLang();
    const text = [lead, q.question[lang] || q.question.en || q.question.hi].filter(Boolean).join(" ");
    const ledger = structuredClone(c.ledger);
    // A kitchen-sense doubt is settled by its question id; a gap also waits in the brain until it is filled.
    const gap = !q.ledgerQuestions.some((x) => x.check);
    for (const x of q.ledgerQuestions) {
      let known = ledger.openQuestions.find((item) => item.id === x.id);
      if (!known) ledger.openQuestions.push((known = { ...x, status: "open", askedCount: 0 }));
      known.status = "asked";
      if (!gap) known.askedCount++;
    }
    ledger.version++;
    ledger.updatedAt = new Date().toISOString();
    c.ledger = ledger;
    const asks = gap ? { about: q.about, ref: q.refIds[0] ?? null } : null;
    c.recordSvaad(text, asks);
    this.recordTurn("svaad", text);
    this.clarification = q;
    this.clearFinishWait();
    void this.publishLedger([]);
    this.speak(text, lang, "ask").asks = asks;
  }

  /**
   * The cook replied and her words are in the ledger. A question they did not
   * settle ("one minute", or something else entirely) is asked once more before
   * the call ends.
   */
  private settleClarification(q: Clarification) {
    if (this.clarification !== q) return;
    this.clarification = null;
    const f = this.finishing;
    if (f) f.unanswered = 0;
    const open = captureClarifications(this.capture!.ledger, { final: true }).some((x) => x.keys.some((key) => q.keys.includes(key)));
    if (!open) for (const key of q.keys) this.closedClarifications.add(key);
    else if (f && !f.retried.has(q.id)) {
      f.retried.add(q.id);
      f.retry = q.id;
      for (const key of q.keys) this.closedClarifications.delete(key);
    }
  }

  private publishLedger(changes: string[]): Promise<void> {
    const ledger = this.capture!.ledger;
    this.recipe!.ledger = ledger;
    this.schedulePersist();
    return withPhotoUrls(getApp().media, ledger).then((ledger) => {
      if (!this.ended) this.send({ type: "ledger.update", ledger, changes });
    }).catch((e) => log("ledger_update_failed", { session: this.id, error: String(e) }));
  }

  // ------------------------------------------------------------ camera, photos, timers, guide

  private async onCameraFrame(jpegB64: string, reason: "requested" | "photo" | "cook" | "watch", requestId?: string, stepId?: string) {
    const bytes = Uint8Array.from(Buffer.from(jpegB64, "base64"));
    if (bytes.length < 100 || bytes.length > 2_000_000) return this.error("bad_message", "camera frame must be a JPEG under 2 MB");
    const measuring = requestId ? this.measureRequests.get(requestId) : undefined;
    if (measuring && requestId) return this.onMeasureFrame(bytes, measuring, requestId);
    void this.timeline?.frame(bytes, reason);
    // A watched frame is evidence for the timeline, not a photo or an answer; onCameraSaw decides if it matters.
    if (reason === "watch") return;
    const photoReq = requestId ? this.photoRequests.get(requestId) : undefined;
    const camReason = requestId ? this.cameraRequests.get(requestId) : undefined;
    if (requestId) {
      this.photoRequests.delete(requestId);
      this.cameraRequests.delete(requestId);
    }
    const ledger = this.currentLedger();
    const targetStep = stepId ?? photoReq?.stepId ?? ledger.steps.at(-1)?.id ?? null;
    let frameKey: string | null = null;
    if (this.mode === "capture") {
      const saving = this.savePhoto(bytes, targetStep, photoReq?.caption ?? null, reason === "cook" ? "cook" : "agent").then((p) => p ?? null);
      if (requestId) this.photoFor.set(requestId, saving);
      frameKey = (await saving)?.key ?? null;
    }
    if (this.guide) {
      const step = this.guide.flow.step;
      if ((stepId && stepId !== step.id) || (requestId && !camReason)) return this.error("bad_message", "photo belongs to another step", true);
      this.enqueue(async () => {
        if (step !== this.guide?.flow.step) return;
        const images: Uint8Array[] = [bytes];
        const key = step.photos[0]?.key;
        if (!this.sampleGuide && key?.startsWith(`recipes/${this.recipe!.recipeId}/photos/`) && key.endsWith(".jpg")) {
          const ref = await getApp().media.get(key).catch(() => null);
          if (ref && ref.length <= 2_000_000 && ref[0] === 255 && ref[1] === 216) images.push(ref);
        }
        await this.runTurn({images, event:"Check the learner's current step against the recipe. Stay on this step."});
      });
      return;
    }
    if (reason === "requested") {
      this.enqueue(() =>
        this.runTurn({ images: [bytes], frameKey, event: camReason ? `The cook is showing the camera because you asked: ${camReason}.` : "The cook is showing you the camera." }),
      );
    } else if (!this.speaking && !this.inflight) {
      this.setState(this.cameraRequests.size ? "watching" : "listening");
    }
  }

  /**
   * The camera noticed something by itself. An ingredient going in gets a brain
   * turn (it may record a seen amount or ask about it); anything else joins the
   * brain's context quietly so the next turn knows what the pan looks like.
   */
  private onCameraSaw(e: Parameters<NonNullable<ConstructorParameters<typeof LiveTimeline>[0]["onSeen"]>>[0]) {
    if (!this.capture || this.ended || !e.obs.useful) return;
    const note = cameraNote(e);
    const now = performance.now();
    if (worthATurn(e.obs) && !this.finishing && now - this.lastCameraTurn > 8000) {
      this.lastCameraTurn = now;
      this.enqueue(() => this.runTurn({ event: note }));
    } else {
      this.capture.history.push({ who: "event", text: note });
    }
  }

  /** The clip a requested picture was taken from: kept with that photo. */
  private async onCameraClip(requestId: string, mime: string, b64: string) {
    const saving = this.photoFor.get(requestId);
    this.photoFor.delete(requestId);
    const photo = saving ? await saving : null;
    if (!photo || !this.capture || !this.recipe) return;
    const bytes = Uint8Array.from(Buffer.from(b64, "base64"));
    if (bytes.length < 1000 || bytes.length > 3_000_000) return this.error("bad_message", "clip must be under 3 MB");
    const type = mime.startsWith("video/mp4") ? "video/mp4" : "video/webm";
    const key = `recipes/${this.recipe.recipeId}/clips/${photo.id}.${type === "video/mp4" ? "mp4" : "webm"}`;
    const { media } = getApp();
    try {
      await media.put(key, bytes, type);
    } catch (e) {
      return log("clip_save_failed", { session: this.id, error: String(e) });
    }
    const l = structuredClone(this.capture.ledger);
    const p = l.steps.flatMap((s) => s.photos).find((x) => x.id === photo.id);
    if (!p) return;
    p.clipKey = key;
    this.note("clip", { en: "Clip kept with the picture", hi: "वीडियो फ़ोटो के साथ रखा" });
    l.version += 1;
    l.updatedAt = new Date().toISOString();
    this.capture.ledger = l;
    this.recipe.ledger = l;
    this.schedulePersist();
  }

  /**
   * Food is cooking and nobody has spoken for a while: the right moment for
   * Svaad's open doubts. Asks one at a time, never over speech or an open
   * camera request, and stops after two unanswered tries. An amount is asked
   * after a shorter silence, while the cook still has it in mind.
   */
  private quietCheck() {
    const c = this.capture;
    if (this.ended || this.finishing || this.mode !== "capture" || !c || this.speaking || this.captureVoice.busy || this.captureWords.length || this.inflight || this.cameraRequests.size || this.photoRequests.size) return;
    const now = performance.now();
    if (this.quietAsksUnanswered >= 2 || c.cookTurns < 2) return;
    const longPause = now - this.lastVoiceAt >= config.quietAskMs && now - this.lastQuietAsk >= config.quietAskMs * 2;
    if (!longPause && (now - this.lastVoiceAt < config.clarifyAskMs || now - this.lastQuietAsk < config.quietAskMs)) return;
    const l = c.ledger;
    const question = captureClarifications(l, { final: false, skip: (key) => this.askedLive.has(key) || this.closedClarifications.has(key) })
      .find((q) => q.id.startsWith("quantity:") ? !this.waitingForAmount(q.refIds[0]!) : longPause);
    if (question) {
      this.lastQuietAsk = now;
      this.quietAsksUnanswered++;
      for (const key of question.keys) this.askedLive.add(key);
      return this.askClarification(question);
    }
    if (!longPause) return;
    const open =
      c.waiting.length +
      l.ingredients.filter((i) => i.quantity.provenance === "missing").length +
      l.openQuestions.filter((q) => !q.fromBuyers && (q.status === "open" || q.status === "asked") && q.check?.severity !== "note").length;
    const learner = l.openQuestions.find((q) => q.fromBuyers && q.status === "open" && !q.askedCount && q.about !== "other");
    if (!open && learner) {
      // Existing recipe gaps and any question awaiting a reply take priority.
      const lang = this.replyLang();
      const text = learner.question[lang] || learner.question.en || learner.question.hi;
      if (!text) return;
      this.lastQuietAsk = now;
      this.quietAsksUnanswered++;
      learner.status = "asked";
      learner.askedCount++;
      l.version++;
      l.updatedAt = new Date().toISOString();
      c.recordSvaad(text);
      this.recordTurn("svaad", text);
      this.speak(text, lang, "ask");
      this.schedulePersist();
      return;
    }
    if (!open) return;
    const lastVoiceAt = this.lastVoiceAt;
    this.enqueue(async () => {
      if (lastVoiceAt !== this.lastVoiceAt || this.speaking || this.cameraRequests.size || this.photoRequests.size ||
          this.quietAsksUnanswered >= 2 || now - this.lastQuietAsk < config.quietAskMs * 2) return;
      this.lastQuietAsk = now;
      this.quietAsksUnanswered++;
      this.note("quiet", { en: "Quiet moment: time for an open doubt", hi: "शांत पल: एक बाकी सवाल पूछने का समय" });
      const secs = Math.round((now - lastVoiceAt) / 1000);
      await this.runTurn({
        event: `QUIET MOMENT: nobody has spoken for ${secs} s; the food is probably cooking. This is the time for your open doubts: ask the single most important one now, short and polite. If a question is WAITING FOR ANSWER, ask it again in other words. If nothing important is open, stay silent.`,
      });
    });
  }

  /** The brain has already asked for this amount and the cook has not replied to that yet. */
  private waitingForAmount(ref: string): boolean {
    const c = this.capture!;
    const missing = c.ledger.ingredients.find((i) => i.id === ref)?.quantity.provenance === "missing";
    // Unclear words are a reply, so only a question asked after them is still waiting.
    return c.waiting.some((w) => w.ref === ref && (w.about === "quantity" || w.about === "ingredients") && (missing || w.askedTurn === c.cookTurns)) ||
      (missing && c.asked.has(`quantity:${ref}`));
  }

  private async savePhoto(bytes: Uint8Array, stepId: string | null, caption: Photo["caption"], source: "agent" | "cook"): Promise<Photo | undefined> {
    if (!this.capture || !this.recipe) return;
    const { media } = getApp();
    const photoId = newId("ph");
    const key = `recipes/${this.recipe.recipeId}/photos/${photoId}.jpg`;
    try {
      await media.put(key, bytes, "image/jpeg");
    } catch (e) {
      log("photo_save_failed", { error: String(e) });
      this.error("internal", "could not save photo", true);
      return;
    }
    const photo: Photo = { id: photoId, key, url: null, stepId, caption, source, takenAt: new Date().toISOString() };
    const l = structuredClone(this.capture.ledger);
    const step = l.steps.find((s) => s.id === stepId);
    if (step) step.photos.push(photo);
    else if (l.steps.length) l.steps[l.steps.length - 1]!.photos.push({ ...photo, stepId: l.steps[l.steps.length - 1]!.id });
    else {
      // No steps yet: keep it as the start of a "preparation" step so it is not lost.
      l.steps.push({ id: "step_1", order: 1, action: { hi: "तैयारी", en: "Preparation" }, ingredientIds: [], utensilIds: [], durationSec: null, durationText: null, durationProvenance: "missing", heat: null, sensoryCues: [], photos: [{ ...photo, stepId: "step_1" }], tips: [], startedAt: null, cueAt: null, timedSec: null });
    }
    l.version += 1;
    l.updatedAt = new Date().toISOString();
    this.capture.ledger = l;
    this.recipe.ledger = l;
    photo.url = await media.getUrl(key).catch(() => null);
    this.send({ type: "photo.saved", photo });
    const order = l.steps.find((s) => s.photos.some((x) => x.id === photo.id))?.order;
    const kept = {
      en: `Picture kept${caption?.en ? `: ${caption.en}` : ""}${order ? ` (step ${order})` : ""}`,
      hi: `फ़ोटो रखी${caption?.hi ? `: ${caption.hi}` : ""}${order ? ` (चरण ${order})` : ""}`,
    };
    this.note("clip", kept, false);
    this.timeline?.mark({ kind: "photo", text: kept.en, hi: kept.hi, key });
    this.send({ type: "ledger.update", ledger: await withPhotoUrls(media, l), changes: ["Photo saved"] });
    this.schedulePersist();
    return photo;
  }

  private setTimer(seconds: number, hi: string | null, en: string | null, stepId: string | null) {
    const timerId = newId("tmr");
    const label = { hi: hi ?? "टाइमर", en: en ?? "Timer" };
    this.timers.set(timerId, { label: label.en, stepId });
    this.send({ type: "timer.set", timerId, seconds: Math.round(seconds), label, stepId });
  }

  private sendGuideStep() {
    const g = this.guide!;
    const step = g.ledger.steps[g.stepIndex];
    if (step) this.send({ type: "guide.step", stepIndex: g.stepIndex, totalSteps: g.total, step });
  }

  private onGuideControl(action: "next" | "previous" | "repeat" | "goto" | "lang", stepIndex?: number) {
    if (!this.guide) return this.error("bad_message", "guide.control only works in guide mode");
    this.stopSpeaking(true);
    this.enqueue(() => this.runTurn({ guideAction: {kind:"control", action, index:stepIndex} }));
  }

  // ------------------------------------------------------------ cook memory: measuring her vessel

  /** The language of Svaad's last line, for a fixed line spoken outside a brain turn. */
  private replyLang(): "hi" | "en" {
    const last = [...(this.capture?.history ?? [])].reverse().find((h) => h.who === "svaad");
    if (last) {
      // An English line can quote her Hindi words or name an ingredient in Hindi.
      const own = last.text.replace(/“[^”]*”/g, "");
      return (own.match(/[ऀ-ॿ]/g)?.length ?? 0) >= (own.match(/[a-z]/gi)?.length ?? 0) ? "hi" : "en";
    }
    return this.lang === "en" ? "en" : "hi";
  }

  /** Asks once, after the current reply, to see her vessel next to a ₹10 coin. */
  private askToMeasure(unit: MeasureUnit) {
    this.afterSpeech(() =>
      this.enqueue(async () => {
        if (!this.capture || this.memory?.wantMeasure(this.capture.ledger, this.capture.cameraOn) !== unit ||
            this.cameraRequests.size || this.photoRequests.size) return;
        this.memory.measureAsked = true;
        const requestId = newId("cam");
        this.measureRequests.set(requestId, unit);
        this.cameraRequests.set(requestId, `measure ${unit}`);
        const lang = this.replyLang();
        const text = askToMeasure(unit, lang);
        this.capture.recordSvaad(text);
        this.recordTurn("svaad", text);
        this.speak(text, lang, "camera");
        this.send({ type: "agent.request_camera", requestId, reason: `measure ${unit}`, prompt: text, stepId: null });
      }),
    );
  }

  /** The frame of her vessel: measure it, remember it, and say what it holds. */
  private async onMeasureFrame(bytes: Uint8Array, unit: MeasureUnit, requestId: string) {
    this.measureRequests.delete(requestId);
    this.cameraRequests.delete(requestId);
    if (!this.memory || !this.capture) return;
    const res = await this.memory.measure(bytes, unit, { t: this.timeline?.at() ?? null });
    this.enqueue(async () => {
      if (this.ended || !this.capture) return;
      const lang = this.replyLang();
      const text = res.ok ? measuredLine(unit, res.estimate.ml, lang) : lang === "en" ? res.message.en : res.message.hi;
      if (res.ok && res.fact) {
        this.capture.cookMemory = this.memory!.prompt();
        this.note("memory", { en: `Remembered: ${res.fact.text.en.charAt(0).toLowerCase()}${res.fact.text.en.slice(1)}`, hi: `याद रखा: ${res.fact.text.hi}` });
      }
      // A failed reading is not asked again: say so briefly and carry on.
      this.capture.history.push({ who: "event", text: res.ok ? `Measured her ${unit} on camera: about ${res.estimate.ml.lo}-${res.estimate.ml.hi} ml.` : `Could not measure her ${unit} (${res.reason}); do not ask again.` });
      if (this.finishing) return;
      this.capture.recordSvaad(text);
      this.recordTurn("svaad", text);
      this.speak(text, lang, "acknowledge");
    });
  }

  // ------------------------------------------------------------ persistence

  private currentLedger(): RecipeLedger {
    return this.capture?.ledger ?? this.guide?.ledger ?? this.recipe!.ledger;
  }

  private recordTurn(who: "cook" | "svaad" | "event", text: string) {
    this.record?.turns.push({ at: new Date().toISOString(), who, text });
    if (who === "cook") this.timeline?.heard(text, /[\u0900-\u097F]/.test(text) ? "hi" : "en");
    if (who === "svaad") this.timeline?.mark({ kind: "svaad", text });
  }

  private schedulePersist() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persist(false);
    }, 1000);
  }

  private async persist(final: boolean, finishing?: boolean) {
    if (!this.recipe || this.sampleGuide) return;
    const { store } = getApp();
    try {
      if (this.capture) {
        const fresh = (await store.getRecipe(this.recipe.recipeId)) ?? this.recipe;
        const sessions = fresh.sessions ?? [];
        if (this.record && !sessions.some((s) => s.sessionId === this.id)) sessions.push({ sessionId: this.id, startedAt: this.record.startedAt });
        await store.putRecipe({ ...fresh, ledger: this.capture.ledger, sessions, updatedAt: new Date().toISOString(), ...(finishing != null ? { finishing } : {}) });
      }
      if (this.record) {
        if (final) this.record.endedAt = new Date().toISOString();
        await store.putSession(this.record);
      }
      if (this.timeline && !final) await this.timeline.save();
    } catch (e) {
      log("persist_failed", { session: this.id, error: String(e) });
    }
  }

  private async backgroundScribe() {
    if (this.scribing || !this.capture) return;
    this.scribing = true;
    this.turnsSinceScribe = 0;
    const before = this.capture.ledger.version;
    try {
      const res = await reconcileLedger(this.capture.ledger, this.capture.history, { timeoutMs: 30000 });
      // Only apply if no live turn changed the ledger meanwhile.
      if (res && this.capture.ledger.version === before && res.changes.length) {
        this.capture.ledger = res.ledger;
        this.recipe!.ledger = res.ledger;
        const { media } = getApp();
        this.send({ type: "ledger.update", ledger: await withPhotoUrls(media, res.ledger), changes: res.changes });
        this.note("tidy", { en: `Tidied the notebook: ${res.changes.slice(0, 2).join("; ")}`, hi: `नोटबुक सँवारी: ${res.changes.slice(0, 2).join("; ")}` });
        this.schedulePersist();
      }
    } catch (e) {
      log("scribe_failed", { session: this.id, error: String(e) });
    } finally {
      this.scribing = false;
    }
  }

  // ------------------------------------------------------------ kitchen sense

  /**
   * Runs the kitchen-sense rules on the live recipe. A new doubt becomes an
   * open question, which the quiet-moment flow asks (never over speech, and
   * never twice: its id is stable and stays in the ledger once answered or
   * skipped). A doubt whose problem the cook has since fixed is closed.
   * Rules about what is absent add doubts only while finishing, but a doubt an
   * earlier session left open stays open until its problem is really gone.
   */
  private checkKitchenSense() {
    const c = this.capture!;
    const now = new Set(kitchenSense(c.ledger).map((check) => check.id));
    const checks = kitchenSense(c.ledger, { final: true })
      .filter((check) => this.finishing || now.has(check.id) || c.ledger.openQuestions.some((q) => q.id === checkQuestionId(check)));
    const res = applyChecks(c.ledger, checks, { severities: ["ask"] });
    if (!res.added.length && !res.resolved.length) return;
    res.ledger.version = c.ledger.version + 1;
    res.ledger.updatedAt = new Date().toISOString();
    c.ledger = res.ledger;
    const when = this.finishing ? { en: "will ask before finishing", hi: "पूरा करने से पहले पूछना है" } : { en: "will ask at a quiet moment", hi: "शांत पल में पूछना है" };
    for (const a of res.added) {
      this.note("check", { en: `Kitchen sense: ${a.text.en} (${when.en})`, hi: `रसोई की समझ: ${a.text.hi} (${when.hi})` });
      log("kitchen_sense_check", { session: this.id, check: a.id });
    }
  }

  // ------------------------------------------------------------ helpers

  /** A chip for the live "thinking" strip. */
  private note(kind: Extract<ServerMessage, { type: "agent.note" }>["kind"], text: { en: string; hi: string }, keep = true) {
    if (this.ended) return;
    this.send({ type: "agent.note", id: newId("note"), kind, text });
    if (keep) this.timeline?.mark({ kind: "note", note: kind, text: text.en, hi: text.hi });
  }

  private setState(state: AgentStateValue) {
    if (this.state === state) return;
    this.state = state;
    this.send({ type: "agent.state", state });
  }

  private error(code: string, message: string, retryable = false) {
    this.send({ type: "error", code, message, retryable });
  }
}
