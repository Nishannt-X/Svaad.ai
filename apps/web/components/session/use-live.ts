"use client";
/**
 * Live capture session state. Runs the demo replay or the realtime service
 * behind one Link and turns ServerMessages into what the screen shows:
 * captions, presence, the ledger, camera requests, photos and timers.
 */
import { plateFor } from "@/lib/art";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentStateValue, Photo, RecipeLedger, ServerMessage, ServerMessageOf } from "@svaad/contracts";
import { client } from "@/lib/api";
import { connect, serviceSessions, type Link } from "@/lib/session/link";
import { canListen, hush, listen, say, Speaker, startMic, type Mic } from "@/lib/session/media";
import { startReplay, type DemoLink } from "@/lib/session/replay";
import type { Book, User } from "@/lib/model";

export type Line = {
  id: string;
  who: "cook" | "svaad";
  text: string;
  gloss?: string;
  partial?: boolean;
  intent?: string;
};
/** Svaad asking the cook to show something (look) or for a step photo (photo). Either way the cook takes or picks the picture. */
export type CameraAsk = { kind: "look" | "photo"; requestId: string; prompt: string; reason: string; stepId: string | null };
/** Something Svaad just noticed or decided, for the "thinking" strip. */
export type LiveNote = ServerMessageOf<"agent.note"> & { at: number };
export type LiveTimer = { id: string; label: { en: string; hi: string }; seconds: number; endsAt: number; done?: boolean };
export type Change = { id: number; text: string };
export type Phase = "gate" | "connecting" | "live" | "clarifying" | "ending" | "error";

export interface LiveOptions {
  id: string;
  lang: "hi" | "hinglish" | "en";
  camera: boolean;
  user: User | null;
  base: Book | null;
  onEnded: (recipeId: string, ledger: RecipeLedger) => void;
}

export function useLive(o: LiveOptions) {
  const [phase, setPhase] = useState<Phase>("gate");
  const [agent, setAgent] = useState<AgentStateValue>("idle");
  const [lines, setLines] = useState<Line[]>([]);
  const [ledger, setLedger] = useState<RecipeLedger | null>(o.base?.ledger || null);
  const [ask, setAsk] = useState<CameraAsk | null>(null);
  const askRef = useRef<CameraAsk | null>(null);
  const [flash, setFlash] = useState(0);
  const [timers, setTimers] = useState<LiveTimer[]>([]);
  const [notes, setNotes] = useState<LiveNote[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [providers, setProviders] = useState<ServerMessageOf<"session.ready">["providers"] | null>(null);

  const link = useRef<Link | DemoLink | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const stopMic = useRef<Mic | null>(null);
  const stopListen = useRef<(() => void) | null>(null);
  const recipeId = useRef(o.id);
  const ledgerRef = useRef<RecipeLedger | null>(o.base?.ledger || null);
  const mutedRef = useRef(false);
  const agentRef = useRef<AgentStateValue>("idle");
  const changeSeq = useRef(0);
  const unmounted = useRef(false);
  const starting = useRef(false);
  const opts = useRef(o);
  useEffect(() => {
    opts.current = o;
  });

  const send: Link["send"] = useCallback((m) => link.current?.send(m), []);

  /** The server cannot hear typing or the browser's speech engine; this keeps it waiting for the answer. */
  const lastActivity = useRef(0);
  const activity = useCallback(() => {
    if (link.current?.kind !== "service" || Date.now() - lastActivity.current < 1500) return;
    lastActivity.current = Date.now();
    send({ type: "client.activity" });
  }, [send]);

  const stopCaptureMedia = useCallback(() => {
    stopMic.current?.();
    stopMic.current = null;
    stopListen.current?.();
    stopListen.current = null;
    speaker.current?.close();
    speaker.current = null;
    hush();
  }, []);

  const pushChanges = useCallback((list: string[]) => {
    const add = list.slice(0, 3).map((text) => ({ id: ++changeSeq.current, text }));
    if (!add.length) return;
    setChanges((c) => [...c, ...add].slice(-4));
    for (const a of add) setTimeout(() => setChanges((c) => c.filter((x) => x.id !== a.id)), 3200);
  }, []);

  /** Hands-free fallback: the browser's speech engine sends text turns. */
  const startTextFallback = useCallback(() => {
    if (stopListen.current) return;
    setTextMode(true);
    if (!canListen()) {
      setError("Speech recognition is unavailable. Use the keyboard to continue.");
      return;
    }
    const l = opts.current.lang === "en" ? "en" : "hi";
    let partialId = "local-" + Date.now();
    stopListen.current = listen(l, (text, final) => {
      if (mutedRef.current || agentRef.current === "speaking") return;
      const id = partialId;
      if (final) {
        partialId = "local-" + Date.now();
        setLines((x) => x.filter((y) => y.id !== id));
        if (text.trim()) send({ type: "text.input", text: text.trim() });
      } else {
        activity();
        setLines((x) => upsert(x, { id, who: "cook", text, partial: true }));
      }
    }, () => setError("Speech recognition stopped. Use the keyboard to continue."));
  }, [send, activity]);

  const handle = useCallback(
    (m: ServerMessage) => {
      switch (m.type) {
        case "session.ready":
          recipeId.current = m.recipeId;
          setProviders(m.providers);
          setPhase("live");
          if (m.ledger.version >= (ledgerRef.current?.version ?? -1)) {
            ledgerRef.current = m.ledger;
            setLedger(m.ledger);
          }
          if (link.current?.kind === "service" && m.providers.stt === "none") startTextFallback();
          break;
        case "agent.state":
          agentRef.current = m.state;
          setAgent(m.state);
          break;
        case "stt.partial":
          setLines((x) => upsert(x, { id: m.utteranceId, who: "cook", text: m.text, partial: true, gloss: glossOf(link.current, m.utteranceId) }));
          break;
        case "stt.final":
          setLines((x) => upsert(x, { id: m.utteranceId, who: "cook", text: m.text, partial: false, gloss: glossOf(link.current, m.utteranceId) }));
          break;
        case "agent.say":
          setLines((x) => upsert(x, { id: m.utteranceId, who: "svaad", text: m.text, gloss: glossOf(link.current, m.utteranceId), intent: m.intent }));
          break;
        case "tts.audio":
          speaker.current?.push(m);
          break;
        case "tts.end":
          speaker.current?.end(m.utteranceId);
          break;
        case "tts.stop":
          speaker.current?.stop();
          break;
        case "agent.request_camera":
        case "agent.capture_photo": {
          // One ask at a time; a second one while the cook is busy with the first is declined.
          const next: CameraAsk =
            m.type === "agent.request_camera"
              ? { kind: "look", requestId: m.requestId, prompt: m.prompt, reason: m.reason, stepId: m.stepId }
              : { kind: "photo", requestId: m.requestId, prompt: m.prompt || m.caption?.hi || m.caption?.en || "", reason: m.caption?.en || "step photo", stepId: m.stepId };
          if (askRef.current) send({ type: "camera.unavailable", requestId: next.requestId });
          else {
            askRef.current = next;
            setAsk(next);
          }
          break;
        }
        case "photo.saved":
          pushChanges([m.photo.caption?.en ? "Photo · " + m.photo.caption.en : "Photo saved"]);
          setLedger((l) => (l ? attachPhoto(l, m.photo) : l));
          break;
        case "ledger.update":
          if (m.ledger.version >= (ledgerRef.current?.version ?? -1)) {
            ledgerRef.current = m.ledger;
            setLedger(m.ledger);
          }
          pushChanges(m.changes);
          if (link.current?.kind === "demo") saveDemo(m.ledger, opts.current);
          break;
        case "timer.set":
          setTimers((x) => [...x.filter((t) => t.id !== m.timerId), { id: m.timerId, label: m.label, seconds: m.seconds, endsAt: Date.now() + m.seconds * 1000 }]);
          break;
        case "timer.cancel":
          setTimers((x) => x.filter((t) => t.id !== m.timerId));
          break;
        case "turn.metrics":
          if (m.totalMs) setLastMs(m.totalMs);
          break;
        case "session.clarifying":
          setPhase((current) => current === "ending" ? current : "clarifying");
          break;
        case "session.ended":
          setPhase("ending");
          stopCaptureMedia();
          ledgerRef.current = m.ledger;
          setLedger(m.ledger);
          opts.current.onEnded(m.recipeId, m.ledger);
          break;
        case "error":
          if (m.code === "stt_unavailable") {
            startTextFallback();
            setError("Live speech recognition is unavailable. Svaad will use this device's speech engine.");
          } else if (!m.retryable) setError(m.message);
          break;
        case "agent.note":
          setNotes((n) => [...n.slice(-29), { ...m, at: Date.now() }]);
          break;
        case "guide.step":
        case "pong":
          break;
      }
    },
    [pushChanges, send, startTextFallback, stopCaptureMedia],
  );

  const openMic = useCallback(
    () =>
      startMic(
        (pcm) => {
          if (!mutedRef.current) link.current?.audio(pcm);
        },
        (rms) => setLevel(mutedRef.current ? 0 : Math.min(1, rms * 6)),
      ),
    [],
  );

  const reviveMic = useCallback(async () => {
    const mic = stopMic.current;
    if (!mic || (await mic.alive())) return;
    mic();
    stopMic.current = null;
    try {
      stopMic.current = await openMic();
    } catch {
      setError("The microphone stopped. Finish and continue the recording to carry on.");
    }
  }, [openMic]);

  const begin = useCallback(async () => {
    if (starting.current) return;
    starting.current = true;
    link.current?.close();
    stopMic.current?.();
    stopMic.current = null;
    stopListen.current?.();
    stopListen.current = null;
    speaker.current?.close();
    setPhase("connecting");
    setError(null);
    const cur = opts.current;
    const sp = new Speaker((utteranceId, state) => send({ type: "client.playback", utteranceId, state }));
    sp.unlock();
    speaker.current = sp;
    const demo = !serviceSessions || cur.id.startsWith("local-");
    if (demo) {
      link.current = startReplay(
        {
          lang: cur.lang,
          base: cur.base?.ledger,
          speak: (text, l) => {
            let cancel = () => {};
            const done = new Promise<void>((ok) => {
              cancel = say(text, l, ok);
            });
            return { done, cancel: () => cancel() };
          },
        },
        handle,
      );
      // The demo continues a draft by listening with the browser's speech engine.
      if (cur.base) startTextFallback();
      starting.current = false;
      return;
    }
    // Open the mic before connecting: getUserMedia reconfigures the audio
    // device (echo cancellation, Bluetooth headset profile), which cracks any
    // voice already playing. Connecting afterwards keeps the greeting clean.
    let micFailed = false;
    try {
      stopMic.current = await openMic();
    } catch {
      micFailed = true;
    }
    if (unmounted.current) {
      stopMic.current?.();
      starting.current = false;
      return;
    }
    link.current = connect(
      { mode: "capture", lang: cur.lang, recipeId: cur.id === "new" ? undefined : cur.id },
      handle,
      (reason, isError) => {
        if (isError) {
          stopMic.current?.();
          stopMic.current = null;
          stopListen.current?.();
          stopListen.current = null;
          setError(reason);
          setPhase("error");
        }
      },
    );
    if (micFailed) {
      setError("The microphone is unavailable. You can type instead or check your device permissions.");
      startTextFallback();
    }
    starting.current = false;
  }, [handle, openMic, send, startTextFallback]);

  // Simulated hearing level while the demo cook is talking.
  useEffect(() => {
    if ((serviceSessions && !opts.current.id.startsWith("local-")) || agent !== "listening") return;
    const last = lines.at(-1);
    if (!last?.partial) return;
    const id = setInterval(() => setLevel(0.25 + Math.random() * 0.6), 120);
    return () => {
      clearInterval(id);
      setLevel(0);
    };
  }, [agent, lines]);

  // Timers tick on the device and report when they finish.
  useEffect(() => {
    if (!timers.some((t) => !t.done)) return;
    const id = setInterval(() => {
      const now = Date.now();
      setTimers((x) =>
        x.map((t) => {
          if (t.done || t.endsAt > now) return t;
          send({ type: "timer.done", timerId: t.id });
          chime();
          if ("vibrate" in navigator) navigator.vibrate?.([200, 100, 200]);
          return { ...t, done: true };
        }),
      );
    }, 500);
    return () => clearInterval(id);
  }, [timers, send]);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      link.current?.close();
      speaker.current?.close();
      stopMic.current?.();
      stopListen.current?.();
      hush();
    };
  }, []);

  /** The server drops camera requests when the cook taps Finish, so drop the open card too. */
  const closeAsk = () => {
    askRef.current = null;
    setAsk(null);
  };

  const finishNow = () => {
    closeAsk();
    setPhase("ending");
    send({ type: "session.end" });
    stopCaptureMedia();
  };

  return {
    phase,
    agent,
    lines,
    ledger,
    ask,
    notes,
    flash,
    timers,
    changes,
    error,
    level,
    muted,
    textMode,
    lastMs,
    providers,
    demo: !serviceSessions || o.id.startsWith("local-"),
    begin,
    dismissError: () => setError(null),
    setMuted: (m: boolean) => {
      mutedRef.current = m;
      setMuted(m);
      if (m) setLevel(0);
    },
    interrupt: () => {
      send({ type: "client.interrupt" });
      speaker.current?.stop();
      hush();
    },
    answerCamera: (jpeg: string | null, clip?: { mime: string; data: string } | null) => {
      const a = askRef.current;
      askRef.current = null;
      setAsk(null);
      if (!a) return;
      if (jpeg) {
        setFlash((n) => n + 1);
        send({ type: "camera.frame", reason: a.kind === "photo" ? "photo" : "requested", requestId: a.requestId, jpeg, ...(a.stepId ? { stepId: a.stepId } : {}) });
        // The clip follows its picture and is kept with it.
        if (clip) send({ type: "camera.clip", requestId: a.requestId, mime: clip.mime, data: clip.data });
      } else send({ type: "camera.unavailable", requestId: a.requestId });
    },
    /** Reopen the mic if the phone cut it off (iOS does when its camera app opens). */
    reviveMic,
    activity,
    sendText: (text: string) => send({ type: "text.input", text }),
    /** A frame the phone sent by itself because the scene changed. */
    watchFrame: (jpeg: string) => send({ type: "camera.frame", reason: "watch", jpeg }),
    /** Tell Svaad whether the camera is on, so it knows what it can ask for. */
    cameraState: (on: boolean) => send({ type: "camera.state", on }),
    finish: () => {
      if (link.current?.kind !== "service") return finishNow();
      closeAsk();
      setPhase("clarifying");
      send({ type: "session.end", clarify: true });
    },
    finishNow,
    dismissTimer: (id: string) => setTimers((x) => x.filter((t) => t.id !== id)),
  };
}

function glossOf(link: Link | DemoLink | null, id: string) {
  return link && "gloss" in link ? link.gloss(id) : undefined;
}

/** Keep the demo draft saved as it grows, so leaving early keeps the work. */
function saveDemo(l: RecipeLedger, o: LiveOptions) {
  const u = o.user;
  const base = o.base;
  const photo = l.steps.flatMap((s) => s.photos).at(-1)?.url || undefined;
  const name = u?.name || "";
  const book: Book = {
    id: l.id,
    ledger: l,
    ownerId: u?.demoCookId || u?.id || "guest",
    cookId: u?.demoCookId || u?.id || "guest",
    cookName: base?.cookName || { en: name, hi: name },
    region: base?.region || { en: l.dish.region || "", hi: l.dish.region || "" },
    category: base?.category || { en: "Snack", hi: "नाश्ता" },
    visibility: base?.visibility || "private",
    price: base?.price || 0,
    art: plateFor(l.dish.name, l.dish.category, l.ingredients.map((i) => i.name.en || i.name.hi)),
    cover: photo,
    cookedCount: 0,
    salesCount: 0,
    collections: [],
    access: "owner",
    unlocked: true,
  };
  void client.saveDraft(book);
}

function upsert(list: Line[], line: Line) {
  const i = list.findIndex((l) => l.id === line.id);
  if (i === -1) return [...list, line];
  const next = list.slice();
  next[i] = { ...next[i], ...line, gloss: line.gloss || next[i].gloss };
  return next;
}

function attachPhoto(l: RecipeLedger, photo: Photo): RecipeLedger {
  if (!photo.stepId) return l;
  return {
    ...l,
    steps: l.steps.map((s) =>
      s.id === photo.stepId && !s.photos.some((p) => p.id === photo.id) ? { ...s, photos: [...s.photos, photo] } : s,
    ),
  };
}

/** Two soft notes for a finished timer. */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.6);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.25);
      o.stop(ctx.currentTime + i * 0.25 + 0.7);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* no audio */
  }
}

/** A short shutter click for captures. */
export function shutter() {
  try {
    const ctx = new AudioContext();
    const len = Math.floor(ctx.sampleRate * 0.08);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    g.gain.value = 0.35;
    src.buffer = buf;
    src.connect(g).connect(ctx.destination);
    src.start();
    setTimeout(() => void ctx.close(), 400);
  } catch {
    /* no audio */
  }
}
