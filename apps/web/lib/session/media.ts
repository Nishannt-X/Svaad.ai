/**
 * Browser media for live sessions: microphone frames for the service,
 * ordered TTS playback with barge-in, the camera, and the browser's own
 * speech engines for the demo and for voice commands.
 */
import { apiUrl, serviceConfigured } from "../api/service";
import { forSpeech } from "./pronounce";
import type { ServerMessageOf } from "@svaad/contracts";
import { load } from "../api/store";

/** Stops the mic; `alive()` says whether it is still hearing (iOS can cut it off when another app takes the camera or audio). */
export type Mic = (() => void) & { alive: () => Promise<boolean> };

/** Start the microphone. Frames are 40 ms of 16 kHz Int16 PCM. */
export async function startMic(
  onFrame: (pcm: ArrayBuffer) => void,
  onLevel?: (rms: number) => void,
): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
  const ctx = new AudioContext();
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
  try {
    await ctx.audioWorklet.addModule("/pcm-worklet.js");
    const node = new AudioWorkletNode(ctx, "svaad-pcm");
    node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      onFrame(e.data.pcm);
      onLevel?.(e.data.level);
    };
    const sink = ctx.createGain();
    sink.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node).connect(sink).connect(ctx.destination);
    await ctx.resume();
    return Object.assign(stop, {
      alive: async () => {
        if (ctx.state !== "running") await ctx.resume().catch(() => undefined);
        return ctx.state === "running" && stream.getAudioTracks().every((t) => t.readyState === "live");
      },
    });
  } catch (e) {
    stop();
    throw e;
  }
}

type Tts = ServerMessageOf<"tts.audio">;
type PlaybackState = "started" | "ended" | "stopped";

/** Rate of Svaad's voice (Gnani PCM). Playing at it avoids per-chunk resampling. */
const VOICE_RATE = 24000;
/** Seconds of audio buffered before playback starts, and again after it runs dry. */
export const PLAYBACK_LEAD = 0.15;

/**
 * Start time for the next chunk. Chunks are 20–85 ms long, so a short stall on
 * the main thread (mic and camera start-up, React renders) would let playback
 * run dry and crack between chunks. Contiguous chunks play back to back; after
 * a stall, playback waits for a fresh lead instead of starting each late chunk
 * immediately. Times snap to whole output frames so chunks never overlap or
 * leave sub-sample gaps.
 */
export function nextStart(tail: number, now: number, rate: number, lead = PLAYBACK_LEAD) {
  const t = tail > now + 0.005 ? tail : now + lead;
  return Math.round(t * rate) / rate;
}

function playbackContext(native = false) {
  if (!native) {
    try {
      return new AudioContext({ sampleRate: VOICE_RATE, latencyHint: "playback" });
    } catch {
      /* fall through to the device's own rate */
    }
  }
  return new AudioContext({ latencyHint: "playback" });
}

/**
 * Plays tts.audio chunks in seq order per utterance. stop() flushes
 * everything (tts.stop or a tap to interrupt) and reports "stopped".
 */
export class Speaker {
  private ctx: AudioContext | null = null;
  private tail = 0;
  private live = new Set<AudioBufferSourceNode>();
  private pending = new Map<string, Map<number, Tts>>();
  private nextSeq = new Map<string, number>();
  private current: string | null = null;
  private generation = 0;
  private ended = new Set<string>();
  private chain: Promise<void> = Promise.resolve();
  /** The audio output changed (e.g. opening the mic switched Bluetooth headphones to headset mode). */
  private stale = false;
  /** A context at 24 kHz failed once on this device: use the device's own rate from then on. */
  private native = false;
  private readonly onDeviceChange = () => {
    this.stale = true;
  };
  constructor(private report: (utteranceId: string, state: PlaybackState) => void) {
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
  }

  /** Call from a user gesture so mobile browsers allow audio. */
  unlock() {
    const broken = !this.ctx || this.ctx.state === "closed";
    // Rebuild after a device change only between utterances, so a reply is not cut off.
    if (broken || (this.stale && !this.live.size)) this.fresh();
    else void this.ctx!.resume();
  }

  /** A new playback context. The old one may have lost its output device ("AudioDestinationNode is not initialized"). */
  private fresh() {
    const old = this.ctx;
    if (old && old.state !== "closed") void old.close().catch(() => undefined);
    this.stale = false;
    this.ctx = playbackContext(this.native);
    this.tail = 0;
    void this.ctx.resume();
  }

  /** Schedule one buffer; on a dead output, rebuild the context once and retry. */
  private play(buf: AudioBuffer): AudioBufferSourceNode {
    const go = () => {
      const ctx = this.ctx!;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      this.tail = nextStart(this.tail, ctx.currentTime, ctx.sampleRate);
      src.start(this.tail);
      return src;
    };
    try {
      return go();
    } catch (e) {
      console.warn("Svaad voice: audio output failed, reopening it", e);
      this.native = true;
      this.fresh();
      return go();
    }
  }

  push(msg: Tts) {
    this.unlock();
    const q = this.pending.get(msg.utteranceId) || new Map<number, Tts>();
    q.set(msg.seq, msg);
    this.pending.set(msg.utteranceId, q);
    if (!this.nextSeq.has(msg.utteranceId)) this.nextSeq.set(msg.utteranceId, Math.min(...q.keys()));
    // Serialise decoding so chunks are scheduled strictly in seq order.
    this.chain = this.chain.then(() => this.drain(msg.utteranceId)).catch(() => undefined);
  }

  /** The server sent tts.end: report "ended" once the last chunk finishes. */
  end(utteranceId: string) {
    this.ended.add(utteranceId);
    // Chunks can still be queued for decoding; drain() finishes after the last one.
    this.chain = this.chain.then(() => {
      if (!this.live.size && this.current === utteranceId && !this.pending.get(utteranceId)?.size)
        this.finish(utteranceId);
    });
  }

  private async drain(id: string) {
    const q = this.pending.get(id);
    if (!q) return;
    let seq = this.nextSeq.get(id) ?? 0;
    const gen = this.generation;
    while (q.has(seq)) {
      const msg = q.get(seq)!;
      q.delete(seq);
      seq++;
      this.nextSeq.set(id, seq);
      const buf = await this.decode(msg).catch(() => null);
      if (!buf || gen !== this.generation) continue;
      if (this.current !== id) {
        this.current = id;
        this.report(id, "started");
      }
      let src: AudioBufferSourceNode;
      try {
        src = this.play(buf);
      } catch {
        continue; // no working output even after a rebuild; the next chunk tries again
      }
      this.tail += buf.duration;
      this.live.add(src);
      src.onended = () => {
        this.live.delete(src);
        if (!this.live.size && this.ended.has(id) && !q.size) this.finish(id);
      };
    }
  }

  private finish(id: string) {
    if (this.current !== id) return;
    this.current = null;
    this.ended.delete(id);
    this.report(id, "ended");
  }

  private async decode(msg: Tts): Promise<AudioBuffer> {
    const bytes = Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0));
    if (msg.encoding === "pcm_s16le") {
      const n = Math.floor(bytes.length / 2);
      const view = new DataView(bytes.buffer);
      // A plain AudioBuffer (not tied to a context) survives a context rebuild.
      const buf = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: msg.sampleRate || VOICE_RATE });
      const ch = buf.getChannelData(0);
      for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
      return buf;
    }
    return this.ctx!.decodeAudioData(bytes.buffer.slice(0));
  }

  get speaking() {
    return this.live.size > 0;
  }

  stop() {
    this.generation++;
    this.live.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    });
    this.live.clear();
    this.pending.clear();
    this.nextSeq.clear();
    this.tail = 0;
    if (this.current) this.report(this.current, "stopped");
    this.current = null;
  }

  close() {
    this.stop();
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
    if (this.ctx && this.ctx.state !== "closed") void this.ctx.close().catch(() => undefined);
    this.ctx = null;
  }
}

/** Open the rear camera into a <video>. Returns a stop function. */
export async function openCamera(video: HTMLVideoElement, facing: "environment" | "user" = "environment") {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  // play() can stay pending on some phones; never let it hold the camera up.
  await Promise.race([video.play().catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]);
  return () => {
    stream.getTracks().forEach((t) => t.stop());
    if (video.srcObject === stream) video.srcObject = null;
  };
}

/** Resolves once the video shows a real frame (not the black one a just-opened camera starts with). */
export function firstFrame(video: HTMLVideoElement, timeoutMs = 8000) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("camera timeout")), timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => (v.videoWidth ? done() : v.requestVideoFrameCallback!(done)));
    else if (!v.paused && v.videoWidth) setTimeout(done, 150);
    else v.addEventListener("playing", () => setTimeout(done, 150), { once: true });
  });
}

export type Clip = { mime: string; data: string };

const wait = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** How sharp a frame is (variance of a Laplacian on a small grey copy): blurry, moving frames score low. */
function sharpness(video: HTMLVideoElement) {
  const w = 160;
  const h = Math.max(1, Math.round((w * (video.videoHeight || 3)) / (video.videoWidth || 4)));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(video, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const grey = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) grey[i] = 0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!;
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = grey[i - 1]! + grey[i + 1]! + grey[i - w]! + grey[i + w]! - 4 * grey[i]!;
      sum += lap;
      sq += lap * lap;
      n++;
    }
  return n ? sq / n - (sum / n) ** 2 : 0;
}

async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Records a short clip from a live camera and keeps its sharpest moment as the
 * picture. The clip is kept when the phone can record one (MP4 on iPhone,
 * WebM elsewhere) and it is small enough to send.
 */
export async function recordClip(video: HTMLVideoElement, stream: MediaStream, ms = 3600): Promise<{ jpeg: string; clip: Clip | null }> {
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  const mime = typeof MediaRecorder !== "undefined" ? types.find((m) => MediaRecorder.isTypeSupported(m)) : undefined;
  const chunks: Blob[] = [];
  let rec: MediaRecorder | null = null;
  if (mime) {
    try {
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.start();
    } catch {
      rec = null;
    }
  }
  const t0 = performance.now();
  const frames: { jpeg: string; score: number }[] = [];
  for (const f of [0.3, 0.55, 0.8]) {
    await wait(f * ms - (performance.now() - t0));
    if (video.videoWidth) frames.push({ score: sharpness(video), jpeg: grabJpeg(video) });
  }
  await wait(ms - (performance.now() - t0));
  let clip: Clip | null = null;
  if (rec && rec.state !== "inactive") {
    await new Promise<void>((done) => {
      rec!.onstop = () => done();
      rec!.stop();
    });
    const blob = new Blob(chunks, { type: mime });
    if (blob.size > 1000 && blob.size < 2_500_000) clip = { mime: mime!.split(";")[0]!, data: await toBase64(blob) };
  }
  const best = frames.sort((a, b) => b.score - a.score)[0];
  if (!best) throw new Error("no picture from the camera");
  return { jpeg: best.jpeg, clip };
}

/** JPEG of the current video frame: base64 without the data: prefix, ≤1024 px. */
export function grabJpeg(video: HTMLVideoElement, maxEdge = 1024, quality = 0.8) {
  const w = video.videoWidth || 640;
  const h = video.videoHeight || 480;
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality).split(",")[1];
}

const spoken = new Map<string, string>(); // "lang|text" -> object URL
let interruptCurrent: (() => void) | null = null;

async function svaadVoice(text: string, lang: "hi" | "en" | "hinglish", signal: AbortSignal) {
  const key = `${lang}|${text}`;
  let url = spoken.get(key);
  if (!url) {
    const token = load<{ token?: string } | null>("user", null)?.token;
    const res = await fetch(`${apiUrl}/v1/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ text, lang }),
      signal,
    });
    if (!res.ok) throw Error(`tts ${res.status}`);
    url = URL.createObjectURL(await res.blob());
    spoken.set(key, url);
  }
  return url;
}

function browserVoice(text: string, lang: "hi" | "en" | "hinglish", finish: () => void) {
  if (!("speechSynthesis" in window)) {
    finish();
    return () => {};
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(forSpeech(text, lang));
  u.lang = lang === "hi" ? "hi-IN" : "en-IN";
  const prefix = lang === "en" ? "en" : "hi";
  const voice = synth.getVoices().find((v) => v.lang === u.lang) || synth.getVoices().find((v) => v.lang.startsWith(prefix));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  u.onend = finish;
  u.onerror = finish;
  synth.speak(u);
  return () => synth.cancel();
}

/**
 * Read text aloud in Svaad's own voice through the backend. Demo mode, or a
 * failed request, falls back to the browser voice. Returns a silent cancel.
 */
export function say(text: string, lang: "hi" | "en" | "hinglish", onEnd?: () => void) {
  if (typeof window === "undefined") {
    onEnd?.();
    return () => {};
  }
  hush();
  const abort = new AbortController();
  let done = false;
  let stop = () => {};
  const finish = () => {
    if (!done) {
      done = true;
      onEnd?.();
    }
  };
  const cancel = () => {
    done = true;
    abort.abort();
    stop();
  };
  interruptCurrent = () => {
    const wasPlaying = !done;
    cancel();
    if (wasPlaying) onEnd?.();
  };
  if (!serviceConfigured) {
    stop = browserVoice(text, lang, finish);
  } else {
    void (async () => {
      try {
        const url = await svaadVoice(text, lang, abort.signal);
        if (abort.signal.aborted) return;
        const audio = new Audio(url);
        audio.onended = finish;
        audio.onerror = finish;
        stop = () => audio.pause();
        await audio.play();
      } catch {
        if (!abort.signal.aborted) stop = browserVoice(text, lang, finish);
      }
    })();
  }
  return cancel;
}

export function hush() {
  if (typeof window === "undefined") return;
  const interrupt = interruptCurrent;
  interruptCurrent = null;
  interrupt?.();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export const canListen = () =>
  typeof window !== "undefined" &&
  !!((window as unknown as Record<string, unknown>).SpeechRecognition ||
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition);

/**
 * Continuous browser speech recognition for voice commands ("next",
 * "aage", "repeat", "dobara"). Returns a stop function.
 */
export function listen(
  lang: "hi" | "en" | "hinglish",
  onText: (text: string, final: boolean) => void,
  onStop?: (reason?: string) => void,
) {
  const w = window as unknown as Record<string, new () => RecognitionLike>;
  const Engine = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Engine) {
    onStop?.("unsupported");
    return () => {};
  }
  const r = new Engine();
  r.lang = lang === "en" ? "en-IN" : "hi-IN";
  r.continuous = true;
  r.interimResults = true;
  let stopped = false;
  r.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++)
      onText(e.results[i][0].transcript, e.results[i].isFinal);
  };
  r.onerror = (e) => {
    // Permission, device and network failures will not fix themselves on restart.
    if (["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"].includes(e.error)) {
      stopped = true;
      onStop?.(e.error);
    }
  };
  r.onend = () => {
    // Chrome ends recognition after silence; keep listening until stopped.
    if (!stopped)
      try {
        r.start();
      } catch {
        onStop?.();
      }
  };
  try {
    r.start();
  } catch {
    onStop?.("failed");
  }
  return () => {
    stopped = true;
    r.abort();
  };
}

/** Match a spoken phrase to a navigation command, Hindi or English. */
export function command(text: string): "next" | "back" | "repeat" | "stop" | null {
  const s = text.toLowerCase();
  if (/\b(next|aage|aagey|agla|age)\b|आगे|अगला/.test(s)) return "next";
  if (/\b(back|previous|peeche|pichla|piche)\b|पीछे|पिछला/.test(s)) return "back";
  if (/\b(repeat|again|dobara|phir se|fir se)\b|दोबारा|फिर से/.test(s)) return "repeat";
  if (/\b(stop|bas|band|ruko)\b|बस|बंद|रुको/.test(s)) return "stop";
  return null;
}
