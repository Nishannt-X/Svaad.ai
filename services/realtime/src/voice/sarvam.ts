/**
 * Sarvam fallback providers.
 *
 * STT: realtime WebSocket `wss://api.sarvam.ai/speech-to-text-realtime/ws`
 *      (saaras:v4, server VAD, base64 PCM `audio_input` events).
 * TTS: REST `POST https://api.sarvam.ai/text-to-speech` (bulbul), base64 WAV.
 * Docs: https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming.md
 *       https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/overview.md
 */
import { Framer, type SttEvents, type SttProvider, type SttStream, type TtsChunk, type TtsProvider } from "./types";

export class SarvamStt implements SttProvider {
  readonly name = "sarvam";
  readonly endpointSilenceMs = 500;
  constructor(private readonly apiKey: string) {}

  open(o: { lang: "hi" | "en" | "hinglish" | "auto" }, ev: SttEvents): Promise<SttStream> {
    const qs = new URLSearchParams({
      language_code: o.lang === "en" ? "en-IN" : "hi-IN",
      model: "saaras:v4",
      mode: "codemix",
      stream_type: "fast",
      endpointing: "vad",
      encoding: "linear16",
      sample_rate: "16000",
      silence_duration_ms: String(this.endpointSilenceMs),
    });
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`wss://api.sarvam.ai/speech-to-text-realtime/ws?${qs}`, {
        headers: { "api-subscription-key": this.apiKey },
      } as unknown as string[]);
      const framer = new Framer(3200); // 100 ms
      let ready = false;
      let utt = crypto.randomUUID();
      const stream: SttStream = {
        write(pcm) {
          if (ws.readyState !== WebSocket.OPEN) return;
          for (const f of framer.push(pcm)) ws.send(JSON.stringify({ event: "audio_input", audio: Buffer.from(f).toString("base64") }));
        },
        commit() {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: "flush" }));
        },
        close() {
          try {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: "end" }));
            ws.close();
          } catch {}
        },
      };
      const t = setTimeout(() => !ready && (ws.close(), reject(new Error("sarvam stt connect timeout"))), 5000);
      ws.onopen = () => {
        // Some deployments send session.begin; treat open as ready too.
        ready = true;
        clearTimeout(t);
        resolve(stream);
      };
      ws.onmessage = (m) => {
        if (typeof m.data !== "string") return;
        let msg: any;
        try {
          msg = JSON.parse(m.data);
        } catch {
          return;
        }
        const text = String(msg.text ?? msg.transcript ?? msg.data?.transcript ?? msg.data?.text ?? "").trim();
        switch (msg.event ?? msg.type) {
          case "vad.speech_start":
            utt = crypto.randomUUID();
            ev.onSpeechStart();
            break;
          case "vad.speech_end":
            ev.onSpeechEnd();
            break;
          case "transcript.partial":
            if (text) ev.onPartial?.(text, utt);
            break;
          case "transcript.final":
            ev.onTranscript(text, utt, typeof msg.language_code === "string" ? (msg.language_code.startsWith("en") ? "en" : "hi") : null);
            break;
          case "error":
            ev.onError(new Error(`sarvam stt: ${msg.message ?? msg.code ?? "error"}`));
            break;
        }
      };
      ws.onerror = () => {
        clearTimeout(t);
        if (!ready) reject(new Error("sarvam stt connection failed"));
        else ev.onError(new Error("sarvam stt socket error"));
      };
      ws.onclose = () => ev.onClose?.();
    });
  }
}

/** Returns the PCM payload and sample rate of a WAV file. */
export function wavToPcm(wav: Uint8Array): { pcm: Uint8Array; sampleRate: number } {
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let sampleRate = 22050;
  let off = 12;
  while (off + 8 <= wav.length) {
    const id = String.fromCharCode(...wav.slice(off, off + 4));
    const size = dv.getUint32(off + 4, true);
    if (id === "fmt ") sampleRate = dv.getUint32(off + 12, true);
    if (id === "data") return { pcm: wav.slice(off + 8, Math.min(wav.length, off + 8 + size)), sampleRate };
    off += 8 + size + (size % 2);
  }
  return { pcm: wav.slice(44), sampleRate };
}

export class SarvamTts implements TtsProvider {
  readonly name = "sarvam";
  constructor(
    private readonly apiKey: string,
    private readonly speaker = process.env.SARVAM_TTS_SPEAKER ?? "ishita_hi_ads",
    private readonly model = process.env.SARVAM_TTS_MODEL ?? "bulbul:v4-flash",
  ) {}

  async synthesize(text: string, lang: "hi" | "en" | "hinglish", onChunk: (c: TtsChunk) => void, signal?: AbortSignal) {
    const res = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: { "api-subscription-key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        language_code: lang === "en" ? "en-IN" : "hi-IN",
        model: this.model,
        speaker: this.speaker,
        speech_sample_rate: 24000,
        output_audio_codec: "wav",
      }),
      signal,
    });
    if (!res.ok) throw new Error(`sarvam tts ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const body = (await res.json()) as { audios?: string[] };
    for (const a of body.audios ?? []) {
      const { pcm, sampleRate } = wavToPcm(Uint8Array.from(Buffer.from(a, "base64")));
      // Send in ~200 ms slices so the client can start playing early.
      const slice = Math.floor(sampleRate * 0.2) * 2;
      for (let i = 0; i < pcm.length; i += slice) onChunk({ data: pcm.slice(i, i + slice), encoding: "pcm_s16le", sampleRate });
    }
  }
}
