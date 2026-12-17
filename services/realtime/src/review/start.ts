/**
 * Starts the review when a live session ends. On AWS it starts a Step
 * Functions execution named after the session (so a session is never
 * reviewed twice); locally it runs the same stages in this process, in the
 * background.
 */
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { config } from "../config";
import { getApp } from "../app/context";
import { log } from "../metrics";
import { applyReview, reviewRound } from "./stages";
import type { ReviewState } from "./work";

export interface ReviewRequest {
  recipeId: string;
  sessionId: string;
  /** How long the session lasted. */
  durationSec: number;
}

let sfn: SFNClient | null = null;

export async function startReview(r: ReviewRequest): Promise<"started" | "skipped"> {
  if (config.reviewMode === "off" && !config.reviewStateMachineArn) return "skipped";
  if (r.durationSec < config.reviewMinSec) return "skipped";
  const { store } = getApp();
  const rec = await store.getRecipe(r.recipeId);
  if (!rec) return "skipped";
  rec.review = { status: "running", sessionId: r.sessionId, startedAt: new Date().toISOString(), finishedAt: null, fixes: [], rounds: 0, passed: null };
  await store.putRecipe(rec);
  // The recipe as the session left it; a later version means the cook edited it, and their edits win.
  const state: ReviewState = { recipeId: r.recipeId, sessionId: r.sessionId, baseVersion: rec.ledger.version, round: 0, maxRounds: config.reviewMaxRounds, passed: false, done: false };
  if (config.reviewStateMachineArn) {
    sfn ??= new SFNClient({ region: config.awsRegion });
    try {
      await sfn.send(new StartExecutionCommand({ stateMachineArn: config.reviewStateMachineArn, name: r.sessionId.slice(0, 80), input: JSON.stringify(state) }));
    } catch (e) {
      if (!String(e).includes("ExecutionAlreadyExists")) {
        log("review_start_failed", { session: r.sessionId, error: String(e).slice(0, 300) });
        await markFailed(r.recipeId, r.sessionId);
      }
    }
    return "started";
  }
  void runHere(state);
  return "started";
}

/** The same stages as the state machine, one after another, in this process. */
export async function runHere(state: ReviewState) {
  const { store, media } = getApp();
  const deps = { files: media, store, log };
  try {
    let s = state;
    while (!s.done) s = await reviewRound(s, deps);
    await applyReview(s, deps);
  } catch (e) {
    log("review_failed", { session: state.sessionId, error: String(e).slice(0, 300) });
    await markFailed(state.recipeId, state.sessionId);
  }
}

async function markFailed(recipeId: string, sessionId: string) {
  const { store } = getApp();
  const rec = await store.getRecipe(recipeId).catch(() => null);
  if (!rec || rec.review?.sessionId !== sessionId) return;
  rec.review = { ...rec.review, status: "failed", finishedAt: new Date().toISOString() };
  await store.putRecipe(rec).catch(() => undefined);
}
