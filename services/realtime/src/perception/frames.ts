/**
 * Where the review gets its pictures. A recorded video can give any moment
 * (ffmpeg cuts a frame); a live session only has the frames the phone sent,
 * which were saved to S3 when the scene changed, when Svaad asked, or for a
 * photo. Both look the same to the investigator.
 */
import { join } from "node:path";
import { frameAt, keyframes } from "./media";

export interface Frame {
  t: number;
  /** File path (video) or storage key (live session), recorded as evidence. */
  ref: string;
  bytes: Uint8Array;
}

export interface FrameSource {
  /** How the investigator should think about the pictures it can get. */
  note: string;
  /** The frame at, or nearest to, a moment; null when there is none close enough. */
  at(t: number, label: string): Promise<Frame | null>;
  /** Frames in a short window, as densely as the source has them. */
  between(from: number, to: number, label: string): Promise<Frame[]>;
}

const read = async (file: string) => new Uint8Array(await Bun.file(file).arrayBuffer());

export function videoFrames(video: string, outDir: string): FrameSource {
  return {
    note: "Pictures come from the full video: look_again gets the exact second, watch_closely about one frame per second.",
    async at(t, label) {
      const file = await frameAt(video, t, join(outDir, "frames", `${label}_${t.toFixed(1)}s.jpg`));
      return { t, ref: file, bytes: await read(file) };
    },
    async between(from, to, label) {
      const dir = join(outDir, "frames", `${label}_${from.toFixed(0)}-${to.toFixed(0)}`);
      const frames = (await keyframes(video, dir, { start: from, end: to, threshold: 0.02, maxGapSec: 1, width: 640 })).filter((f) => f.t >= from && f.t <= to);
      return Promise.all(frames.map(async (f) => ({ t: f.t, ref: f.file, bytes: await read(f.file) })));
    },
  };
}

export interface StoredFrame {
  t: number;
  key: string;
}

/** Frames saved during a live session. Only moments near a saved frame can be looked at again. */
export function sessionFrames(frames: StoredFrame[], get: (key: string) => Promise<Uint8Array | null>, maxGapSec = 15): FrameSource {
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  const load = async (f: StoredFrame): Promise<Frame | null> => {
    const bytes = await get(f.key);
    return bytes ? { t: f.t, ref: f.key, bytes } : null;
  };
  return {
    note: `Pictures come from the ${sorted.length} frames saved during the live session (the camera kept a frame when the scene changed, every few seconds at most). look_again gets the saved frame nearest the moment you ask about (it tells you its real time); watch_closely shows the saved frames in the window. There may be no picture of a moment the camera did not keep.`,
    async at(t) {
      let best: StoredFrame | null = null;
      for (const f of sorted) if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
      if (!best || Math.abs(best.t - t) > maxGapSec) return null;
      return load(best);
    },
    async between(from, to) {
      const inWindow = sorted.filter((f) => f.t >= from && f.t <= to).slice(0, 20);
      return (await Promise.all(inWindow.map(load))).filter((f): f is Frame => f !== null);
    },
  };
}
