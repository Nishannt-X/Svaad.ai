/**
 * The review's working files, kept next to the session in storage so each
 * stage can run in a different process (or a different Step Functions task)
 * and pick up where the last one stopped.
 */
import type { Issue } from "../perception/auditor";
import type { Report } from "../perception/investigator";
import type { TimelineEvent } from "../perception/timeline";
import type { StoredFrame } from "../perception/frames";

export interface ReviewRef {
  recipeId: string;
  sessionId: string;
}

/** What Step Functions passes from one state to the next. */
export interface ReviewState extends ReviewRef {
  /** The recipe version when the session ended; a later version means the cook edited it. */
  baseVersion: number;
  round: number;
  maxRounds: number;
  passed: boolean;
  /** No more rounds: apply the result. */
  done: boolean;
}

export interface Work {
  report: Report | null;
  issues: Issue[];
  /** Evidence the investigator gathered (second looks, close watches). */
  extra: TimelineEvent[];
  rounds: { round: number; issues: number; repairs: number; looks: number; passed: boolean; ms: number }[];
}

export interface SessionTimeline {
  events: TimelineEvent[];
  frames: (StoredFrame & { reason?: string })[];
}

export interface Files {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
}

const prefix = (r: ReviewRef) => `recipes/${r.recipeId}/sessions/${r.sessionId}`;
const json = async <T>(files: Files, key: string): Promise<T | null> => {
  const b = await files.get(key);
  return b ? (JSON.parse(new TextDecoder().decode(b)) as T) : null;
};

export const loadTimeline = (files: Files, r: ReviewRef) => json<SessionTimeline>(files, `${prefix(r)}/timeline.json`);
export const loadWork = async (files: Files, r: ReviewRef): Promise<Work> =>
  (await json<Work>(files, `${prefix(r)}/review/work.json`)) ?? { report: null, issues: [], extra: [], rounds: [] };
export const saveWork = (files: Files, r: ReviewRef, w: Work) =>
  files.put(`${prefix(r)}/review/work.json`, new TextEncoder().encode(JSON.stringify(w)), "application/json");
