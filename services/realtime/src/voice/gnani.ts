/**
 * Gnani (Vachana) speech providers.
 *
 * STT: realtime WebSocket `wss://api.vachana.ai/stt/v3/stream`, Prisma v3.0,
 *      configured by upgrade headers; server-side VAD emits speech_start /
 *      processing / transcript (final only). Audio: 1024-byte PCM frames.
 * TTS: realtime WebSocket `wss://api.vachana.ai/api/v1/tts` (one warm socket
 *      per session, one request at a time), with SSE
 *      `POST https://api.vachana.ai/api/v1/tts/sse` as the fallback. Timbre
 *      v3.0, raw PCM s16le chunks as base64.
 * Auth: `X-API-Key-ID` header on every endpoint (server-side only).
 * Docs: https://docs.gnani.ai/api/STT/stt-websocket.md, https://docs.gnani.ai/api/TTS/tts-websocket.md,
 *       https://docs.gnani.ai/api/TTS/tts-sse.md
 */
import { Framer, type SttEvents, type SttProvider, type SttStream, type TtsChunk, type TtsProvider } from "./types";

const STT_URL = "wss://api.vachana.ai/stt/v3/stream";
const TTS_SSE_URL = "https://api.vachana.ai/api/v1/tts/sse";
const TTS_WS_URL = "wss://api.vachana.ai/api/v1/tts";
export const GNANI_TTS_RATE = 24000;

type TtsLang = "hi" | "en" | "hinglish";
const ttsLanguage = (lang: TtsLang) => (lang === "en" ? "en-IN" : lang === "hinglish" ? "hi-en" : "hi-IN");

function ttsBody(text: string, lang: TtsLang, voice: string, model: string) {
  return {
    text,
    voice,
    model,
    language: ttsLanguage(lang),
    speed: 1.0,
    audio_config: { sample_rate: GNANI_TTS_RATE, num_channels: 1, sample_width: 2, encoding: "pcm_s16le", container: "raw" },
  };
}

/** Emits PCM in whole 16-bit samples: a base64 chunk can end mid-sample. */
class SampleAligner {
  private carry = new Uint8Array(0);
  push(bytes: Uint8Array): Uint8Array | null {
    const merged = new Uint8Array(this.carry.length + bytes.length);
    merged.set(this.carry);
    merged.set(bytes, this.carry.length);
    const even = merged.length - (merged.length % 2);
    this.carry = merged.slice(even);
    return even ? merged.slice(0, even) : null;
  }
}

export class GnaniStt implements SttProvider {
  readonly name = "gnani";
  constructor(
    private readonly apiKey: string,
    private readonly opts: { minSilenceMs?: number; model?: string; url?: string } = {},
  ) {}

  get endpointSilenceMs() {
    return this.opts.minSilenceMs ?? 450;
  }

  open(o: { lang: "hi" | "en" | "hinglish" | "auto" }, ev: SttEvents): Promise<SttStream> {
    // The live service takes exactly one main locale in language_code and rejects a
    // comma list (checked 18 Dec 2026, although the docs say a list is allowed);
    // code-mixed speech uses `format: codemix` plus the locales in `multi_lang_codes`.
    const language = o.lang === "en" ? "en-IN" : "hi-IN";
    const others = o.lang === "en" ? "en-IN,hi-IN" : "hi-IN,en-IN";
    const headers: Record<string, string> = {
      "x-api-key-id": this.apiKey,
      language_code: language,
      multi_lang_codes: others,
      model: this.opts.model ?? "prisma-v3.0",
      "x-sample-rate": "16000",
      format: "codemix",
      "x-min-silence-ms": String(this.endpointSilenceMs),
      "x-idle-timeout-sec": "900", // max; the session also reconnects (15 min cap per stream)
      topic: "Indian home cooking recipe: ingredients, quantities, spices, cooking steps",
      keyterms: "chammach,katori,tadka,haldi,jeera,hing,besan,masala,kadhai,tawa,ghee,elaichi",
    };
    return new Promise((resolve, reject) => {
      // Bun's WebSocket accepts custom upgrade headers.
      const ws = new WebSocket(this.opts.url ?? STT_URL, { headers } as unknown as string[]);
      ws.binaryType = "arraybuffer";
      const framer = new Framer(1024);
      let opened = false;
      let upgraded = false;
      ws.onopen = () => { upgraded = true; };
      const pending: Uint8Array[] = [];
      const stream: SttStream = {
        write(pcm) {
          for (const f of framer.push(pcm)) {
            if (ws.readyState === WebSocket.OPEN && opened) ws.send(f as Uint8Array<ArrayBuffer>);
            else if (pending.length < 200) pending.push(f);
          }
        },
        commit() {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "commit" }));
        },
        close() {
          try {
            ws.close();
          } catch {}
        },
      };
      const timeout = setTimeout(() => {
        if (!opened) {
          ws.close();
          reject(new Error(upgraded ? "gnani stt ready message timeout" : "gnani stt WebSocket upgrade timeout"));
        }
      }, 5000);
      ws.onmessage = (m) => {
        if (typeof m.data !== "string") return;
        let msg: any;
        try {
          msg = JSON.parse(m.data);
        } catch {
          return;
        }
        switch (msg.type) {
          case "connected":
            opened = true;
            clearTimeout(timeout);
            for (const f of pending.splice(0)) ws.send(f as Uint8Array<ArrayBuffer>);
            resolve(stream);
            break;
          case "speech_start":
            ev.onSpeechStart();
            break;
          case "processing":
            ev.onSpeechEnd();
            break;
          case "transcript": {
            const text = String(msg.text ?? "").trim();
            const lang = typeof msg.detected_language_code === "string" ? (msg.detected_language_code.startsWith("en") ? "en" : "hi") : null;
            ev.onTranscript(text, String(msg.utterance_id ?? msg.segment_id ?? crypto.randomUUID()), lang);
            break;
          }
          case "error":
            if (!opened) {
              clearTimeout(timeout);
              reject(new Error(`gnani stt: ${String(msg.message ?? "error").slice(0, 200)}`));
            } else ev.onError(new Error(`gnani stt: ${String(msg.message ?? "error").slice(0, 200)}`));
            break;
        }
      };
      ws.onerror = (e) => {
        clearTimeout(timeout);
        const detail = (e as ErrorEvent)?.message ? `: ${(e as ErrorEvent).message}` : "";
        if (!opened) reject(new Error(`gnani stt connection failed${detail}`));
        else ev.onError(new Error("gnani stt socket error"));
      };
      ws.onclose = (e) => {
        clearTimeout(timeout);
        if (!opened) reject(new Error(`gnani stt closed before ready (${e.code})`));
        else ev.onClose?.();
      };
    });
  }
}

export class GnaniTts implements TtsProvider {
  readonly name = "gnani-sse";
  constructor(
    private readonly apiKey: string,
    private readonly voice = process.env.GNANI_TTS_VOICE ?? "Shivani",
    private readonly model = process.env.GNANI_TTS_MODEL ?? "timbre-v3.0",
  ) {}

  async synthesize(text: string, lang: TtsLang, onChunk: (c: TtsChunk) => void, signal?: AbortSignal): Promise<void> {
    const res = await fetch(TTS_SSE_URL, {
      method: "POST",
      headers: { "X-API-Key-ID": this.apiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(ttsBody(text, lang, this.voice, this.model)),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`gnani tts ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    const align = new SampleAligner();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = "message";
        let data = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (event === "error") throw new Error(`gnani tts stream error: ${data.slice(0, 200)}`);
        if (event !== "chunk" || !data) continue;
        let payload: any;
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        if (!payload.audio) continue;
        const pcm = align.push(Uint8Array.from(Buffer.from(payload.audio, "base64")));
        if (pcm) onChunk({ data: pcm, encoding: "pcm_s16le", sampleRate: GNANI_TTS_RATE });
      }
    }
  }
}

/**
 * Gnani realtime TTS over one long-lived WebSocket per session. Saves the TLS
 * and HTTP setup on every reply (several round trips when the service and
 * Gnani are on different continents). The protocol has no cancel message, so
 * an aborted reply closes the socket and a fresh one is opened in the
 * background for the next reply.
 */
export class GnaniTtsWs implements TtsProvider {
  readonly name = "gnani";
  private ws: WebSocket | null = null;
  private opening: Promise<WebSocket> | null = null;
  private busy: Promise<void> = Promise.resolve();
  private closed = false;
  private handler: ((msg: any) => void) | null = null;
  private onDrop: ((err: Error) => void) | null = null;

  constructor(
    private readonly apiKey: string,
    private readonly voice = process.env.GNANI_TTS_VOICE ?? "Shivani",
    private readonly model = process.env.GNANI_TTS_MODEL ?? "timbre-v3.0",
    private readonly url = TTS_WS_URL,
  ) {}

  async warm() {
    try {
      await this.connect();
    } catch {
      /* the first reply will retry, then fall back to SSE */
    }
  }

  close() {
    this.closed = true;
    this.drop();
  }

  private drop() {
    const ws = this.ws;
    this.ws = null;
    this.opening = null;
    try {
      ws?.close();
    } catch {}
  }

  private connect(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.opening) return this.opening;
    if (this.closed) return Promise.reject(new Error("gnani tts closed"));
    const p = new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(this.url, { headers: { "X-API-Key-ID": this.apiKey } } as unknown as string[]);
      const t = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error("gnani tts connect timeout"));
      }, 5000);
      ws.onopen = () => {
        clearTimeout(t);
        this.ws = ws;
        resolve(ws);
      };
      ws.onmessage = (m) => {
        if (this.ws !== ws || typeof m.data !== "string") return;
        try {
          this.handler?.(JSON.parse(m.data));
        } catch {}
      };
      ws.onerror = () => {
        clearTimeout(t);
        reject(new Error("gnani tts connection failed"));
      };
      ws.onclose = (e) => {
        clearTimeout(t);
        const active = this.ws === ws;
        if (active) this.ws = null;
        if (this.opening === p) this.opening = null;
        if (active) this.onDrop?.(new Error(`gnani tts socket closed (${e.code})`));
        reject(new Error(`gnani tts closed during connect (${e.code})`));
      };
    });
    this.opening = p;
    p.catch(() => {
      if (this.opening === p) this.opening = null;
    });
    return p;
  }

  synthesize(text: string, lang: TtsLang, onChunk: (c: TtsChunk) => void, signal?: AbortSignal): Promise<void> {
    // One request at a time on the socket.
    const run = this.busy.then(() => this.run(text, lang, onChunk, signal));
    this.busy = run.catch(() => {});
    return run;
  }

  private async run(text: string, lang: TtsLang, onChunk: (c: TtsChunk) => void, signal?: AbortSignal) {
    if (signal?.aborted) return;
    const ws = await this.connect();
    if (signal?.aborted) return;
    const align = new SampleAligner();
    await new Promise<void>((resolve, reject) => {
      let started = false;
      let produced = false;
      let requestId: string | undefined;
      const timeout = setTimeout(() => {
        this.drop();
        finish(new Error("gnani tts response timeout"));
      }, 30000);
      const finish = (err?: Error) => {
        clearTimeout(timeout);
        this.handler = null;
        this.onDrop = null;
        signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve();
      };
      const onAbort = () => {
        // No cancel in the protocol: drop this socket, warm a new one.
        this.drop();
        finish();
        if (!this.closed) void this.warm();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.onDrop = (e) => finish(e);
      this.handler = (msg) => {
        if (requestId && msg.request_id && requestId !== msg.request_id) return;
        switch (msg.type) {
          case "start":
            started = true;
            requestId = msg.request_id;
            return;
          case "audio": {
            const b64 = msg.data?.audio ?? msg.audio;
            if (!b64) return;
            const pcm = align.push(Uint8Array.from(Buffer.from(b64, "base64")));
            if (pcm) produced = true;
            if (pcm && !signal?.aborted) onChunk({ data: pcm, encoding: "pcm_s16le", sampleRate: GNANI_TTS_RATE });
            if (msg.data?.is_final && produced) finish();
            return;
          }
          case "complete":
            // Gnani sends a final stream marker followed by a request-level
            // completion. The latter can arrive after we queued the next sentence.
            if (!started && !produced) return;
            return finish(produced ? undefined : new Error("gnani tts returned no audio"));
          case "error":
            return finish(new Error(`gnani tts: ${String(msg.message ?? "error").slice(0, 200)}`));
        }
      };
      ws.send(JSON.stringify(ttsBody(text, lang, this.voice, this.model)));
    });
  }
}
