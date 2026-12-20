/**
 * Realtime session protocol (WebSocket).
 *
 * Endpoint: `GET /v1/realtime?token=<Cognito ID token>` upgraded to a WebSocket.
 * In local dev the token may be `dev:<userId>`.
 *
 * Frames:
 * - Text frames carry JSON messages validated by `ClientMessage` / `ServerMessage`.
 * - Binary client frames are microphone audio: raw PCM, signed 16-bit little
 *   endian, mono, 16 kHz (`pcm_s16le`). Send 20-100 ms per frame. Audio sent
 *   before `session.ready` is dropped.
 * - The server never sends binary frames; TTS audio arrives as `tts.audio` JSON
 *   messages with base64 payloads so each chunk is tied to an utterance.
 *
 * Turn-taking: the server does endpointing (voice activity + STT finals). The
 * client just streams audio continuously. When the cook starts speaking while
 * the agent is talking, the server sends `agent.state {state:"listening"}` and
 * `tts.stop`; the client should stop playback immediately. The client may also
 * send `client.interrupt` (e.g. a tap) to force this.
 *
 * Echo: the client should use getUserMedia echoCancellation. In addition it
 * reports playback with `client.playback` so the server can ignore audio that
 * matches its own speech.
 */
import { z } from "zod";
import { Bilingual, Lang, Photo, RecipeLedger, Step } from "./ledger";

export const PROTOCOL_VERSION = 1;

export const SessionMode = z.enum(["capture", "guide"]);
export type SessionMode = z.infer<typeof SessionMode>;

export const AgentStateValue = z.enum([
  "idle", // connected, session not started
  "listening", // waiting for / hearing the cook
  "thinking", // turn closed, deciding what to say
  "speaking", // TTS playing
  "watching", // waiting for a camera frame it asked for
]);
export type AgentStateValue = z.infer<typeof AgentStateValue>;

// ---------------------------------------------------------------- client -> server

export const SessionStart = z.object({
  type: z.literal("session.start"),
  /** Preferred language; "auto" lets the agent follow the cook. */
  lang: z.union([Lang, z.literal("auto")]).default("auto"),
  mode: SessionMode.default("capture"),
  /** Capture: continue an existing draft. Guide: the recipe to cook along with (required). */
  recipeId: z.string().optional(),
  sampleLedger: RecipeLedger.optional(),
  learnerName: z.string().trim().max(48).optional(),
  guideStep: z.number().int().nonnegative().optional(),
  /** Audio format of binary frames. Only pcm_s16le 16 kHz mono is supported in v1. */
  audio: z
    .object({
      encoding: z.literal("pcm_s16le").default("pcm_s16le"),
      sampleRate: z.literal(16000).default(16000),
    })
    .default({ encoding: "pcm_s16le", sampleRate: 16000 }),
  /** Set false to get text only (no tts.audio). Default true. */
  tts: z.boolean().default(true),
  protocol: z.number().int().default(PROTOCOL_VERSION),
});

/** Base64 alternative to binary audio frames (same PCM format). */
export const AudioChunk = z.object({
  type: z.literal("audio.chunk"),
  data: z.string(),
});

/**
 * Typed input instead of speech. The product UI is voice-only; this exists for
 * tests, the AI walkthrough and accessibility. Treated exactly like a final
 * transcript.
 */
export const TextInput = z.object({
  type: z.literal("text.input"),
  text: z.string().min(1),
});

/** The few-second clip a picture was taken from (after its camera.frame). */
export const CameraClip = z.object({
  type: z.literal("camera.clip"),
  requestId: z.string(),
  /** "video/mp4" (iPhone) or "video/webm". */
  mime: z.string(),
  /** Base64, no data: prefix. Keep under ~2.5 MB. */
  data: z.string(),
});
export type CameraClip = z.infer<typeof CameraClip>;

export const CameraFrame = z.object({
  type: z.literal("camera.frame"),
  /** Echo of agent.request_camera.requestId or agent.capture_photo.requestId. */
  requestId: z.string().optional(),
  /** JPEG, base64 (no data: prefix). Keep under ~400 KB; 1024px long edge is plenty. */
  jpeg: z.string(),
  /** requested = answer to request_camera; photo = answer to capture_photo; cook = the cook tapped capture;
   *  watch = sent by the phone because the scene changed (the camera watching by itself). */
  reason: z.enum(["requested", "photo", "cook", "watch"]).default("requested"),
  stepId: z.string().optional(),
});

export const ClientInterrupt = z.object({
  type: z.literal("client.interrupt"),
});

/** The cook is answering by typing or through the browser's own speech engine, which the server cannot hear. */
export const ClientActivity = z.object({
  type: z.literal("client.activity"),
});

export const ClientPlayback = z.object({
  type: z.literal("client.playback"),
  utteranceId: z.string(),
  state: z.enum(["started", "ended", "stopped"]),
});

/** Camera unavailable or the cook declined; the agent moves on. */
export const CameraUnavailable = z.object({
  type: z.literal("camera.unavailable"),
  requestId: z.string().optional(),
});

/** The cook turned the camera on or off during the session. */
export const CameraState = z.object({
  type: z.literal("camera.state"),
  on: z.boolean(),
});

export const TimerDone = z.object({
  type: z.literal("timer.done"),
  timerId: z.string(),
  cancelled: z.boolean().optional(),
});

export const GuideControl = z.object({
  type: z.literal("guide.control"),
  /** Buttons for the cook-along screen; voice works too. */
  action: z.enum(["next", "previous", "repeat", "goto"]),
  lang: z.enum(["hi", "en"]).optional(),
  stepIndex: z.number().int().optional(),
});

export const SessionEnd = z.object({
  type: z.literal("session.end"),
  /** Capture only. Keep the call open briefly for any essential voice questions. */
  clarify: z.boolean().optional(),
});

export const Ping = z.object({ type: z.literal("ping"), t: z.number().optional() });

export const ClientMessage = z.discriminatedUnion("type", [
  SessionStart,
  AudioChunk,
  TextInput,
  CameraFrame,
  CameraClip,
  CameraUnavailable,
  CameraState,
  ClientInterrupt,
  ClientActivity,
  ClientPlayback,
  TimerDone,
  GuideControl,
  SessionEnd,
  Ping,
]);
export type ClientMessage = z.infer<typeof ClientMessage>;
export type ClientMessageInput = z.input<typeof ClientMessage>;

// ---------------------------------------------------------------- server -> client

export const SessionReady = z.object({
  type: z.literal("session.ready"),
  sessionId: z.string(),
  recipeId: z.string(),
  mode: SessionMode,
  ledger: RecipeLedger,
  providers: z.object({
    stt: z.string(), // "gnani" | "sarvam" | "none"
    tts: z.string(),
    llm: z.string(), // Bedrock model id
  }),
  protocol: z.number().int(),
});

export const SttPartial = z.object({
  type: z.literal("stt.partial"),
  utteranceId: z.string(),
  text: z.string(),
});

export const SttFinal = z.object({
  type: z.literal("stt.final"),
  utteranceId: z.string(),
  text: z.string(),
  lang: Lang.nullable().default(null),
});

export const AgentState = z.object({
  type: z.literal("agent.state"),
  state: AgentStateValue,
});

/**
 * What Svaad just noticed or decided, shown as a small chip during the call:
 * a question it is holding on to, a late answer it matched, a step clock, a
 * clip it kept, a tidy-up, a quiet-moment question.
 */
export const AgentNote = z.object({
  type: z.literal("agent.note"),
  id: z.string(),
  kind: z.enum(["asked", "answered", "reminder", "quiet", "clock", "clip", "tidy", "estimate", "filled", "check", "memory"]),
  text: Bilingual,
});

export const AgentSay = z.object({
  type: z.literal("agent.say"),
  utteranceId: z.string(),
  text: z.string(),
  lang: Lang,
  /** Short intent label for UI flourishes: "ask", "acknowledge", "confirm", "camera", "greet", "wrap_up", "guide", "answer". */
  intent: z.string().default("acknowledge"),
});

export const TtsAudio = z.object({
  type: z.literal("tts.audio"),
  utteranceId: z.string(),
  seq: z.number().int(),
  /** base64 audio bytes. */
  data: z.string(),
  encoding: z.enum(["pcm_s16le", "mp3", "wav"]),
  sampleRate: z.number().int(),
});

export const TtsEnd = z.object({
  type: z.literal("tts.end"),
  utteranceId: z.string(),
});

/** Stop playing this utterance now (barge-in). */
export const TtsStop = z.object({
  type: z.literal("tts.stop"),
  utteranceId: z.string(),
});

export const AgentRequestCamera = z.object({
  type: z.literal("agent.request_camera"),
  requestId: z.string(),
  /** Why the agent wants to look (English, for logs/UI chip). */
  reason: z.string(),
  /** What it said to the cook, in her language. */
  prompt: z.string(),
  stepId: z.string().nullable().default(null),
});

export const AgentCapturePhoto = z.object({
  type: z.literal("agent.capture_photo"),
  requestId: z.string(),
  /** What Svaad said when asking for the photo, in the cook's language. */
  prompt: z.string().default(""),
  stepId: z.string().nullable().default(null),
  caption: Bilingual.nullable().default(null),
});

export const PhotoSaved = z.object({
  type: z.literal("photo.saved"),
  photo: Photo,
});

export const LedgerUpdate = z.object({
  type: z.literal("ledger.update"),
  ledger: RecipeLedger,
  /** Human-readable list of what changed, for a toast/animation ("Added ingredient: haldi"). */
  changes: z.array(z.string()).default([]),
});

export const TimerSet = z.object({
  type: z.literal("timer.set"),
  timerId: z.string(),
  seconds: z.number().int().positive(),
  label: Bilingual,
  stepId: z.string().nullable().default(null),
});

export const TimerCancel = z.object({
  type: z.literal("timer.cancel"),
  timerId: z.string(),
});

/** Cook-along: the step currently being taught. */
export const GuideStep = z.object({
  type: z.literal("guide.step"),
  stepIndex: z.number().int(), // 0-based
  totalSteps: z.number().int(),
  step: Step,
});

/** Per-turn latency, for the debug overlay and the demo. All values in ms. */
export const TurnMetrics = z.object({
  type: z.literal("turn.metrics"),
  turnId: z.string(),
  /** Cook stopped speaking -> final transcript. */
  sttFinalMs: z.number().nullable(),
  /** Final transcript -> agent decision. */
  llmMs: z.number().nullable(),
  /** Agent text -> first TTS audio byte. */
  ttsFirstAudioMs: z.number().nullable(),
  /** Cook stopped speaking -> first TTS audio sent. */
  totalMs: z.number().nullable(),
  model: z.string(),
  /** Added in v1.1 (optional): brain request -> first model token. */
  firstTokenMs: z.number().nullable().optional(),
});

export const SessionClarifying = z.object({ type: z.literal("session.clarifying") });

export const SessionEnded = z.object({
  type: z.literal("session.ended"),
  recipeId: z.string(),
  ledger: RecipeLedger,
});

export const ServerError = z.object({
  type: z.literal("error"),
  /** Stable codes: bad_message, unauthorized, not_found, stt_unavailable, tts_unavailable, llm_timeout, llm_error, internal. */
  code: z.string(),
  message: z.string(),
  retryable: z.boolean().default(false),
});

export const Pong = z.object({ type: z.literal("pong"), t: z.number().optional() });

export const ServerMessage = z.discriminatedUnion("type", [
  SessionReady,
  AgentNote,
  SttPartial,
  SttFinal,
  AgentState,
  AgentSay,
  TtsAudio,
  TtsEnd,
  TtsStop,
  AgentRequestCamera,
  AgentCapturePhoto,
  PhotoSaved,
  LedgerUpdate,
  TimerSet,
  TimerCancel,
  GuideStep,
  TurnMetrics,
  SessionClarifying,
  SessionEnded,
  ServerError,
  Pong,
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export type ServerMessageOf<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;
export type ClientMessageOf<T extends ClientMessage["type"]> = Extract<ClientMessage, { type: T }>;
