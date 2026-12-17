/**
 * The watcher: Svaad's eyes. For each keyframe it compares the frame with the
 * one before and reports, as structured fields, what is in the vessel, what
 * changed, what her hands are doing and what was added and roughly how much.
 * It reports only what is visible; it never guesses a quantity it cannot see.
 */
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import { Observation, type TimelineEvent } from "./timeline";

export const WATCHER_PROMPT = `You are the eyes of Svaad, an app that learns family recipes by watching Indian home cooks. You get two frames from a cooking video: PREVIOUS (a few seconds earlier) and CURRENT. Report what the CURRENT frame shows, and what changed since PREVIOUS.

Be a careful witness:
- Report only what is visible. If you are unsure, say so in the field ("probably ghee or oil") rather than guessing confidently.
- Indian kitchen words are welcome: kadhai, tawa, pressure cooker, patila, katori, belan, masala dabba, tadka.
- Quantities: only when you can see them (a heaped spoon, two spoons, a pinch between fingers, a fistful, half a katori, a stick of butter). Give amount_seen in words and a measure (spoon|pinch|fistful|katori|cup|poured|piece|unknown) with a confidence 0..1.
- State: colour and texture of what is cooking ("onions translucent, edges turning golden", "dal thick and creamy, dark brown", "oil shimmering"). This is the most valuable field: the cues a cook uses to know a step is done.
- Hands: what the hand is doing, and its shape if it measures something (pinch, fistful, cupped palm).
- Heat: only if a flame or knob is visible.
- If the frame is a title card, a face talking with no food, or a blurred transition, set useful=false.
- Copy any recipe text overlaid on the video into text_on_screen, word for word.

Return ONLY one JSON object with these keys:
{"useful":boolean,"scene":"cooking|ingredients|plating|talking|title|other","vessel":string|null,"contents":[string],"state":string|null,"action":string|null,"added":[{"item":string,"amount_seen":string|null,"measure":string|null,"confidence":number}],"utensils":[string],"hands":string|null,"heat":string|null,"cue":string|null,"change":string|null,"text_on_screen":string|null}`;

export interface WatchOptions {
  model?: string;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

export async function observe(prev: Uint8Array | null, cur: Uint8Array, model = config.visionModel): Promise<Observation | null> {
  const images = prev ? [prev, cur] : [cur];
  const res = await streamJson({
    modelId: model,
    system: WATCHER_PROMPT,
    user: prev ? "Image 1 = PREVIOUS frame, image 2 = CURRENT frame. Report on CURRENT." : "Only the CURRENT frame is given (no previous).",
    images,
    maxTokens: 900,
    temperature: 0.1,
    timeoutMs: 45000,
  });
  const parsed = Observation.safeParse(res.json);
  return parsed.success ? parsed.data : null;
}

/** Runs the watcher over keyframes with bounded parallelism; order of results follows the input. */
export async function watch(frames: { t: number; file?: string; ref?: string; bytes?: Uint8Array }[], opts: WatchOptions = {}): Promise<TimelineEvent[]> {
  const out: (TimelineEvent | null)[] = new Array(frames.length).fill(null);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < frames.length) {
      const i = next++;
      const f = frames[i]!;
      const bytesOf = async (x: (typeof frames)[number]) => x.bytes ?? new Uint8Array(await Bun.file(x.file!).arrayBuffer());
      const cur = await bytesOf(f);
      const prev = i > 0 ? await bytesOf(frames[i - 1]!) : null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const obs = await observe(prev, cur, opts.model);
          if (obs) out[i] = { kind: "seen", t: f.t, frame: f.ref ?? f.file ?? "", obs };
          break;
        } catch (e) {
          if (attempt === 1) console.warn(JSON.stringify({ event: "watch_error", t: f.t, error: String(e).slice(0, 200) }));
        }
      }
      opts.onProgress?.(++done, frames.length);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, worker));
  return out.filter((e): e is TimelineEvent => e !== null);
}
