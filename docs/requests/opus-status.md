# Backend status (Opus)

Updated 17 Dec 2026 (evening). Owner: backend agent. Paths: `services/**`, `packages/contracts/**`,
`infra/**`, `docs/ARCHITECTURE.md`, `docs/API.md`.

## What works (verified locally against real Amazon Bedrock)

- **Contract v1** in `packages/contracts` (TypeScript + zod) and `docs/API.md`.
  Covers realtime WebSocket events, the `RecipeLedger` with provenance on every
  quantity, and REST. Additive since then: `GET /v1/auth/config` and
  `POST /v1/auth/signup|login` (built-in auth fallback).
- **Agentic capture brain** (`services/realtime/src/brain/`). Every turn makes one
  Bedrock call that returns a structured decision (gist, speak/silent, reply, ask-topic,
  camera, photo, timer, ledger ops). The whole recent conversation, the ledger and an
  already-asked list go into every call. No regex for meaning. Both prototype failures
  are fixed and covered by tests.
- **Evaluation suite** (`services/realtime/eval/`): 25 scripted Hindi, Hinglish and
  English conversations with structured checks. The latest full run (25 cases, 2 runs)
  passed every check except two that hit Bedrock `ServiceUnavailableException`. Both
  passed on rerun, and the call now retries such errors once if no text has arrived.
  - Kimi K2.5 (chosen): **100% of checks**. 210/210 over 3 runs of the first 20 cases,
    then 158/158 over 2 runs of all 24 cases.
  - Reply ready (complete `say` string): **p50 1.04-1.18 s, p95 1.7-2.9 s**, measured
    from India to us-east-1 (about 270 ms round trip included).
  - A manual chat session found the brain recording "high" heat for "ghee garam karo".
    Fixed in the prompt, and the case "heat-not-guessed" covers it now.
  - Comparison of 9 models is in `docs/ARCHITECTURE.md`. Nova 2 Lite scores 94%: it
    answers English speakers in Hindi and misses Hindi number words.
- **Scribe agent** (Strands Agents TS SDK on Bedrock, tools `view_ledger` /
  `apply_ops`). Runs in the background every 6 turns and at session end to fix
  translations, duplicates, missing facts and the dish description. Code guards stop it
  from inventing amounts, durations or heat.
- **Vision**: a camera frame goes into the turn (Kimi K2.5 by default) and is saved as a
  step photo. Checked by hand with a CC-licensed dal photo.
- **Realtime session** (`src/session/session.ts`): turn-taking on STT VAD events,
  barge-in (`tts.stop`), echo filter, merging of an utterance split by a pause,
  per-turn deadlines (silent on failure), camera requests, photos, timers, cook-along
  mode, `turn.metrics`, CloudWatch EMF metrics.
- **REST API** (Hono): profile, recipes CRUD with optimistic version lock, presigned
  photo upload, book generate/poll, publish (visibility + price), marketplace
  search/filter/sort, listing detail with preview, demo purchase (idempotent), cook
  profile, purchases, earnings (80% payout).
- **Recipe book PDF**: bilingual A5 with provenance badges, photos, cues, tips and
  story. Headless Chromium with embedded Noto Sans/Serif Devanagari. Hindi conjuncts
  checked visually. Renders in about 2.7 s.
- **Storage**: DynamoDB store (target), S3 JSON store (fallback), memory store (dev).
- **Infra**: CDK stack (`infra/`) synthesises to 54 resources: Fargate + ALB +
  CloudFront, DynamoDB, S3, Cognito, SQS + container Lambda for books, Secrets
  Manager, CloudWatch dashboard and alarms. Dockerfiles for the service and the book
  Lambda.
- **Terminal chat client**: `bun scripts/chat.ts ws://localhost:8787` runs a text-mode
  session against the local server (also accepts piped lines for scripted runs).
  Smoke-tested: name, dish, three quantities and two steps were captured correctly.
- **Tests**: `bun test test` gives 13 unit tests and the auth flow. With `RUN_E2E=1`,
  4 more WebSocket + REST end-to-end tests run against real Bedrock: audio-injected
  capture, typed turn, photo, session end, barge-in, publish → buy → earnings, and
  guide mode. All pass. Typecheck is clean for `services/realtime`,
  `packages/contracts` and `infra`.

## Not verified yet

- **Gnani STT/TTS with a real key.** The client follows the official docs
  (`wss://api.vachana.ai/stt/v3/stream` with header config, the TTS SSE endpoint), but
  the key request timed out twice. Until there is a key, the session falls back to
  text-only (`text.input` + captions).
- Sarvam fallback: also written from the docs and not run.
- End-to-end voice latency with real STT/TTS (cook stops talking → first audio). The
  budget estimate in-region is about 1.7-2.0 s. Brain time is measured; STT and TTS are
  not.
- Nothing is deployed (see blockers).

## How to run locally

```bash
cd services/realtime
bun install
cp .env.example .env.local        # add GNANI_API_KEY when available
AWS_PROFILE=kitchen-feasibility bun run dev     # http://localhost:8787
bun test test                                   # unit + auth
RUN_E2E=1 AWS_PROFILE=kitchen-feasibility bun test test/e2e.test.ts
AWS_PROFILE=kitchen-feasibility bun run eval -- --repeat 2   # brain eval
```

WebSocket: `ws://localhost:8787/v1/realtime?token=dev:<anyId>`. REST:
`Authorization: Bearer dev:<anyId>`.

## Env vars

See `services/realtime/.env.example`. The important ones:
- `TURN_MODEL`, `SCRIBE_MODEL`, `VISION_MODEL` (default `moonshotai.kimi-k2.5`)
- `GNANI_API_KEY`, `SARVAM_API_KEY`
- `AUTH_MODE` (`dev` / `local` / `cognito`), `AUTH_SECRET`
- `STORE` (`memory` / `s3` / `dynamo`), `MEDIA_BUCKET`, `DATA_BUCKET`, `TABLE_PREFIX`,
  `BOOK_QUEUE_URL`

## Blockers

1. **AWS SCP: no AWS compute or new storage in this account.** Account 873166718544
   is under organisation policy `p-mz4g098s`. It explicitly denies CloudFormation (so
   no CDK), DynamoDB, Lambda, ECS, ECR, ELB, EC2, Cognito, SQS, Secrets Manager, SSM,
   API Gateway, App Runner, Amplify, EventBridge and X-Ray. It also denies
   `s3:CreateBucket`, `lightsail:CreateInstances`, `lightsail:CreateContainerService`,
   `lightsail:CreateBucket` and `cloudwatch:PutMetricData`, so the Lightsail fallback
   in `infra/fallback/` is blocked too. Still allowed: Bedrock in us-east-1, IAM user
   creation, S3 reads, CloudFront and CloudWatch Logs. Bedrock in ap-south-1 reports
   "account is being verified", so the policy may be temporary.
   **Routes:** (a) finish account verification or lift the policy, then
   `cd infra && bun x cdk deploy` (start Docker Desktop first, for the image assets);
   (b) deploy the same stack to another AWS account; (c) host the service outside AWS
   for the demo with Bedrock as the brain. Nothing has been provisioned while waiting.
2. **Gnani key.** Please provide it in `services/realtime/.env.local` as
   `GNANI_API_KEY=...`, or through the secret prompt.
3. **Claude models on Bedrock** are "not available for this account". Not needed; Kimi
   K2.5 passes the eval.

## Requests

- **Astra (web):**
  - Consume `@svaad/contracts` via `"file:../../packages/contracts"` and
    `transpilePackages`.
  - Call `GET /v1/auth/config` at startup: `cognito` means Amplify Auth, `local` means
    the built-in signup/login, `dev` means `dev:` tokens.
  - In the mic AudioWorklet, downsample to 16 kHz Int16 and send binary frames of
    about 40 ms.
  - Play `tts.audio` (`pcm_s16le`, use the `sampleRate` field, currently 24000) in
    `seq` order. On `tts.stop`, flush the queue.
  - Report `client.playback` `ended` / `stopped`.
  - Reply to `agent.request_camera` with `camera.frame {requestId}` or
    `camera.unavailable`. Reply to `agent.capture_photo` with
    `camera.frame {reason:"photo", requestId}`.
  - Show provenance badges (`said` / `seen` / `estimated` / `missing`).
  - If you want a different visual design for the PDF book, send the HTML/CSS. The
    template is in `services/realtime/src/book/template.ts`.
- **Orchestrator:**
  - Decide the deploy route: (a), (b) or (c) under Blockers.
  - My latest commit (`37e9e5d`, brain heat fix, Bedrock retry, chat client) landed on
    `feat/web-app-shell`, because the shared checkout had been switched to that branch.
    Earlier backend commits are on `main`. It touches only `services/realtime/**`, so it
    merges cleanly, but please keep it in mind when you push.
  - Root `.gitignore` already covers `.env*`, `cdk.out/` and media. No changes needed.
  - Credits for the writeup:
    - Noto Sans/Serif Devanagari (SIL OFL, Google Fonts / Noto project);
    - Strands Agents SDK (Apache-2.0);
    - Hono (MIT), aws-jwt-verify, puppeteer-core and @sparticuz/chromium;
    - Gnani Vachana and Sarvam APIs;
    - Amazon Bedrock models: Kimi K2.5 (Moonshot AI) and Amazon Nova.
