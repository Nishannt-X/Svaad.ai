/** Speech provider interfaces. Providers are swappable (Gnani primary, Sarvam fallback). */

export interface SttEvents {
  /** Voice activity started (used for barge-in). */
  onSpeechStart(): void;
  /** Voice activity ended; a final transcript will follow. */
  onSpeechEnd(): void;
  /** Interim text, when the provider has it. */
  onPartial?(text: string, utteranceId: string): void;
  onTranscript(text: string, utteranceId: string, lang: string | null): void;
  onError(err: Error): void;
  onClose?(): void;
}

export interface SttStream {
  /** Raw PCM s16le mono 16 kHz, any length. */
  write(pcm: Uint8Array): void;
  /** Force-close the current utterance (flush). */
  commit(): void;
  close(): void;
}

export interface SttProvider {
  readonly name: string;
  /** Quiet already elapsed when the provider reports speech end. */
  readonly endpointSilenceMs?: number;
  open(opts: { lang: "hi" | "en" | "hinglish" | "auto" }, events: SttEvents): Promise<SttStream>;
}

export interface TtsChunk {
  data: Uint8Array;
  encoding: "pcm_s16le" | "mp3" | "wav";
  sampleRate: number;
}

export interface TtsProvider {
  readonly name: string;
  /** Streams audio chunks for `text`. Resolves when synthesis is complete or aborted. */
  synthesize(text: string, lang: "hi" | "en" | "hinglish", onChunk: (c: TtsChunk) => void, signal?: AbortSignal): Promise<void>;
  /** Optional: open connections ahead of the first reply. Never throws. */
  warm?(): Promise<void>;
  /** Optional: release per-session connections. */
  close?(): void;
}

/** Re-chunks an arbitrary PCM byte stream into fixed-size frames. */
export class Framer {
  private buf = new Uint8Array(0);
  constructor(private readonly size: number) {}
  push(data: Uint8Array): Uint8Array[] {
    const merged = new Uint8Array(this.buf.length + data.length);
    merged.set(this.buf);
    merged.set(data, this.buf.length);
    const out: Uint8Array[] = [];
    let off = 0;
    while (merged.length - off >= this.size) {
      out.push(merged.slice(off, off + this.size));
      off += this.size;
    }
    this.buf = merged.slice(off);
    return out;
  }
}
