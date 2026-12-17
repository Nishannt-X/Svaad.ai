/**
 * Transcribes a recorded session through the same streaming speech service the
 * live session uses (Gnani), sending audio faster than real time. Each final
 * transcript is stamped with the audio position where that speech began.
 */
import type { SttProvider } from "../voice/types";
import type { TimelineEvent } from "./timeline";

const RATE = 16000;
const BYTES_PER_SEC = RATE * 2;

export async function transcribe(stt: SttProvider, pcm: Uint8Array, opts: { speed?: number; lang?: "hi" | "en" | "auto" } = {}): Promise<TimelineEvent[]> {
  const speed = opts.speed ?? 4;
  const events: TimelineEvent[] = [];
  let sentBytes = 0;
  let speechStart: number | null = null;
  let lastFinal = 0;
  const pos = () => sentBytes / BYTES_PER_SEC;

  const stream = await stt.open(
    { lang: opts.lang ?? "auto" },
    {
      onSpeechStart: () => {
        speechStart ??= pos();
      },
      onSpeechEnd: () => {},
      onTranscript: (text, _id, lang) => {
        lastFinal = Date.now();
        if (!text) return;
        // Speech start is reported after a short detection delay; step back a little.
        const t = Math.max(0, (speechStart ?? pos()) - 0.3);
        events.push({ kind: "heard", t, end: pos(), text, lang });
        speechStart = null;
      },
      onError: (e) => console.warn(JSON.stringify({ event: "stt_error", error: String(e) })),
    },
  );

  const chunk = BYTES_PER_SEC / 10; // 100 ms
  const delayMs = 100 / speed;
  for (let i = 0; i < pcm.length; i += chunk) {
    stream.write(pcm.subarray(i, Math.min(i + chunk, pcm.length)));
    sentBytes = Math.min(i + chunk, pcm.length);
    await Bun.sleep(delayMs);
  }
  stream.commit();
  // Wait until no transcript has arrived for 4 s (or 20 s at most).
  lastFinal = Date.now();
  const until = Date.now() + 20000;
  while (Date.now() < until && Date.now() - lastFinal < 4000) await Bun.sleep(250);
  stream.close();
  return events;
}
