/**
 * The cooking timeline: every fact Svaad learns is an event with a time and
 * its evidence. Words she said ("heard"), what the camera showed ("seen") and
 * what the investigator concluded later all live on one timeline, so a recipe
 * fact can always point back to the moment it came from.
 */
import { z } from "zod";

export const Added = z.object({
  item: z.string(),
  amount_seen: z.string().nullable().optional(),
  measure: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
});

/** What the watcher reports for one camera frame. */
export const Observation = z.object({
  useful: z.boolean(),
  scene: z.string().nullable().optional(),
  vessel: z.string().nullable().optional(),
  contents: z.array(z.string()).nullable().optional(),
  state: z.string().nullable().optional(),
  action: z.string().nullable().optional(),
  added: z.array(Added).nullable().optional(),
  utensils: z.array(z.string()).nullable().optional(),
  hands: z.string().nullable().optional(),
  heat: z.string().nullable().optional(),
  cue: z.string().nullable().optional(),
  change: z.string().nullable().optional(),
  text_on_screen: z.string().nullable().optional(),
});
export type Observation = z.infer<typeof Observation>;

export type TimelineEvent =
  | { kind: "heard"; t: number; end?: number; text: string; lang: string | null }
  | { kind: "seen"; t: number; frame: string; obs: Observation }
  | { kind: "looked"; t: number; frame: string; question: string; answer: string };

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/** One line per event, compact enough to give an agent a whole window of the session. */
export function describe(e: TimelineEvent): string {
  const at = `[${fmtTime(e.t)} | ${e.t.toFixed(1)}s]`;
  if (e.kind === "heard") return `${at} HEARD: "${e.text}"`;
  if (e.kind === "looked") return `${at} LOOKED AGAIN (${e.question}): ${e.answer}`;
  const o = e.obs;
  if (!o.useful) return `${at} SEEN: (nothing useful${o.scene ? `, ${o.scene}` : ""})`;
  const parts = [
    o.vessel && `vessel=${o.vessel}`,
    o.contents?.length && `contents=${o.contents.join(", ")}`,
    o.state && `state=${o.state}`,
    o.action && `action=${o.action}`,
    o.added?.length && `added=${o.added.map((a) => `${a.item}${a.amount_seen ? ` (${a.amount_seen}${a.measure ? `, ${a.measure}` : ""})` : ""}`).join("; ")}`,
    o.hands && `hands=${o.hands}`,
    o.heat && `heat=${o.heat}`,
    o.cue && `cue=${o.cue}`,
    o.change && `change=${o.change}`,
    o.text_on_screen && `on-screen text="${o.text_on_screen}"`,
  ].filter(Boolean);
  return `${at} SEEN: ${parts.join(" | ")}`;
}

export function sortTimeline(events: TimelineEvent[]) {
  return [...events].sort((a, b) => a.t - b.t);
}
