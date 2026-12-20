# Svaad.ai architecture

Owner: backend agent (Opus). Last updated 17 Dec 2026. API details: [`API.md`](API.md).
Code: `services/realtime` (service), `packages/contracts` (shared types), `infra` (CDK).

## Overview

```mermaid
flowchart LR
  subgraph Browser["Web app (Next.js on AWS Amplify)"]
    MIC[Mic 16 kHz PCM] --> WS
    CAM[Camera frames] --> WS
    WS((WebSocket))
    REST((REST))
  end
  WS -- wss --> CF[Amazon CloudFront]
  REST -- https --> CF
  CF --> ALB[Application Load Balancer] --> SVC

  subgraph SVC["Realtime service (Bun, ECS Fargate)"]
    SESS[Session: turn-taking, barge-in, echo filter, deadlines]
    BRAIN[Capture / guide brain]
    SCRIBE[Scribe agent, Strands Agents]
    API[REST API, Hono]
  end

  SESS <-- stream --> GNANI[Gnani STT/TTS\nSarvam fallback]
  BRAIN -- ConverseStream --> BR[Amazon Bedrock\nKimi K2.5 turn, scribe, vision]
  SCRIBE -- Converse + tools --> BR
  API --> DDB[(Amazon DynamoDB)]
  SESS --> DDB
  SESS --> S3[(Amazon S3\nphotos, books)]
  API -- presigned URLs --> S3
  API --> SQS[Amazon SQS] --> LBD[AWS Lambda\nChromium PDF] --> S3
  API -. verify ID tokens .-> COG[Amazon Cognito]
  SVC -. EMF metrics, logs .-> CW[Amazon CloudWatch]
```

## The brain

The original prototype used rules and regex to parse meaning. It asked a cook for her
name again after she declined, and greeted her as "Maggi banana sikhaunga ji". The new
brain is an LLM-driven dialogue manager.

**Every turn** (a final transcript, a camera frame, or an event such as "timer done")
calls Amazon Bedrock once with:

- a static system prompt (persona, rules, provenance policy, op formats, three short
  examples), which is cacheable;
- the current recipe ledger, compacted, with ids;
- the list of questions already asked ("never ask again");
- the last 24 conversation lines;
- what she just said, plus a reply-language hint for that utterance.

The model returns **one JSON decision**, with its keys in a fixed order:
`action` (speak/silent), `say`, `heard` (gist), `lang`, `intent`, `asks`, `camera`,
`photo`, `timer`, `ops[]`, `end_session`. Because `say` comes early, the session starts
TTS as soon as that string is complete. The ledger operations stream in after it
without delaying speech. Each op is validated on its own (zod), so one bad op does not
lose the rest.

**Ledger operations** (`services/realtime/src/brain/ledger-ops.ts`) are applied by
deterministic code that handles ids, de-duplication by name, ordering and provenance
rules. For example, `said` without an amount or her words becomes `missing`. The code
also keeps one open question per missing quantity. Nothing in code interprets her
words.

**Policy guards** in code back up the prompt:
- If she was asked her name and two turns pass without one, she is treated as anonymous,
  so the name is never asked again.
- Echo filter: a transcript is dropped when most of its words match what Svaad just said.
- The scribe cannot change the cook's identity. It also cannot add an amount or a
  duration unless that text appears in her transcript, or add a heat level she did not
  give.

**Scribe** (`brain/scribe.ts`): a Strands Agents agent on Bedrock with two tools,
`view_ledger` and `apply_ops`. It runs in the background every 6 turns and once at
session end. It fills translations, merges duplicates, adds facts the fast turn missed,
links ingredients to steps and writes the dish description. It edits only through the
same ops, so every provenance rule still applies.

**Cook-along brain** (`brain/guide.ts`): it is given the whole saved recipe and teaches
it one step at a time in the cook's words. It moves between steps (`goto`), sets timers
from step durations, asks for the camera to check a sensory cue, and answers doubts
from the recipe only.

**Kitchen sense** (`packages/contracts/src/kitchen-sense.ts`, wrapped by
`brain/kitchen-sense.ts`): deterministic rules that catch facts that do not make
kitchen sense, such as 3 kg of salt for 4, a cup of hing, deep frying for an hour, 40
cooker whistles, dried rajma that is never boiled hard, a meat step with no time or sign
of done, or leftover rice kept warm for hours. All thresholds sit in one `LIMITS` table.
They are conservative and judge the low end of an amount's gram range, so a slip of the
tongue trips them and a generous cook does not. A check never changes an amount. It
becomes an open question with a stable `ks_` id. After every live ledger change, a new
`ask` check is added once and noted in the strip (`agent.note` kind `check`). The
existing quiet-moment flow then asks it, never over speech and never twice. At session
end the full set runs: the rules that judge what is missing, plus one cheap model pass
(`SCRIBE_MODEL`) that may only add questions; any doubt containing a number is dropped.
The results are stored for the review page, which also runs the same pure checker in
the browser, so demo and sample books get it too. None of the 19 sample books raises a
doubt.

**Amazon Bedrock Guardrails** (`infra` `CfnGuardrail` + `CfnGuardrailVersion`): content
filters (hate, insults, sexual, misconduct at medium; violence at low so that "chop" and
"kill the flame" pass; prompt attack on input only), a denied topic for medical diagnosis
or treatment advice (nutrition is general information only), and phone, email and
address masked in output only. A cook's own name is fine. The realtime service gets
`GUARDRAIL_ID` and `GUARDRAIL_VERSION`; empty means off, as in local dev and tests.
Capture and cook-along turns that carry the person's words send `guardrailConfig`
(`streamProcessingMode: async`, so speech still starts at once, with trace disabled) on
ConverseStream. Only her words go in a `guardContent` block, so the recipe and history
in the prompt are never read as an attack. If a model refuses a guardrail on
ConverseStream, the service remembers that and checks her words with `ApplyGuardrail`
instead, since it works with any model. An intervention never crashes a turn: Svaad
says "माफ़ कीजिए, इस बारे में मैं मदद नहीं कर सकती; चलिए रेसिपी पर लौटते हैं।" and the
session continues. Marketplace publish runs `ApplyGuardrail` (source `OUTPUT`) on the
public title and description. The review task and the book renderer make no guarded
calls, so they get neither the env nor `bedrock:ApplyGuardrail`.

**Cook memory** (`src/memory/`): durable facts about each cook (who she cooks for,
her diet, habits, what her katori holds) kept across sessions. One interface, two
backends: Amazon Bedrock AgentCore Memory when `MEMORY_ID` is set (one event per fact
under actor = the cook, session `cook-facts`; the CDK stack creates the memory and
grants `CreateEvent`, `ListEvents`, `DeleteEvent`), and the app store otherwise
(`mem#{userId}` in the users table, `memory/{userId}.json` in the S3 store, the
local file in dev). At session start the facts go into the turn prompt as "WHAT YOU
KNOW ABOUT THIS COOK", with rules to suggest and never fill an amount; at session
end one scribe call proposes new facts, each of which must quote her transcript.
Events expire after 365 days (the CloudFormation maximum), so the service writes a
fact older than 300 days again when it reads it.

**Measuring her vessel** (`src/memory/measure.ts`): the vision model only reports
the vessel's rim, base and depth as multiples of a reference object beside it (₹10
coin 27 mm, ₹5 23–25 mm, ₹2 23 mm, per the 2019 coin notification G.S.R. 184(E);
an ID-1 card 85.60 mm per ISO/IEC 7810). Code turns that into millimetres and a
volume (spherical cap or truncated cone for a katori, cylinder or cone for a glass,
half-ellipsoid for a spoon bowl), as a range of ±20/30/40% by the model's confidence.
No reference object, no measurement. Her measures replace the generic katori, glass,
cup and chammach ranges in nutrition.

**Vision**: when she shows the camera, the frame goes into the same turn call as an
image (Kimi K2.5 by default, `VISION_MODEL`). The model can then mark quantities as
`seen` or add sensory cues. On a CC-licensed dal photo, Nova 2 Lite answered in 3.6 s
with a shallow description; Kimi K2.5 took 4.8 s and named the tadka, the consistency
and the garnish correctly, so Kimi is the default.

### Model choice (measured 17 Dec 2026, us-east-1, from a laptop in India)

The eval suite has 20 scripted conversations and 70 structured checks. They include
both prototype failures, a declined name in English and Roman Hinglish, a dish declared
while answering something else, vague quantities asked once, "itna" → camera,
corrections, visual cues, silence while she thinks aloud or talks to family, timers,
servings with preparation, a family story, wrap-up, and a full 8-turn Maggi session.

| Model (Bedrock) | Check pass | Case pass | Reply ready p50 / p95 | Notes |
|---|---|---|---|---|
| **moonshotai.kimi-k2.5** | **100%** (210/210, 3 runs) | **100%** | 1175 / 1699 ms | chosen turn + scribe model |
| mistral.mistral-large-3 | 97.6% (3 runs) | 92% | 1147 / 2406 ms | fails "talking to family → silent" |
| qwen.qwen3-next-80b-a3b | 97.1% | 90% | 1495 / 2885 ms | |
| zai.glm-4.7 | 95.7% | 85% | 1233 / 2406 ms | |
| us.amazon.nova-2-lite | 94.3% | 80% | 953 / 2155 ms | replies in Hindi to English speakers; misses Hindi number words |
| amazon.nova-pro | 92.9% | 75% | 1268 / 2572 ms | same language issue; invents durations as scribe |
| openai.gpt-oss-120b | 68.4% | 50% | 2737 / 4332 ms | |
| Claude Haiku/Sonnet/Opus 5.x | n/a | n/a | n/a | "not available for this account" |

"Reply ready" means the time from the request to a complete `say` string, measured on a
laptop with about 270 ms round trip to us-east-1. Inside the region the network share
drops to about 1 ms. Reports are written to `services/realtime/eval/reports/` (gitignored).
Re-run with `bun run eval -- --model <id> --repeat 3`.

The suite has since grown to 25 cases (English quantities, dish corrections, answering
her question, an interruption, and "heat is never guessed"). Kimi K2.5 passes every
check over 2 runs; the only failures seen were two Bedrock `ServiceUnavailableException`
responses, which `streamJson` now retries once when no text has arrived yet.

Tried and rejected: putting `say` first in the JSON so speech starts earlier. It saved
about 60 ms and dropped the pass rate to 98.1%, because the model commits to a reply
before it has worked out what she said.

Manual testing: `bun scripts/chat.ts ws://localhost:8787` opens a text-mode session
against the running server, prints each reply with the ledger changes, and accepts
piped input for scripted runs.

## Realtime voice loop

`services/realtime/src/session/session.ts`, one instance per WebSocket.

1. The browser streams 16 kHz PCM. The service re-frames it into 1024-byte frames for
   Gnani Prisma v3.0 (`wss://api.vachana.ai/stt/v3/stream`, Hindi + English code-mix,
   cooking key-terms, 350 ms of minimum VAD silence by default).
2. During recipe recording, `speech_start` aborts TTS and sends `tts.stop` as soon as
   the provider detects speech. `processing` marks the end of speech. The session
   waits for the final transcript and targets 800 ms of quiet, counting the silence
   the provider already waited through. If a final arrives without `processing`
   and no older endpoint is awaiting it, the session starts the full 800 ms
   quiet period from that final. Cook Along keeps its 350 ms barge-in grace period.
3. The echo filter runs before `stt.final`. Recipe recording combines nearby transcripts
   before processing the cook's words. If the interruption has words, the next turn
   considers any unfinished question alongside them and saves the new recipe details.
   If the interruption has no usable words, the session estimates which sentence was
   playing and resumes from there using the original reply.
4. The `say` string is sent as `agent.say` right away and streams through Gnani Timbre
   v3.0 TTS (WebSocket with SSE fallback, raw PCM 24 kHz) as `tts.audio` chunks.
   A sentence can emit both stream and request completion events. The client ignores
   completions before the next sentence starts and rejects empty audio after a start
   so the fallback can speak that sentence. Speaking ends on
   `client.playback ended`, or after the audio duration as a fallback.
5. Ledger changes go out as `ledger.update` (the full ledger, with presigned photo
   URLs). A camera request becomes `agent.request_camera`, and the next `camera.frame`
   goes into a vision turn and is saved as a step photo. A timer becomes `timer.set`.
6. Deadlines: every Bedrock call has a 9 s cap (`TURN_TIMEOUT_MS`). A failed or
   malformed turn stays silent and sends a retryable `error`, so it never hangs or
   speaks nonsense.
7. Per-turn latency goes to the client (`turn.metrics`) and to CloudWatch through
   Embedded Metric Format log lines: `TotalMs`, `SayReadyMs`, `LlmMs`, `TtsFirstAudioMs`,
   barge-ins and op errors.

Providers sit behind `SttProvider` / `TtsProvider`. Sarvam (`saaras:v4` realtime STT,
`bulbul:v4-flash` TTS) is the fallback. TTS falls through the chain if Gnani errors
before producing audio. Without speech keys the session runs text-only, using
`text.input` and captions.

For a new cook with no profile or saved context, Svaad asks how to address them
without waiting for a model response. Returning cooks get a contextual greeting.

Once all pending transcripts arrive, Bedrock can start during the remaining quiet
interval. Audio and recipe changes wait for quiet. A continuation cancels uncommitted
work and the next request includes both parts, so a correction can cost another call.
The same model, recipe context and guardrails apply throughout. CloudWatch records
`FinalToTurnMs`, `FinalToFirstAudioMs` and `FinalToFullAudioMs` from transcript receipt
to model dispatch, first audio and completed synthesis. These server timings exclude
speech recognition, network delivery to the browser and device playback.

The capture session asks about a missing or unclear amount after about 8 seconds of
quiet (`CLARIFY_ASK_MS`). When the cook finishes, the call stays open and Svaad asks what
is still missing aloud, one question at a time: how meat or eggs are known to be done,
amounts, when unused ingredients go in, and how a cooking step ends. A question the reply
does not settle is asked once more, and a declined one is never repeated. The call ends
when nothing is open, after two questions without a reply, or after 3 minutes. **Finish
now** ends it immediately. Unanswered details stay open in the notebook, and Svaad asks
them again if the cook continues the recording.

## Data

| Entity | DynamoDB table (key) | GSIs |
|---|---|---|
| users | `userId` | |
| recipes | `recipeId` | `byOwner` (ownerId, updatedAt) |
| sessions | `sessionId` | `byRecipe` (recipeId, startedAt) |
| listings | `listingId` | `byCook` (cookId, publishedAt), `byVisibility` (visibility, publishedAt) |
| purchases | `buyerId` + `listingId` | `byCook` (cookId, purchasedAt) |

A recipe item embeds its whole ledger (a few KB; photos are S3 keys). S3 holds
`recipes/{id}/photos/*.jpg` and `recipes/{id}/book/{version}-{lang}.{pdf,html}`. All
objects are private and reached through presigned URLs.

Store backends behind one interface: `dynamo` (target), `s3` (JSON records with index
keys, single instance, used while DynamoDB is denied), and `memory` (local dev,
persisted to `.data/store.json`).

## Recipe book

`src/book/template.ts` renders bilingual HTML (A5, Hindi and English side by side,
provenance badges such as "अंदाज़ से / approx.", step photos, cues, tips, the family
story). Noto Sans and Noto Serif Devanagari (SIL OFL) are embedded as data URLs, so
Chromium shapes conjuncts and matras correctly without system fonts. Headless Chromium
(puppeteer-core) prints the PDF. When deployed, the API queues an SQS job and a
container Lambda (`Dockerfile.book`, `@sparticuz/chromium`) renders it. Locally, and in
the fallback host, it renders in-process.

## Why these AWS pieces

- **ECS Fargate + ALB** for the realtime service: long-lived WebSockets with
  per-session state, audio streaming and outbound streams to Bedrock and Gnani. API
  Gateway WebSocket + Lambda would be one invocation per audio frame with external
  state, which is slow and complex. App Runner does not support WebSockets.
- **CloudFront** in front: HTTPS/WSS on a `*.cloudfront.net` domain without buying one,
  and edge locations in India.
- **DynamoDB** on-demand: key-value access patterns, zero ops.
- **SQS + Lambda** for books: PDF rendering is bursty, CPU-heavy and slow (2-3 s), so
  it is kept off the realtime box with retries and a DLQ.
- **Bedrock Guardrails**: one managed policy for what reaches the cook and the
  marketplace, without our own moderation code.
- **Cognito** for auth, **Secrets Manager** for speech keys, **CloudWatch** for
  dashboards and alarms.
- **No Redis or Kafka.** Session state lives in the process that owns the socket, ALB
  stickiness keeps a session on one task, and there is no fan-out or cross-session
  stream to justify a broker. SQS covers the one async job.

## Environments

- **Local**: `cd services/realtime && bun run dev`. Uses real Bedrock with your AWS
  profile, real Gnani if `GNANI_API_KEY` is set, the memory store and local media. See
  `.env.example`.
- **AWS (target)**: `cd infra && bun x cdk deploy`. The stack synthesises (54
  resources). Deploying needs CloudFormation.

## Blockers (17 Dec)

Account 873166718544 is under an organisation service control policy
(`p-mz4g098s`). It explicitly denies CloudFormation, DynamoDB, Lambda, ECS, ECR, ELB,
EC2, Cognito, SQS, Secrets Manager, SSM, API Gateway, App Runner, Amplify, EventBridge
and X-Ray. Allowed: Bedrock (us-east-1), S3, CloudFront, IAM, CloudWatch and Logs, and
Lightsail. Bedrock in ap-south-1 reports "account is being verified", so this may lift.
Later probing found that the policy also denies `s3:CreateBucket`,
`lightsail:CreateInstances`, `lightsail:CreateContainerService`,
`lightsail:CreateBucket` and `cloudwatch:PutMetricData`. That means there is no AWS
compute or new storage available in this account at the moment. The fallback
deployment in `infra/fallback/` (S3 store, built-in auth, Lightsail, CloudFront,
Bedrock through an IAM user) is blocked as well and stays as a reference only.

What does work today: Bedrock in us-east-1 (all brain, scribe and vision calls), IAM
user creation, and CloudWatch Logs. Metrics use the Embedded Metric Format, written as
log lines, so they still reach CloudWatch through Logs once the service runs on AWS.

Routes, in order of preference: (a) the account verification completes or the policy is
lifted, then `cd infra && bun x cdk deploy`; (b) deploy the same CDK stack to a
different AWS account; (c) host the service outside AWS for the demo, keeping Bedrock as
the brain, and deploy to AWS as soon as (a) or (b) is possible.

## From cook-along back to the recipe

A learner can flag a step or send a reaction. The voice guide can also flag a question the recipe leaves unanswered. The store keeps a per-recipe author hash for duplicate checks and rate limiting. A deterministic digest groups reports and optional Bedrock wording combines similar questions. Owner review saves answers with the recipe. On resumed capture, specific unresolved themes can be asked once during a quiet moment. General free-text questions stay on the review page.

## Fridge discovery

The [fridge scanner](FRIDGE.md) sends temporary JPEGs to Bedrock. The service validates compact bilingual rows and the browser holds uncertain items for confirmation. The shared matcher compares the resulting pantry against accessible recipes and marketplace previews. Only summaries leave the server for locked recipes.

Missing ingredients can be ordered on [Swiggy Instamart](INSTAMART.md). The service links the cook's Swiggy account (OAuth 2.1 + PKCE, tokens sealed in the store) and calls Swiggy's Instamart MCP server (`src/instamart/`) as a fixed sequence: search, cart, checkout, payment. It never runs an agent loop, so an order is placed only when she taps a payment method. `INSTAMART_MODE=demo` swaps in a simulated store.
