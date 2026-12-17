/**
 * The review's two stages. On AWS each is a Step Functions task (a container
 * run of src/review/task.ts); locally they run in turn in this process. The
 * loop between them (round → round → apply) is the state machine's, so a crash
 * loses at most one round.
 *
 *   round: investigate → repair → audit, once     (Step Functions loops it while the audit fails, up to maxRounds)
 *   apply: merge the report into the recipe as fixes
 */
import { tmpdir } from "node:os";
import { audit } from "../perception/auditor";
import { sessionFrames } from "../perception/frames";
import { investigate } from "../perception/investigator";
import { repair } from "../perception/rules";
import { sortTimeline } from "../perception/timeline";
import type { Store } from "../store/types";
import { mergeReview } from "./merge";
import { loadTimeline, loadWork, saveWork, type Files, type ReviewState } from "./work";

export interface StageDeps {
  files: Files;
  store: Store;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export async function reviewRound(state: ReviewState, d: StageDeps): Promise<ReviewState> {
  const t0 = performance.now();
  const tl = await loadTimeline(d.files, state);
  if (!tl) throw new Error(`no timeline for session ${state.sessionId}`);
  const work = await loadWork(d.files, state);
  const round = state.round + 1;
  const timeline = () => sortTimeline([...tl.events, ...work.extra]);
  const inv = await investigate({
    frames: sessionFrames(tl.frames, (k) => d.files.get(k)),
    outDir: tmpdir(),
    timeline: timeline(),
    previous: work.report,
    issues: work.issues,
    onNewEvents: (e) => work.extra.push(...e),
    maxLooks: round === 1 ? 12 : 6,
    round,
  });
  const report = inv.report ?? work.report;
  if (!report) {
    d.log?.("review_no_report", { session: state.sessionId, round, summary: inv.summary.slice(0, 200) });
    return { ...state, round, passed: false, done: true };
  }
  // Deterministic fixes first, so the auditor spends its effort on judgement.
  const fixed = repair(report, timeline());
  const verdict = await audit(fixed.report, timeline());
  work.report = fixed.report;
  work.issues = verdict.issues;
  work.rounds.push({ round, issues: verdict.issues.length, repairs: fixed.repairs.length, looks: inv.looks.length, passed: verdict.pass, ms: Math.round(performance.now() - t0) });
  await saveWork(d.files, state, work);
  d.log?.("review_round", { session: state.sessionId, round, pass: verdict.pass, issues: verdict.issues.length, looks: inv.looks.length });
  return { ...state, round, passed: verdict.pass, done: verdict.pass || round >= state.maxRounds };
}

export async function applyReview(state: ReviewState, d: StageDeps): Promise<{ fixes: string[] }> {
  const work = await loadWork(d.files, state);
  const tl = await loadTimeline(d.files, state);
  // Photos come from the frames kept during the session, nearest the chosen moment.
  const frames = [...(tl?.frames ?? [])].sort((a, b) => a.t - b.t);
  const photoKeyAt = (t: number) => {
    let best: (typeof frames)[number] | null = null;
    for (const f of frames) if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
    return best && Math.abs(best.t - t) <= 10 ? best.key : null;
  };
  const rec = await d.store.getRecipe(state.recipeId);
  if (!rec) throw new Error(`recipe ${state.recipeId} not found`);
  const now = new Date().toISOString();
  let fixes: string[] = [];
  if (work.report) {
    const merged = mergeReview(rec.ledger, work.report, { edited: rec.ledger.version !== state.baseVersion, photoKeyAt, now, sessionId: state.sessionId });
    fixes = merged.fixes;
    if (fixes.length) {
      rec.ledger = merged.ledger;
      rec.updatedAt = now;
      // The book was made from the old recipe; it is made again on the next request.
      if (rec.bookStatus === "ready") rec.bookStatus = "none";
    }
  }
  rec.review = {
    status: "done",
    sessionId: state.sessionId,
    startedAt: rec.review?.startedAt ?? now,
    finishedAt: now,
    fixes,
    rounds: state.round,
    passed: state.passed,
  };
  await d.store.putRecipe(rec);
  d.log?.("review_applied", { session: state.sessionId, fixes: fixes.length, rounds: state.round, passed: state.passed });
  return { fixes };
}
