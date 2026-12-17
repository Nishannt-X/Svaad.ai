#!/usr/bin/env bun
import * as cdk from "aws-cdk-lib";
import { SvaadStack } from "../lib/svaad-stack";

const app = new cdk.App();
const stage = app.node.tryGetContext("stage") ?? process.env.STAGE ?? "dev";
new SvaadStack(app, `Svaad-${stage}`, {
  // Environment-agnostic by default (no account lookups); region from CDK_DEFAULT_REGION.
  env: process.env.CDK_DEPLOY_ACCOUNT ? { account: process.env.CDK_DEPLOY_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? "us-east-1" } : undefined,
  stage,
  webOrigins: (app.node.tryGetContext("webOrigins") ?? process.env.WEB_ORIGINS ?? "http://localhost:3000").split(","),
  turnModel: process.env.TURN_MODEL ?? "moonshotai.kimi-k2.5",
  scribeModel: process.env.SCRIBE_MODEL ?? "moonshotai.kimi-k2.5",
  visionModel: process.env.VISION_MODEL ?? "us.amazon.nova-2-lite-v1:0",
  tags: { project: "svaad", stage },
});
