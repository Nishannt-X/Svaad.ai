/**
 * "How Svaad understood it": each recording session told back in order, from
 * what is already kept next to the session (timeline.json and the review's
 * work.json). Nothing is generated here; it only reads and arranges.
 */
import type { Moment, Review, SessionStory, Understanding } from "@svaad/contracts";
import type { Observation, TimelineEvent } from "../perception/timeline";
import type { TrailEntry } from "../session/live-timeline";
import { loadWork, type Files, type SessionTimeline } from "./work";

interface StoredTimeline extends SessionTimeline {
  startedAt?: string;
  durationSec?: number;
  trail?: TrailEntry[];
}

/** At most this many pictures get a signed URL per session. */
const MAX_IMAGES = 40;

/** A camera reading in plain words, or null when the picture showed nothing useful. */
export function seenText(o: Observation): string | null {
  if (!o.useful) return null;
  const added = (o.added ?? []).filter((a) => a.item).map((a) => `${a.item}${a.amount_seen ? ` (${a.amount_seen}${a.measure ? `, ${a.measure}` : ""})` : ""}`);
  const parts = [
    added.length ? `added ${added.join(", ")}` : null,
    o.action,
    o.state && `looks ${o.state}`,
    o.cue,
    o.heat && `${o.heat} heat`,
  ].filter((x): x is string => !!x);
  if (!parts.length) return o.vessel || o.scene || null;
  return [o.vessel, parts.join("; ")].filter(Boolean).join(": ");
}

/** Arrange one session's stored files into moments. */
export function momentsOf(tl: StoredTimeline): { moments: (Moment & { imageKey?: string })[]; counts: SessionStory["counts"] } {
  const moments: (Moment & { imageKey?: string })[] = [];
  const base = { hi: null, note: null, imageUrl: null };
  for (const e of tl.events as TimelineEvent[]) {
    if (e.kind === "heard") moments.push({ ...base, t: e.t, kind: "cook", text: e.text });
    else if (e.kind === "looked") moments.push({ ...base, t: e.t, kind: "looked", text: `${e.question} → ${e.answer}`, imageKey: e.frame });
    else {
      const text = seenText(e.obs);
      if (text) moments.push({ ...base, t: e.t, kind: "seen", text, imageKey: e.frame });
    }
  }
  for (const x of tl.trail ?? []) {
    moments.push({ ...base, t: x.t, kind: x.kind, text: x.text, hi: x.hi ?? null, note: x.note ?? null, ...(x.key ? { imageKey: x.key } : {}) });
  }
  // Same second: the cook speaks, then Svaad notes, then answers.
  const order: Record<Moment["kind"], number> = { cook: 0, seen: 1, looked: 1, note: 2, photo: 2, svaad: 3 };
  moments.sort((a, b) => a.t - b.t || order[a.kind] - order[b.kind]);
  const n = (k: Moment["kind"]) => moments.filter((m) => m.kind === k).length;
  return { moments, counts: { heard: n("cook"), said: n("svaad"), seen: n("seen") + n("looked"), photos: n("photo"), notes: n("note") } };
}

async function readJson<T>(files: Files, key: string): Promise<T | null> {
  try {
    const b = await files.get(key);
    return b ? (JSON.parse(new TextDecoder().decode(b)) as T) : null;
  } catch {
    return null;
  }
}

export async function understanding(
  files: Files & { getUrl(key: string): Promise<string> },
  rec: { recipeId: string; sessions?: { sessionId: string; startedAt: string }[]; review?: Review | null },
): Promise<Understanding> {
  const list = rec.sessions?.length ? rec.sessions : rec.review ? [{ sessionId: rec.review.sessionId, startedAt: rec.review.startedAt }] : [];
  const sessions: SessionStory[] = [];
  for (const s of list.slice(-3)) {
    const ref = { recipeId: rec.recipeId, sessionId: s.sessionId };
    const tl = await readJson<StoredTimeline>(files, `recipes/${rec.recipeId}/sessions/${s.sessionId}/timeline.json`);
    if (!tl) continue;
    const { moments, counts } = momentsOf(tl);
    // Sign pictures: photos first, then what the camera saw, up to the cap.
    const withImage = moments.filter((m) => m.imageKey).sort((a, b) => (a.kind === "photo" ? -1 : 0) - (b.kind === "photo" ? -1 : 0));
    await Promise.all(
      withImage.slice(0, MAX_IMAGES).map(async (m) => {
        m.imageUrl = await files.getUrl(m.imageKey!).catch(() => null);
      }),
    );
    const isThis = rec.review?.sessionId === s.sessionId;
    const work = isThis ? await loadWork(files, ref).catch(() => null) : null;
    sessions.push({
      sessionId: s.sessionId,
      startedAt: tl.startedAt ?? s.startedAt ?? null,
      durationSec: tl.durationSec ?? moments.at(-1)?.t ?? null,
      moments: moments.map(({ imageKey: _k, ...m }) => m),
      counts,
      review:
        isThis && rec.review
          ? {
              status: rec.review.status,
              rounds: work?.rounds ?? [],
              issues: work?.issues ?? [],
              fixes: rec.review.fixes,
              passed: rec.review.passed,
            }
          : null,
    });
  }
  return { recipeId: rec.recipeId, sessions };
}
