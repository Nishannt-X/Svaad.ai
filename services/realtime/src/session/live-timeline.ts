/**
 * The live session's timeline: what was heard and what the camera saw, each
 * with its time from the start of cooking. It is the same timeline the
 * understanding workflow (investigator ⇄ auditor) reads after cooking, so the
 * live session and the workflow share one record of evidence.
 *
 * Frames: every frame the phone sends is stored in S3. Frames sent because
 * the scene changed ("watch") are described by the vision watcher. The watcher
 * runs one frame at a time; if frames arrive faster, only the newest waits
 * (older ones stay stored for the workflow to look at later), which bounds the
 * cost to about one vision call at a time.
 */
import { describe, fmtTime, type Observation, type TimelineEvent } from "../perception/timeline";
import { observe } from "../perception/watcher";

export interface TimelineMedia {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
}

export interface LiveTimelineOptions {
  recipeId: string;
  sessionId: string;
  media: TimelineMedia;
  /** Vision watcher; replaced in tests. */
  observe?: (prev: Uint8Array | null, cur: Uint8Array) => Promise<Observation | null>;
  /** A frame was described. */
  onSeen?: (e: Extract<TimelineEvent, { kind: "seen" }>) => void;
  now?: () => number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export type FrameReason = "watch" | "requested" | "photo" | "cook";

/**
 * Svaad's side of the session, for the "How Svaad understood it" page: what it
 * said, the notes of its thinking, and the pictures it kept. Not read by the
 * investigator; the cook's words and the camera stay in `events`.
 */
export interface TrailEntry {
  t: number;
  kind: "svaad" | "note" | "photo";
  /** English text (Svaad's line as spoken, which may be Hindi). */
  text: string;
  hi?: string;
  /** For notes: the note kind ("asked", "filled", "clock", ...). */
  note?: string;
  /** For photos: storage key of the picture. */
  key?: string;
}

export class LiveTimeline {
  readonly events: TimelineEvent[] = [];
  readonly frames: { t: number; key: string; reason: FrameReason }[] = [];
  readonly trail: TrailEntry[] = [];
  private readonly started: number;
  private readonly now: () => number;
  private prev: Uint8Array | null = null;
  private watching = false;
  private waiting: { t: number; key: string; bytes: Uint8Array } | null = null;
  private savedCount = -1;
  /** Settles when the watcher is idle (tests, session end). */
  private idle: Promise<void> = Promise.resolve();
  private release: (() => void) | null = null;

  constructor(private readonly o: LiveTimelineOptions) {
    this.now = o.now ?? Date.now;
    this.started = this.now();
  }

  /** Seconds since cooking started. */
  at() {
    return Math.round(((this.now() - this.started) / 1000) * 10) / 10;
  }

  /** Add a line to Svaad's side of the session. */
  mark(e: Omit<TrailEntry, "t">) {
    this.trail.push({ t: this.at(), ...e });
  }

  get prefix() {
    return `recipes/${this.o.recipeId}/sessions/${this.o.sessionId}`;
  }

  heard(text: string, lang: string | null) {
    const t = this.at();
    this.events.push({ kind: "heard", t, end: t, text, lang });
  }

  /** Store a frame; describe it if it was sent because the scene changed. */
  async frame(bytes: Uint8Array, reason: FrameReason) {
    const t = this.at();
    const key = `${this.prefix}/frames/${t.toFixed(1)}-${reason}.jpg`;
    this.frames.push({ t, key, reason });
    await this.o.media.put(key, bytes, "image/jpeg").catch((e) => this.o.log?.("frame_save_failed", { error: String(e) }));
    if (reason !== "watch") {
      // The brain looks at requested frames and photos itself; keep them as the
      // "previous" picture so the next watched frame is compared with what was last seen.
      this.prev = bytes;
      return;
    }
    this.waiting = { t, key, bytes };
    if (!this.watching) void this.drain();
  }

  private async drain() {
    this.watching = true;
    this.idle = new Promise((r) => (this.release = r));
    const look = this.o.observe ?? ((p, c) => observe(p, c));
    try {
      while (this.waiting) {
        const f = this.waiting;
        this.waiting = null;
        let obs: Observation | null = null;
        try {
          obs = await look(this.prev, f.bytes);
        } catch (e) {
          this.o.log?.("watch_failed", { t: f.t, error: String(e).slice(0, 200) });
        }
        this.prev = f.bytes;
        if (!obs) continue;
        const e = { kind: "seen" as const, t: f.t, frame: f.key, obs };
        this.events.push(e);
        this.o.onSeen?.(e);
      }
    } finally {
      this.watching = false;
      this.release?.();
    }
  }

  /** Wait until the watcher has nothing left to describe. */
  settled() {
    return this.idle;
  }

  /** Events in time order (watched frames can finish after later speech). */
  sorted() {
    return [...this.events].sort((a, b) => a.t - b.t);
  }

  /** Save timeline.json when something changed since the last save. */
  async save(final = false) {
    const count = this.events.length + this.trail.length;
    if (!final && count === this.savedCount) return;
    this.savedCount = count;
    const body = JSON.stringify({
      recipeId: this.o.recipeId,
      sessionId: this.o.sessionId,
      startedAt: new Date(this.started).toISOString(),
      durationSec: this.at(),
      final,
      events: this.sorted(),
      frames: this.frames,
      trail: this.trail,
    });
    await this.o.media.put(`${this.prefix}/timeline.json`, new TextEncoder().encode(body), "application/json");
  }
}

/** One line for the brain about something the camera noticed by itself. */
export function cameraNote(e: Extract<TimelineEvent, { kind: "seen" }>) {
  return `CAMERA (watching by itself, ${fmtTime(e.t)}): ${describe(e).replace(/^\[[^\]]*\]\s*SEEN:\s*/, "")}`;
}

/** Worth a brain turn: an ingredient going in, with something to record. Other sightings only join the context. */
export function worthATurn(obs: Observation) {
  return obs.useful && (obs.added ?? []).some((a) => a.item && (a.confidence ?? 0) >= 0.6);
}
