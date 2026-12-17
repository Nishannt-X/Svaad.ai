/**
 * ffmpeg helpers for recorded sessions: pick the frames where something
 * changed, grab a frame at any moment the investigator wants to re-check, and
 * read the audio as 16 kHz mono PCM for speech recognition.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

async function run(args: string[]) {
  const p = Bun.spawn(["ffmpeg", "-hide_banner", "-nostdin", ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${err.slice(-400)}`);
  return { out: new Uint8Array(out), err };
}

export interface Keyframe {
  t: number;
  file: string;
}

/**
 * Frames at visual changes (scene score above `threshold`), plus at least one
 * every `maxGapSec`, so a slow change such as onions browning is still seen.
 */
export async function keyframes(video: string, dir: string, opts: { threshold?: number; maxGapSec?: number; width?: number; start?: number; end?: number } = {}): Promise<Keyframe[]> {
  await mkdir(dir, { recursive: true });
  const th = opts.threshold ?? 0.12;
  const gap = opts.maxGapSec ?? 8;
  const select = `select='isnan(prev_selected_t)+gt(scene\\,${th})+gte(t-prev_selected_t\\,${gap})'`;
  const window = opts.start != null ? ["-ss", opts.start.toFixed(2), ...(opts.end != null ? ["-to", opts.end.toFixed(2)] : [])] : [];
  const { err } = await run([
    ...window,
    "-i", video,
    "-vf", `${select},scale=${opts.width ?? 640}:-2,showinfo`,
    "-fps_mode", "vfr", "-q:v", "4",
    join(dir, "kf_%04d.jpg"),
  ]);
  const times = [...err.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  // With -ss before -i, frame times restart at zero: shift them back to session time.
  const offset = opts.start ?? 0;
  return times.map((t, i) => ({ t: t + offset, file: join(dir, `kf_${String(i + 1).padStart(4, "0")}.jpg`) }));
}

/** One JPEG at exactly `t` seconds, at a higher resolution for a closer look. */
export async function frameAt(video: string, t: number, file: string, width = 960): Promise<string> {
  await run(["-y", "-ss", t.toFixed(2), "-i", video, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "3", file]);
  return file;
}

/** The whole audio track as raw PCM s16le, 16 kHz, mono. */
export async function audioPcm(video: string): Promise<Uint8Array> {
  return (await run(["-i", video, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"])).out;
}

export async function duration(video: string): Promise<number> {
  const p = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { stdout: "pipe" });
  return Number((await new Response(p.stdout).text()).trim());
}
