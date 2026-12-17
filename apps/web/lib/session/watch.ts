/**
 * The camera watching by itself: once a second the phone shrinks the camera
 * picture to a 32×24 grey thumbnail and compares it with the last frame it
 * sent. Only when the scene has changed enough (a hand, an ingredient going
 * in, a colour change) does it send a real frame, plus a slow heartbeat so a
 * long simmer still gets the odd picture. This keeps uploads and vision calls
 * to the moments that matter instead of streaming video.
 */
import { grabJpeg } from "./media";

export const THUMB_W = 32;
export const THUMB_H = 24;

/** Mean absolute difference of two grey thumbnails, 0 (same) … 1 (opposite). */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || !a.length) return 1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / (a.length * 255);
}

export interface WatchRule {
  /** Scene change that counts (0..1). */
  threshold: number;
  /** Never send two frames closer than this (ms). */
  minGapMs: number;
  /** Send at least this often even when nothing changes (ms). */
  heartbeatMs: number;
}
export const DEFAULT_WATCH: WatchRule = { threshold: 0.06, minGapMs: 4000, heartbeatMs: 30000 };

/** Decide whether to send this frame. */
export function shouldSend(diff: number, sinceLastMs: number, rule: WatchRule = DEFAULT_WATCH): boolean {
  if (sinceLastMs < rule.minGapMs) return false;
  return diff >= rule.threshold || sinceLastMs >= rule.heartbeatMs;
}

function thumb(video: HTMLVideoElement, canvas: HTMLCanvasElement): Uint8Array | null {
  if (!video.videoWidth) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, THUMB_W, THUMB_H);
  const px = ctx.getImageData(0, 0, THUMB_W, THUMB_H).data;
  const grey = new Uint8Array(THUMB_W * THUMB_H);
  for (let i = 0; i < grey.length; i++) grey[i] = (px[i * 4]! * 299 + px[i * 4 + 1]! * 587 + px[i * 4 + 2]! * 114) / 1000;
  return grey;
}

/** Start watching a live <video>. Returns a stop function. */
export function startWatching(video: HTMLVideoElement, onFrame: (jpeg: string) => void, rule: WatchRule = DEFAULT_WATCH) {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  let last: Uint8Array | null = null;
  let lastAt = 0;
  const tick = () => {
    if (document.hidden) return;
    const cur = thumb(video, canvas);
    if (!cur) return;
    const now = Date.now();
    const diff = last ? frameDiff(last, cur) : 1;
    if (!shouldSend(diff, last ? now - lastAt : Infinity, rule)) return;
    last = cur;
    lastAt = now;
    onFrame(grabJpeg(video, 640, 0.7));
  };
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
}
