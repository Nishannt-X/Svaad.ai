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
 */
import {
  ClientMessage,
  type AgentStateValue,
  type Photo,
  type RecipeLedger,
  type ServerMessage,
  type SessionMode,
} from "@svaad/contracts";
import { CaptureBrain, greeting } from "../brain/capture";
import { GuideBrain } from "../brain/guide";
import { reconcileLedger } from "../brain/scribe";
import { config } from "../config";
import { getApp, newId, newRecipeRecord, recipeAccess, withPhotoUrls } from "../app/context";
import { log, metric } from "../metrics";
import type { RecipeRecord, SessionRecord } from "../store/types";
import { pickStt, ttsChain } from "../voice";
import type { SttProvider, SttStream, TtsProvider } from "../voice/types";

type Lang = "hi" | "en" | "hinglish";

interface Inflight {
  id: string;
  abort: AbortController;
  spoke: boolean;
  utterance: string | null;
  done: Promise<void>;
}

interface Speaking {
  utteranceId: string;
  text: string;
  abort: AbortController;
  startedAt: number;
  audioMs: number;
  endTimer: ReturnType<typeof setTimeout> | null;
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

export class Session {
  readonly id = newId("ses");
  private mode: SessionMode = "capture";
  private recipe: RecipeRecord | null = null;
  private capture: CaptureBrain | null = null;
  private guide: GuideBrain | null = null;
  private state: AgentStateValue = "idle";
  private stt: SttStream | null = null;
  private sttProvider: SttProvider | null;
  private tts: TtsProvider;
  private ttsEnabled = true;
  private lang: Lang | "auto" = "auto";
  private inflight: Inflight | null = null;
  private speaking: Speaking | null = null;
  private lastSaid: { text: string; endedAt: number } | null = null;
  private speechEndAt: number | null = null;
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
        this.send({ type: "stt.final", utteranceId: newId("utt"), text: msg.text, lang: isDevanagari(msg.text) ? "hi" : null });
        return this.onUtterance(msg.text);
      case "camera.frame":
        return this.onCameraFrame(msg.jpeg, msg.reason, msg.requestId, msg.stepId);
      case "camera.unavailable":
        if (msg.requestId) this.cameraRequests.delete(msg.requestId);
        if (this.capture) this.capture.cameraPending = null;
        return this.enqueue(() => this.runTurn({ event: "The camera is not available right now. Continue without it; do not ask for the camera again for this." }));
      case "client.interrupt":
        return this.bargeIn("client");
      case "client.playback":
        if (this.speaking && msg.utteranceId === this.speaking.utteranceId && (msg.state === "ended" || msg.state === "stopped")) this.finishSpeaking();
        return;
      case "timer.done": {
        const t = this.timers.get(msg.timerId);
        this.timers.delete(msg.timerId);
        return this.enqueue(() => this.runTurn({ event: `The timer "${t?.label ?? "timer"}" has finished. Tell her briefly.` }));
      }
      case "guide.control":
        return this.onGuideControl(msg.action, msg.stepIndex);
      case "session.end":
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
      const r = await store.getRecipe(msg.recipeId);
      if (!r || !(await recipeAccess(store, r, this.userId))) return this.error("not_found", "recipe not found");
      this.recipe = r;
      this.guide = new GuideBrain(r.ledger, this.model, this.model);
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
      }
      this.recipe = r;
      this.capture = new CaptureBrain(r.ledger, this.model ? { model: this.model, visionModel: this.model } : {});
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

    if (this.sttProvider) {
      try {
        this.stt = await this.sttProvider.open({ lang: msg.lang }, {
          onSpeechStart: () => this.onSpeechStart(),
          onSpeechEnd: () => this.onSpeechEnd(),
          onPartial: (text, utteranceId) => this.send({ type: "stt.partial", utteranceId, text }),
          onTranscript: (text, utteranceId, lang) => this.onTranscript(text, utteranceId, lang),
          onError: (e) => log("stt_error", { session: this.id, error: e.message }),
          onClose: () => {
            this.stt = null;
            if (!this.ended) this.error("stt_unavailable", "speech recognition disconnected", true);
          },
        });
      } catch (e) {
        log("stt_open_failed", { session: this.id, error: String(e) });
        this.error("stt_unavailable", "speech recognition is unavailable; text input still works", true);
      }
    }

    const ledger = await withPhotoUrls(media, this.recipe.ledger);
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
      const g = greeting(msg.lang, this.capture.ledger);
      this.capture.recordSvaad(g.text);
      if (this.capture.ledger.cook.mode === "unknown") this.capture.markAsked("name", null);
      if (!this.capture.ledger.dish.name.en && !this.capture.ledger.dish.name.hi) this.capture.markAsked("dish", null);
      this.speak(g.text, g.lang, "greet");
    } else {
      this.enqueue(() => this.runTurn({ event: "The learner has opened the cook-along. Greet her, name the dish and the cook, and list what to gather. Ask if she is ready." }));
    }
  }

  private async end(reason: string, notify = true) {
    if (this.ended) return;
    this.ended = true;
    this.inflight?.abort.abort();
    this.stopSpeaking(false);
    this.stt?.close();
    this.stt = null;
    if (this.capture && this.recipe) {
      // Final careful pass over the whole ledger (translations, duplicates, order).
      try {
        const res = await reconcileLedger(this.capture.ledger, this.capture.history, { timeoutMs: notify ? 25000 : 15000 });
        if (res) this.capture.ledger = res.ledger;
      } catch (e) {
        log("scribe_failed", { session: this.id, error: String(e) });
      }
      if (this.capture.ledger.steps.length || this.capture.ledger.ingredients.length) {
        this.capture.ledger = { ...this.capture.ledger, status: "complete" };
      }
    }
    await this.persist(true);
    if (notify && this.recipe) {
      const { media } = getApp();
      this.send({ type: "session.ended", recipeId: this.recipe.recipeId, ledger: await withPhotoUrls(media, this.currentLedger()) });
    }
    log("session_end", { session: this.id, reason });
  }

  // ------------------------------------------------------------ STT events

  private onSpeechStart() {
    if (this.speaking && performance.now() - this.speaking.startedAt > 350) this.bargeIn("voice");
    if (this.state !== "speaking") this.setState("listening");
  }

  private onSpeechEnd() {
    this.speechEndAt = performance.now();
  }

  private onTranscript(text: string, utteranceId: string, lang: string | null) {
    const clean = text.trim();
    if (!clean) return;
    // Echo: our own voice picked up by the mic, during or just after playback.
    const ref = this.speaking?.text ?? (this.lastSaid && performance.now() - this.lastSaid.endedAt < 2500 ? this.lastSaid.text : null);
    if (ref && similarity(clean, ref) >= 0.6) {
      log("echo_dropped", { session: this.id, text: clean });
      return;
    }
    this.send({ type: "stt.final", utteranceId, text: clean, lang: lang === "en" ? "en" : lang ? "hi" : null });
    this.onUtterance(clean);
  }

  private onUtterance(text: string) {
    const prev = this.inflight;
    if (prev && !prev.spoke && prev.utterance) {
      // She continued before we answered: merge and re-decide.
      prev.abort.abort();
      void this.runTurn({ utterance: `${prev.utterance} ${text}` });
      return;
    }
    this.enqueue(() => this.runTurn({ utterance: text }));
  }

  private enqueue(fn: () => Promise<void>) {
    this.queue = this.queue.then(fn, fn).catch((e) => log("turn_error", { session: this.id, error: String(e) }));
  }

  // ------------------------------------------------------------ turns

  private async runTurn(input: { utterance?: string | null; event?: string | null; images?: Uint8Array[] }) {
    if (this.ended) return;
    const turnId = newId("turn");
    const abort = new AbortController();
    let resolveDone!: () => void;
    const inflight: Inflight = { id: turnId, abort, spoke: false, utterance: input.utterance ?? null, done: new Promise((r) => (resolveDone = r)) };
    this.inflight = inflight;
    const t0 = this.speechEndAt && input.utterance ? this.speechEndAt : performance.now();
    const tTurn = performance.now();
    this.speechEndAt = null;
    if (input.utterance) this.recordTurn("cook", input.utterance);
    this.setState("thinking");
    let ttsFirstAudioMs: number | null = null;
    let sayAt: number | null = null;

    const onSay = (say: string, action: string | null) => {
      if (abort.signal.aborted || action === "silent" || !say) return;
      inflight.spoke = true;
      sayAt = performance.now();
      this.speak(say, isDevanagari(say) ? "hi" : "en", "acknowledge", (ms) => (ttsFirstAudioMs = ms));
    };

    try {
      if (this.capture) {
        const out = await this.capture.turn(input, { onSay, signal: abort.signal });
        if (out.failed === "aborted" || abort.signal.aborted) return;
        if (out.failed) {
          log("brain_failed", { session: this.id, error: out.failed });
          this.error(out.failed.includes("abort") ? "llm_timeout" : "llm_error", "Svaad could not think of a reply in time", true);
        }
        const d = out.decision;
        if (d.say && !inflight.spoke) {
          inflight.spoke = true;
          sayAt = performance.now();
          this.speak(d.say, d.lang === "en" ? "en" : "hi", d.intent, (ms) => (ttsFirstAudioMs = ms));
        }
        if (d.say) this.recordTurn("svaad", d.say);
        if (out.changes.length || out.ledger.version !== this.recipe!.ledger.version) {
          this.recipe!.ledger = out.ledger;
          const { media } = getApp();
          this.send({ type: "ledger.update", ledger: await withPhotoUrls(media, out.ledger), changes: out.changes });
          this.schedulePersist();
        }
        if (d.camera) {
          const requestId = newId("cam");
          const step = d.camera.step_ref ? out.ledger.steps.find((s) => s.id === d.camera!.step_ref) : out.ledger.steps.at(-1);
          this.cameraRequests.set(requestId, d.camera.reason);
          this.send({ type: "agent.request_camera", requestId, reason: d.camera.reason, prompt: d.say, stepId: step?.id ?? null });
          if (!this.speaking) this.setState("watching");
        }
        if (d.photo) {
          const requestId = newId("pho");
          const step = (d.photo.step_ref && out.ledger.steps.find((s) => s.id === d.photo!.step_ref)) || out.ledger.steps.at(-1);
          const caption = d.photo.caption_en || d.photo.caption_hi ? { hi: d.photo.caption_hi ?? "", en: d.photo.caption_en ?? "" } : null;
          this.photoRequests.set(requestId, { stepId: step?.id ?? null, caption });
          this.send({ type: "agent.capture_photo", requestId, stepId: step?.id ?? null, caption });
        }
        if (d.timer?.seconds && d.timer.seconds > 0) this.setTimer(d.timer.seconds, d.timer.label_hi, d.timer.label_en, out.ledger.steps.at(-1)?.id ?? null);
        metric("Turn", { LlmMs: out.timings.totalMs, SayReadyMs: out.timings.sayMs, FirstTokenMs: out.timings.firstTokenMs, Ops: out.ops.length, OpErrors: out.opErrors.length, Silent: d.action === "silent" ? 1 : 0 }, { Mode: "capture", Model: out.model });
        if (out.opErrors.length) log("op_errors", { session: this.id, errors: out.opErrors });
        this.turnsSinceScribe++;
        if (this.turnsSinceScribe >= 6) void this.backgroundScribe();
        if (d.end_session) this.afterSpeech(() => this.end("agent"));
      } else if (this.guide) {
        const out = await this.guide.turn(input, onSay);
        if (abort.signal.aborted) return;
        const d = out.decision;
        if (d.say && !inflight.spoke) {
          inflight.spoke = true;
          sayAt = performance.now();
          this.speak(d.say, d.lang === "en" ? "en" : "hi", d.intent, (ms) => (ttsFirstAudioMs = ms));
        }
        if (d.say) this.recordTurn("svaad", d.say);
        if (out.stepChanged && this.guide.stepIndex >= 0) this.sendGuideStep();
        if (d.timer?.seconds && d.timer.seconds > 0) this.setTimer(Math.round(d.timer.seconds), d.timer.label_hi ?? null, d.timer.label_en ?? null, this.guide.ledger.steps[this.guide.stepIndex]?.id ?? null);
        if (d.camera) {
          const requestId = newId("cam");
          this.cameraRequests.set(requestId, d.camera.reason);
          this.send({ type: "agent.request_camera", requestId, reason: d.camera.reason, prompt: d.say, stepId: this.guide.ledger.steps[this.guide.stepIndex]?.id ?? null });
        }
        metric("Turn", { LlmMs: out.ms }, { Mode: "guide", Model: this.guide.model });
        if (d.end_session) this.afterSpeech(() => this.end("agent"));
      }
    } finally {
      if (this.inflight === inflight) this.inflight = null;
      resolveDone();
      if (!inflight.spoke && !abort.signal.aborted && !this.speaking) this.setState(this.cameraRequests.size ? "watching" : "listening");
      if (!abort.signal.aborted && (input.utterance || inflight.spoke)) {
        const llmMs = sayAt ? sayAt - tTurn : performance.now() - tTurn;
        const totalMs = ttsFirstAudioMs != null && sayAt != null ? sayAt + ttsFirstAudioMs - t0 : sayAt != null ? sayAt - t0 : null;
        const m = { turnId, sttFinalMs: input.utterance && t0 !== tTurn ? tTurn - t0 : null, llmMs, ttsFirstAudioMs, totalMs };
        this.record?.metrics.push(m);
        this.send({ type: "turn.metrics", ...m, model: this.record?.model ?? "" });
        metric("TurnLatency", { TotalMs: totalMs, SttFinalMs: m.sttFinalMs, TtsFirstAudioMs: ttsFirstAudioMs }, { Mode: this.mode });
      }
    }
  }

  // ------------------------------------------------------------ speech out

  private speak(text: string, lang: Lang, intent: string, onFirstAudio?: (ms: number) => void) {
    this.stopSpeaking(false);
    const utteranceId = newId("say");
    this.send({ type: "agent.say", utteranceId, text, lang: lang === "en" ? "en" : "hi", intent });
    const abort = new AbortController();
    const sp: Speaking = { utteranceId, text, abort, startedAt: performance.now(), audioMs: 0, endTimer: null };
    this.speaking = sp;
    this.setState("speaking");
    if (!this.ttsEnabled || this.tts.name === "none") {
      // Text-only: give the UI a moment to show the caption, then listen.
      sp.endTimer = setTimeout(() => this.finishSpeaking(utteranceId), Math.min(4000, 400 + text.length * 40));
      return;
    }
    const t0 = performance.now();
    let seq = 0;
    let first = true;
    this.tts
      .synthesize(
        text,
        lang,
        (c) => {
          if (abort.signal.aborted) return;
          if (first) {
            first = false;
            onFirstAudio?.(performance.now() - t0);
          }
          sp.audioMs += (c.data.length / 2 / c.sampleRate) * 1000;
          this.send({ type: "tts.audio", utteranceId, seq: seq++, data: Buffer.from(c.data).toString("base64"), encoding: c.encoding, sampleRate: c.sampleRate });
        },
        abort.signal,
      )
      .then(() => {
        if (abort.signal.aborted) return;
        this.send({ type: "tts.end", utteranceId });
        // If the client never reports playback end, assume it after the audio length.
        const remaining = Math.max(300, sp.audioMs - (performance.now() - sp.startedAt) + 400);
        sp.endTimer = setTimeout(() => this.finishSpeaking(utteranceId), remaining);
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        log("tts_failed", { session: this.id, error: String(e) });
        this.error("tts_unavailable", "voice output failed; showing text", true);
        this.send({ type: "tts.end", utteranceId });
        this.finishSpeaking(utteranceId);
      });
  }

  private finishSpeaking(utteranceId?: string) {
    const sp = this.speaking;
    if (!sp || (utteranceId && sp.utteranceId !== utteranceId)) return;
    if (sp.endTimer) clearTimeout(sp.endTimer);
    this.speaking = null;
    this.lastSaid = { text: sp.text, endedAt: performance.now() };
    const pending = this.afterSpeechFns.splice(0);
    if (!this.ended) this.setState(this.cameraRequests.size ? "watching" : "listening");
    for (const fn of pending) fn();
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
  private afterSpeech(fn: () => void) {
    if (this.speaking) this.afterSpeechFns.push(fn);
    else fn();
  }

  // ------------------------------------------------------------ camera, photos, timers, guide

  private async onCameraFrame(jpegB64: string, reason: "requested" | "photo" | "cook", requestId?: string, stepId?: string) {
    const bytes = Uint8Array.from(Buffer.from(jpegB64, "base64"));
    if (bytes.length < 100 || bytes.length > 2_000_000) return this.error("bad_message", "camera frame must be a JPEG under 2 MB");
    const photoReq = requestId ? this.photoRequests.get(requestId) : undefined;
    const camReason = requestId ? this.cameraRequests.get(requestId) : undefined;
    if (requestId) {
      this.photoRequests.delete(requestId);
      this.cameraRequests.delete(requestId);
    }
    const ledger = this.currentLedger();
    const targetStep = stepId ?? photoReq?.stepId ?? ledger.steps.at(-1)?.id ?? null;
    if (this.mode === "capture") await this.savePhoto(bytes, targetStep, photoReq?.caption ?? null, reason === "cook" ? "cook" : "agent");
    if (reason === "requested" || (reason === "cook" && this.mode === "guide")) {
      this.enqueue(() => this.runTurn({ images: [bytes], event: camReason ? `She is showing the camera because you asked: ${camReason}.` : "She is showing you the camera." }));
    } else if (!this.speaking && !this.inflight) {
      this.setState(this.cameraRequests.size ? "watching" : "listening");
    }
  }

  private async savePhoto(bytes: Uint8Array, stepId: string | null, caption: Photo["caption"], source: "agent" | "cook") {
    if (!this.capture || !this.recipe) return;
    const { media } = getApp();
    const photoId = newId("ph");
    const key = `recipes/${this.recipe.recipeId}/photos/${photoId}.jpg`;
    try {
      await media.put(key, bytes, "image/jpeg");
    } catch (e) {
      log("photo_save_failed", { error: String(e) });
      return this.error("internal", "could not save photo", true);
    }
    const photo: Photo = { id: photoId, key, url: null, stepId, caption, source, takenAt: new Date().toISOString() };
    const l = structuredClone(this.capture.ledger);
    const step = l.steps.find((s) => s.id === stepId);
    if (step) step.photos.push(photo);
    else if (l.steps.length) l.steps[l.steps.length - 1]!.photos.push({ ...photo, stepId: l.steps[l.steps.length - 1]!.id });
    else {
      // No steps yet: keep it as the start of a "preparation" step so it is not lost.
      l.steps.push({ id: "step_1", order: 1, action: { hi: "तैयारी", en: "Preparation" }, ingredientIds: [], utensilIds: [], durationSec: null, durationText: null, durationProvenance: "missing", heat: null, sensoryCues: [], photos: [{ ...photo, stepId: "step_1" }], tips: [] });
    }
    l.version += 1;
    l.updatedAt = new Date().toISOString();
    this.capture.ledger = l;
    this.recipe.ledger = l;
    photo.url = await media.getUrl(key).catch(() => null);
    this.send({ type: "photo.saved", photo });
    this.send({ type: "ledger.update", ledger: await withPhotoUrls(media, l), changes: ["Photo saved"] });
    this.schedulePersist();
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

  private onGuideControl(action: "next" | "previous" | "repeat" | "goto", stepIndex?: number) {
    if (!this.guide) return this.error("bad_message", "guide.control only works in guide mode");
    this.stopSpeaking(true);
    if (action === "goto" && stepIndex != null) this.guide.stepIndex = Math.max(0, Math.min(this.guide.total - 1, stepIndex));
    else if (action === "next" || action === "previous") this.guide.apply(action);
    else if (this.guide.stepIndex < 0) this.guide.stepIndex = 0;
    this.sendGuideStep();
    this.enqueue(() =>
      this.runTurn({ event: `The learner tapped "${action}". Now teach step ${this.guide!.stepIndex + 1} (goto "stay").` }),
    );
  }

  // ------------------------------------------------------------ persistence

  private currentLedger(): RecipeLedger {
    return this.capture?.ledger ?? this.guide?.ledger ?? this.recipe!.ledger;
  }

  private recordTurn(who: "cook" | "svaad" | "event", text: string) {
    this.record?.turns.push({ at: new Date().toISOString(), who, text });
  }

  private schedulePersist() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persist(false);
    }, 1000);
  }

  private async persist(final: boolean) {
    if (!this.recipe) return;
    const { store } = getApp();
    try {
      if (this.capture) {
        const fresh = (await store.getRecipe(this.recipe.recipeId)) ?? this.recipe;
        await store.putRecipe({ ...fresh, ledger: this.capture.ledger, updatedAt: new Date().toISOString() });
      }
      if (this.record) {
        if (final) this.record.endedAt = new Date().toISOString();
        await store.putSession(this.record);
      }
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
        this.schedulePersist();
      }
    } catch (e) {
      log("scribe_failed", { session: this.id, error: String(e) });
    } finally {
      this.scribing = false;
    }
  }

  // ------------------------------------------------------------ helpers

  private setState(state: AgentStateValue) {
    if (this.state === state) return;
    this.state = state;
    this.send({ type: "agent.state", state });
  }

  private error(code: string, message: string, retryable = false) {
    this.send({ type: "error", code, message, retryable });
  }
}
