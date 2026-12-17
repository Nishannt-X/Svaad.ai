/**
 * Gnani (Vachana) speech providers.
 *
 * STT: realtime WebSocket `wss://api.vachana.ai/stt/v3/stream`, Prisma v3.0,
 *      configured by upgrade headers; server-side VAD emits speech_start /
 *      processing / transcript (final only). Audio: 1024-byte PCM frames.
 * TTS: SSE `POST https://api.vachana.ai/api/v1/tts/sse`, Timbre v3.0, raw
 *      PCM s16le chunks as base64.
 * Docs: https://docs.gnani.ai/api/STT/stt-websocket.md, https://docs.gnani.ai/api/TTS/tts-sse.md
 */
import { Framer, type SttEvents, type SttProvider, type SttStream, type TtsChunk, type TtsProvider } from "./types";

const STT_URL = "wss://api.vachana.ai/stt/v3/stream";
const TTS_SSE_URL = "https://api.vachana.ai/api/v1/tts/sse";
export const GNANI_TTS_RATE = 24000;

export class GnaniStt implements SttProvider {
  readonly name = "gnani";
  constructor(
    private readonly apiKey: string,
    private readonly opts: { minSilenceMs?: number; model?: string } = {},
  ) {}

  open(o: { lang: "hi" | "en" | "hinglish" | "auto" }, ev: SttEvents): Promise<SttStream> {
    const language = o.lang === "en" ? "en-IN,hi-IN" : "hi-IN,en-IN";
    const headers: Record<string, string> = {
      "x-api-key-id": this.apiKey,
      language_code: language,
      model: this.opts.model ?? "prisma-v3.0",
      "x-sample-rate": "16000",
      format: "codemix",
      "x-min-silence-ms": String(this.opts.minSilenceMs ?? 450),
      "x-idle-timeout-sec": "300",
      topic: "Indian home cooking recipe: ingredients, quantities, spices, cooking steps",
      keyterms: "chammach,katori,tadka,haldi,jeera,hing,besan,masala,kadhai,tawa,ghee,elaichi",
    };
    return new Promise((resolve, reject) => {
      // Bun's WebSocket accepts custom upgrade headers.
      const ws = new WebSocket(STT_URL, { headers } as unknown as string[]);
      ws.binaryType = "arraybuffer";
      const framer = new Framer(1024);
      let opened = false;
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
          reject(new Error("gnani stt connect timeout"));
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
            ev.onError(new Error(`gnani stt: ${msg.message ?? "error"}`));
            break;
        }
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        if (!opened) reject(new Error("gnani stt connection failed"));
        else ev.onError(new Error("gnani stt socket error"));
      };
      ws.onclose = () => {
        clearTimeout(timeout);
        ev.onClose?.();
      };
    });
  }
}

export class GnaniTts implements TtsProvider {
  readonly name = "gnani";
  constructor(
    private readonly apiKey: string,
    private readonly voice = process.env.GNANI_TTS_VOICE ?? "Shivani",
    private readonly model = process.env.GNANI_TTS_MODEL ?? "timbre-v3.0",
  ) {}

  async synthesize(text: string, lang: "hi" | "en" | "hinglish", onChunk: (c: TtsChunk) => void, signal?: AbortSignal): Promise<void> {
    const res = await fetch(TTS_SSE_URL, {
      method: "POST",
      headers: { "X-API-Key-ID": this.apiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        text,
        voice: this.voice,
        model: this.model,
        language: lang === "en" ? "en-IN" : lang === "hinglish" ? "hi-en" : "hi-IN",
        speed: 1.0,
        audio_config: { sample_rate: GNANI_TTS_RATE, num_channels: 1, sample_width: 2, encoding: "pcm_s16le", container: "raw" },
      }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`gnani tts ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    let carry = new Uint8Array(0); // keep chunks sample-aligned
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
        const bytes = Uint8Array.from(Buffer.from(payload.audio, "base64"));
        const merged = new Uint8Array(carry.length + bytes.length);
        merged.set(carry);
        merged.set(bytes, carry.length);
        const even = merged.length - (merged.length % 2);
        carry = merged.slice(even);
        if (even) onChunk({ data: merged.slice(0, even), encoding: "pcm_s16le", sampleRate: GNANI_TTS_RATE });
      }
    }
  }
}
