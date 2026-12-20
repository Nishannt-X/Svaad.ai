/**
 * One live session, either a WebSocket to the realtime service or a local
 * script that emits the same ServerMessages (demo mode). Screens drive both
 * through the same Link, so switching to the service is configuration only.
 */
import {
  ServerMessage as ServerMessageSchema,
  type ClientMessageInput,
  type RecipeLedger,
  type ServerMessage,
} from "@svaad/contracts";
import { load } from "../api/store";
import { wsUrl } from "../api/service";
import type { User } from "../model";

export type Emit = (e: ServerMessage) => void;

export interface Link {
  send(msg: ClientMessageInput): void;
  /** Microphone PCM. Dropped until session.ready. */
  audio(pcm: ArrayBuffer): void;
  close(): void;
  readonly kind: "service" | "demo";
}

export interface StartOptions {
  mode: "capture" | "guide";
  lang: "hi" | "en" | "hinglish" | "auto";
  recipeId?: string;
  sampleLedger?: RecipeLedger;
  guideStep?: number;
  learnerName?: string;
  /** false asks the server for text only (no TTS audio). */
  tts?: boolean;
}

export const serviceSessions = !!wsUrl;

/** Connect to the realtime service. */
export function connect(
  opts: StartOptions,
  emit: Emit,
  onClose: (reason: string, error: boolean) => void,
): Link {
  const url = new URL(wsUrl);
  const token = load<User | null>("user", null)?.token;
  if (token) url.searchParams.set("token", token);
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  let ready = false;
  let closing = false;
  let ping: ReturnType<typeof setInterval> | undefined;

  const send = (msg: ClientMessageInput) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  };
  socket.onopen = () => {
    send({
      type: "session.start",
      mode: opts.mode,
      lang: opts.lang,
      ...(opts.recipeId ? { recipeId: opts.recipeId } : {}),
      ...(opts.mode === "guide" ? { guideStep: opts.guideStep, sampleLedger: opts.sampleLedger, learnerName: opts.learnerName } : {}),
      ...(opts.tts === false ? { tts: false } : {}),
    });
    ping = setInterval(() => send({ type: "ping", t: Date.now() }), 20000);
  };
  socket.onmessage = (e) => {
    if (typeof e.data !== "string") return;
    let parsed: ServerMessage;
    try {
      parsed = ServerMessageSchema.parse(JSON.parse(e.data));
    } catch (err) {
      console.warn("Ignoring a server message that does not match contract v1", err);
      return;
    }
    if (parsed.type === "session.ready") ready = true;
    emit(parsed);
  };
  socket.onerror = () => {
    if (!closing) onClose("Could not reach the kitchen service", true);
  };
  socket.onclose = (e) => {
    clearInterval(ping);
    if (!closing) onClose(e.reason || "The session connection closed", e.code !== 1000);
  };
  return {
    kind: "service",
    send,
    audio(pcm) {
      if (ready && socket.readyState === WebSocket.OPEN) socket.send(pcm);
    },
    close() {
      closing = true;
      clearInterval(ping);
      if (socket.readyState === WebSocket.OPEN && ready) send({ type: "session.end" });
      // Give session.end a moment to reach the server before closing.
      setTimeout(() => socket.close(1000), 400);
    },
  };
}

/** A tiny scheduler for demo scripts that can be cancelled as a whole. */
export function scheduler() {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  return {
    at(ms: number, fn: () => void) {
      const t = setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
    },
    clear() {
      timers.forEach(clearTimeout);
      timers.clear();
    },
  };
}
