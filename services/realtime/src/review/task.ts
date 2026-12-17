/**
 * Entry point for one review stage as a Step Functions task (a Fargate task
 * started with a task token). The state machine passes the review state and
 * the token in the environment; the result goes back with SendTaskSuccess.
 *
 *   bun src/review/task.ts round|apply
 */
import { SendTaskFailureCommand, SendTaskHeartbeatCommand, SendTaskSuccessCommand, SFNClient } from "@aws-sdk/client-sfn";
import { getApp } from "../app/context";
import { config } from "../config";
import { log } from "../metrics";
import { applyReview, reviewRound } from "./stages";
import type { ReviewState } from "./work";

const stage = process.argv[2];
const token = process.env.TASK_TOKEN;
const state = JSON.parse(process.env.REVIEW_STATE ?? "null") as ReviewState | null;
if ((stage !== "round" && stage !== "apply") || !token || !state) throw new Error("usage: TASK_TOKEN=… REVIEW_STATE=… bun src/review/task.ts round|apply");

const sfn = new SFNClient({ region: config.awsRegion });
// Tell the state machine this task is still alive during a long investigation.
const beat = setInterval(() => void sfn.send(new SendTaskHeartbeatCommand({ taskToken: token })).catch(() => undefined), 60_000);
const { store, media } = getApp();
const deps = { files: media, store, log };
try {
  const out = stage === "round" ? await reviewRound(state, deps) : { ...state, ...(await applyReview(state, deps)) };
  await sfn.send(new SendTaskSuccessCommand({ taskToken: token, output: JSON.stringify(out) }));
} catch (e) {
  log("review_task_failed", { stage, session: state.sessionId, error: String(e).slice(0, 300) });
  await sfn.send(new SendTaskFailureCommand({ taskToken: token, error: "ReviewFailed", cause: String(e).slice(0, 250) }));
  process.exitCode = 1;
} finally {
  clearInterval(beat);
}
