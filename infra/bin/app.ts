#!/usr/bin/env bun
import * as cdk from "aws-cdk-lib";
import { SvaadStack } from "../lib/svaad-stack";

const app = new cdk.App();
const stage = app.node.tryGetContext("stage") ?? process.env.STAGE ?? "dev";
new SvaadStack(app, `Svaad-${stage}`, {
  // Sydney is the only region the account's organisation policy allows.
  env: { account: process.env.CDK_DEPLOY_ACCOUNT ?? process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEPLOY_REGION ?? "ap-southeast-2" },
  stage,
  webOrigins: (app.node.tryGetContext("webOrigins") ?? process.env.WEB_ORIGINS ?? "http://localhost:3000").split(","),
  turnModel: process.env.TURN_MODEL ?? "moonshotai.kimi-k2.5",
  guideModel: process.env.GUIDE_MODEL ?? "moonshotai.kimi-k2.5",
  guideVisionModel: process.env.GUIDE_VISION_MODEL ?? "moonshotai.kimi-k2.5",
  guideTimeoutMs: process.env.GUIDE_TIMEOUT_MS ?? "12000",
  scribeModel: process.env.SCRIBE_MODEL ?? "moonshotai.kimi-k2.5",
  visionModel: process.env.VISION_MODEL ?? "moonshotai.kimi-k2.5",
  tags: { project: "svaad", stage },
});
