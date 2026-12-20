<p align="center"><b>🌐 Live app:</b> <a href="https://d2bvw9z98x50on.cloudfront.net/">d2bvw9z98x50on.cloudfront.net</a> &nbsp;·&nbsp; runs on AWS (Sydney), with live Gnani speech and Amazon Bedrock</p>

<div align="center">

<img src="apps/web/public/art/kitchen.webp" alt="Svaad.ai: a home kitchen, where the recipe lives" width="100%">

<h1>Svaad.ai</h1>

<h3>Dadi's recipes, in her own words.</h3>

<a href="#-a-session-minute-by-minute"><img alt="See a session" src="https://img.shields.io/badge/▶_See_a_session-minute_by_minute-b43526?style=for-the-badge&labelColor=4f0e08"></a>
<a href="#-where-aws-sits"><img alt="AWS usage" src="https://img.shields.io/badge/☁_AWS-where_it_sits-e5a659?style=for-the-badge&labelColor=4f0e08"></a>
<a href="#-run-it-locally"><img alt="Run it" src="https://img.shields.io/badge/⚡_Run_it-demo_mode,_no_keys-333e2b?style=for-the-badge&labelColor=4f0e08"></a>

<br>

<img alt="Amazon Bedrock" src="https://img.shields.io/badge/Amazon_Bedrock-Kimi_K2.5-232f3e?style=flat-square&logo=amazonwebservices">
<img alt="Strands Agents" src="https://img.shields.io/badge/Strands_Agents-scribe-232f3e?style=flat-square&logo=amazonwebservices">
<img alt="AgentCore Memory" src="https://img.shields.io/badge/AgentCore-Memory-232f3e?style=flat-square&logo=amazonwebservices">
<img alt="Gnani" src="https://img.shields.io/badge/Gnani-Prisma_STT_·_Timbre_TTS-0b6b44?style=flat-square">
<img alt="Next.js" src="https://img.shields.io/badge/Next.js_16-React_19_·_Tailwind_4-111?style=flat-square&logo=nextdotjs">
<img alt="Bun" src="https://img.shields.io/badge/Bun-Hono-111?style=flat-square&logo=bun">
<img alt="Tests" src="https://img.shields.io/badge/tests-342_passing-0d7046?style=flat-square">

<sub>Built by a team of three for <b>WeMakeDevs x AWS WinterHacks</b> (17–20 Dec 2026) · <a href="#-how-it-works">How it works</a> · <a href="#-architecture">Architecture</a> · <a href="#-where-aws-sits">AWS usage</a> · <a href="#-team">Team</a> · <a href="#-data-and-credits">Credits</a></sub>

</div>

<br>

## 🍲 In one breath

A home cook, often a dadi or nani who has cooked for fifty years and never written a recipe down, **talks to Svaad
while she cooks**, in Hindi, Hinglish or English. Svaad listens, asks only what is missing, asks to see things on camera
when a look matters, and turns the session into a **bilingual recipe book** she can keep, share with family or sell.

| | |
|---|---|
| 🗣️ **It listens like a person.** | She talks while she cooks. Svaad keeps quiet while she thinks aloud or talks to family, and never asks for something she already said. |
| ❓ **It asks only what is missing.** | *"Itna matlab kitna?"* A vague amount is asked once, at a quiet moment, never over her speech. |
| 📷 **It looks when a look matters.** | *"Ek baari camera mein dikha dijiye."* Svaad asks to see the tadka or the consistency, reads it, and keeps the photo for that step. |
| 📖 **It writes her book.** | Hindi and English side by side, her own words, step photos, sensory cues, the family story, and an honest nutrition range. A PDF in one tap. |
| 🛒 **It lets her earn.** | She publishes privately, by link or to the marketplace, free or at a price. Buyers cook along with a voice guide that teaches **her** method. |
| 🧠 **It remembers her.** | Who she cooks for, her diet, how much her katori holds (measured on camera against a ₹10 coin). Every fact is listed and deletable. |

> [!NOTE]
> **Status, stated plainly.** The full flow runs today on AWS: live voice capture, the recipe book, the marketplace
> with demo purchases, and cook-along. **Purchases are demo transactions**, and **Swiggy Instamart runs in demo mode**
> until Swiggy approves Svaad (see [`docs/INSTAMART.md`](docs/INSTAMART.md)). The sample cooks, their stories and their
> books are fictional.

<br>

## 🔍 The problem

India's best recipes are not written anywhere. They live in the hands of home cooks who measure by *andaaz*: a fistful,
*itna sa*, "until the oil leaves the sides". When those cooks are gone, the recipe goes with them.

Writing it down is hard for exactly the people who hold it:

1. **They don't type, and they don't measure.** A form asking "quantity (g)" is useless to someone who has never used
   a measuring cup.
2. **Their knowledge is in their senses.** The colour of the onions, the sound of the tadka, the smell when it's done.
   A text box can't capture that.
3. **Their skill earns nothing.** Experienced home cooks have no easy way to be recognised for what they know, or to
   be paid for it.

Earlier voice prototypes failed on real speech. Asked her name, a cook said *"नाम की जरूरत नहीं है, मैं बस आज आपको…"*
("no need for a name, I'll just…"), and the bot said the name was unclear and asked again. Another greeted a cook as
*"मैगी बनाना सिखाऊँगा जी"*, because a regex took the first thing she said as her name. Svaad was built to fix exactly
that: **understand intent on every turn**, keep the whole conversation in mind, and never parse meaning with rules.

<br>

## 🎬 A session, minute by minute

A typical recording, in the cook's own words. *(Illustrative, shaped on the evaluation cases in
[`services/realtime/eval/cases.ts`](services/realtime/eval/cases.ts).)*

| # | What happens | Svaad does |
|:-:|---|---|
| 1 | *"Aaj main dal tadka banaungi."* | Svaad asks how to address her. She says a name isn't needed; Svaad never asks again. |
| 2 | *"Ek katori arhar dal, dho ke cooker mein daal do."* | Ingredient and step land in the recipe ledger. Amount marked **said**, in her words. |
| 3 | *"Namak apne hisaab se."* | Marked **missing**. Svaad keeps one open question for it and waits. |
| 4 | *"Teen seeti aane do."* | A step with a duration. Svaad offers a timer. |
| 5 | She stops to talk to her grandson. | Svaad stays **silent**. Family talk is not a turn. |
| 6 | *"Ghee itna daalo."* | *"Itna matlab kitna? Camera mein dikha dijiye."* She shows the spoon; the amount becomes **seen**, and the photo is kept for that step. |
| 7 | *"Jab tak jeera chatakne lage."* | Saved as a **sensory cue** for the step, in Hindi and English. |
| 8 | A quiet moment. | Svaad asks the salt question it was holding. Kitchen sense also asks, politely, about anything that doesn't add up (a cup of hing for four?). |
| 9 | *"Bas, ho gaya."* | Svaad asks what is still open, one question at a time, then ends the call. **Finish now** ends it immediately. |
| 10 | Review | Every amount shows where it came from. She fixes anything by voice. |
| 11 | Book | A bilingual A5 recipe book with her photos, cues, tips and story. One tap to PDF. |
| 12 | Publish | Private, by link, or on the marketplace, free or paid. |

**The rule that holds it together:** a quantity is never invented. Each one is **said**, **seen**, **estimated** or
**missing**, and the book shows which.

<br>

## 🧭 How it works

### The brain: one decision per turn

Every turn (a final transcript, a camera frame, or an event such as "timer done") is **one Amazon Bedrock call** that
returns **one JSON decision**: whether to speak, what to say, what she meant, whether to ask for the camera or take a
photo, a timer, and a list of **ledger operations**. Speech starts as soon as the `say` string is complete; the
operations stream in after it.

```mermaid
flowchart LR
    IN(["🎙️ Her words<br/>📷 a camera frame<br/>⏲️ an event"])
    subgraph Turn["One turn on Amazon Bedrock"]
        direction TB
        P["Prompt<br/>persona · rules · provenance policy<br/>current ledger · questions already asked<br/>last 24 lines · what she just said"]
        D["JSON decision<br/>action · say · heard · lang · intent<br/>asks · camera · photo · timer · ops[]"]
        P --> D
    end
    IN --> P
    D -- "say (streams first)" --> TTS["🗣️ Gnani Timbre<br/>speaks at once"]
    D -- "ops[] (validated one by one)" --> L[("📒 Recipe ledger<br/>deterministic code:<br/>ids · de-dup · provenance")]
    L --> UI["📱 Live notebook<br/>in the browser"]
    style Turn fill:#4f0e08,stroke:#e5a659,color:#fff9f2
```

The model never edits the recipe directly. Deterministic code applies each operation and enforces the provenance rules:
a `said` amount without her words becomes `missing`, and each missing amount gets exactly one open question.
**Policy guards** back up the prompt in code: a declined name is never asked again, and an echo filter drops anything
that is mostly Svaad's own voice.

### The agents around it

| Agent | When it runs | What it does |
|---|---|---|
| **Turn brain** | Every turn | Understands intent, speaks, and edits the ledger through operations. |
| **Scribe** (Strands Agents) | Every 6 turns, and at session end | Fills translations, merges duplicates, adds facts the fast turn missed, links ingredients to steps, writes the dish description. Uses only two tools, `view_ledger` and `apply_ops`, so every provenance rule still holds. |
| **Vision** | When she shows the camera | Reads the frame inside the same turn: marks amounts as `seen`, adds sensory cues, keeps the step photo. |
| **Kitchen sense** | After every ledger change, and at session end | Deterministic checks for things that don't make kitchen sense (3 kg of salt for four, 40 cooker whistles, meat with no sign of done). A check **never changes an amount**; it becomes a polite question asked at a quiet moment. |
| **Cook-along guide** | When a buyer cooks from a book | Teaches the saved recipe one step at a time in the cook's words, sets timers, checks a sensory cue on camera, and answers doubts from the recipe only. |
| **Cook memory** (AgentCore Memory) | Session start and end | Brings back what she said before, so Svaad suggests instead of re-asking. Each new fact must quote her transcript. |

### A recipe's life

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Recording: she starts talking
    state Recording {
        direction LR
        [*] --> Listening
        Listening --> Asking: amount missing, quiet moment
        Listening --> Camera: a look matters
        Camera --> Listening: seen + step photo
        Asking --> Listening: answered or declined (never re-asked)
    }
    Recording --> Closing: "bas, ho gaya"
    Closing --> Review: nothing open, or Finish now
    Review --> Book: bilingual book + PDF
    Book --> Published: private · link · marketplace
    Published --> CookAlong: a buyer cooks from it
    CookAlong --> Review: buyer questions grouped for the cook
    Book --> [*]
```

<br>

## 🏗 Architecture

```mermaid
flowchart TB
    subgraph Browser["📱 Phone or laptop browser"]
        direction LR
        MIC["Mic<br/>16 kHz PCM, 40 ms frames"]
        CAM["Camera frames"]
        APP["Next.js web app"]
    end

    CF["Amazon CloudFront<br/>HTTPS + WSS"]
    ALB["Application Load Balancer"]

    subgraph ECS["Amazon ECS on Fargate"]
        direction TB
        WEB["Web service<br/>Next.js standalone"]
        subgraph RT["Realtime service · Bun + Hono"]
            direction LR
            SESS["Session<br/>turn-taking · barge-in<br/>echo filter · deadlines"]
            BRAIN["Capture brain<br/>guide brain"]
            SCRIBE["Scribe<br/>Strands Agents"]
            API["REST API"]
        end
    end

    subgraph AWS["AWS services"]
        direction LR
        BR["Amazon Bedrock<br/>Kimi K2.5 · turn, scribe, vision"]
        GR["Bedrock Guardrails"]
        MEM["Bedrock AgentCore<br/>Memory"]
        DDB[("DynamoDB<br/>users · recipes · sessions<br/>listings · purchases")]
        S3[("S3<br/>photos · books")]
        COG["Cognito"]
        SQS["SQS"] --> LBD["Lambda<br/>headless Chromium PDF"]
        SFN["Step Functions<br/>after-session review"]
        SM["Secrets Manager"]
        CW["CloudWatch<br/>logs · EMF metrics · alarms"]
    end

    subgraph Ext["Partners"]
        direction LR
        GN["Gnani Prisma STT<br/>Gnani Timbre TTS"]
        SV["Sarvam<br/>speech fallback"]
        SW["Swiggy Instamart<br/>MCP server"]
    end

    MIC & CAM & APP --> CF --> ALB
    ALB -- "/v1/*" --> RT
    ALB -- "everything else" --> WEB
    SESS <--> GN
    SESS -.-> SV
    BRAIN -- ConverseStream --> BR
    BRAIN -.-> GR
    SCRIBE -- "Converse + tools" --> BR
    BRAIN <--> MEM
    API & SESS --> DDB
    API & SESS --> S3
    API --> SQS
    LBD --> S3
    API --> SFN
    API -.verify ID tokens.-> COG
    RT -.-> CW
    RT -.keys.-> SM
    API -.-> SW

    style BR fill:#232f3e,stroke:#ff9900,color:#fff
    style MEM fill:#232f3e,stroke:#ff9900,color:#fff
    style GR fill:#232f3e,stroke:#ff9900,color:#fff
    style GN fill:#0b6b44,stroke:#4fd18b,color:#fff
```

### One voice turn, end to end

```mermaid
sequenceDiagram
    autonumber
    participant C as 👵 Cook's browser
    participant S as Session
    participant G as Gnani Prisma
    participant B as Bedrock (turn brain)
    participant T as Gnani Timbre
    participant D as DynamoDB / S3

    C->>S: 16 kHz PCM frames
    S->>G: 1024-byte frames, Hindi + English code-mix
    G-->>S: speech_start · processing · final transcript
    Note over S: Wait for ~800 ms of quiet.<br/>If she keeps talking, merge the turns.
    S->>B: ledger + asked questions + last 24 lines + her words
    B-->>S: "say" (complete first)
    S->>T: first sentence, while the model writes the rest
    T-->>C: tts.audio chunks
    B-->>S: ops[], camera?, timer?
    S->>D: apply ops, save ledger
    S-->>C: ledger.update · agent.request_camera · timer.set
    C-->>S: she speaks over Svaad (barge-in)
    S-->>C: tts.stop, playback flushed
    Note over S: Every Bedrock call is capped at 9 s.<br/>A failed turn stays silent, never speaks nonsense.
```

Full details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the typed contract in
[`docs/API.md`](docs/API.md) / [`packages/contracts`](packages/contracts).

<br>

## ☁ Where AWS sits

Everything below is defined in one AWS CDK stack ([`infra/lib/svaad-stack.ts`](infra/lib/svaad-stack.ts)) and deployed
with [`infra/deploy.sh`](infra/deploy.sh), which ends with a post-deploy smoke test.

<table>
<tr><th width="24%">Service</th><th>What Svaad uses it for</th><th width="22%">Why this one</th></tr>
<tr><td><b>Amazon Bedrock</b></td><td>The brain: every capture turn, the scribe, vision on camera frames, the cook-along guide, kitchen sense's model pass, fridge photo recognition, and grouping buyer questions. Kimi K2.5 by default.</td><td>Chosen by measurement (see below), swappable per role by env var.</td></tr>
<tr><td><b>Strands Agents</b><br><sub>AWS open source</sub></td><td>The scribe agent, with two tools (<code>view_ledger</code>, <code>apply_ops</code>), runs in the background on Bedrock.</td><td>A tool-using agent that can only edit through the same validated operations.</td></tr>
<tr><td><b>Bedrock AgentCore Memory</b></td><td>Durable facts about each cook across sessions. One event per fact; listed and deletable on her profile.</td><td>Managed long-term memory per actor, no store of our own.</td></tr>
<tr><td><b>Bedrock Guardrails</b></td><td>Content filters, a denied topic for medical advice, and contact details masked in output. On live turns (async, so speech isn't delayed) and on marketplace publish.</td><td>One managed policy for what reaches the cook and the marketplace.</td></tr>
<tr><td><b>ECS on Fargate + ALB</b></td><td>The realtime service (long-lived WebSockets, per-session state, streams to Bedrock and Gnani) and the Next.js web app.</td><td>API Gateway WebSocket + Lambda would be one invocation per audio frame with external state.</td></tr>
<tr><td><b>CloudFront</b></td><td>HTTPS and WSS in front of both services on one domain.</td><td>Edge locations in India, no domain to buy.</td></tr>
<tr><td><b>DynamoDB</b></td><td>Users, recipes (each with its whole ledger), sessions, listings, purchases.</td><td>Key-value access, on-demand, zero ops.</td></tr>
<tr><td><b>S3</b></td><td>Step photos and rendered books, private, reached through presigned URLs.</td><td></td></tr>
<tr><td><b>SQS + Lambda</b></td><td>Recipe book PDFs: a container Lambda with headless Chromium and embedded Noto Devanagari fonts, so Hindi conjuncts shape correctly.</td><td>PDF rendering is bursty and CPU-heavy; kept off the realtime box, with retries and a DLQ.</td></tr>
<tr><td><b>Step Functions</b></td><td>The after-session review, run as Fargate tasks that report back with a task token.</td><td>Long, retryable work outside the live call.</td></tr>
<tr><td><b>Cognito</b></td><td>Sign-up, sign-in and email verification.</td><td></td></tr>
<tr><td><b>Secrets Manager</b></td><td>Speech provider keys, copied in by the deploy script through a temporary 0600 file, never the command line.</td><td></td></tr>
<tr><td><b>CloudWatch</b></td><td>Logs, a dashboard and alarms. Per-turn latency (<code>SayReadyMs</code>, <code>TtsFirstAudioMs</code>, <code>FinalToFirstAudioMs</code>, barge-ins, op errors) as Embedded Metric Format log lines.</td><td></td></tr>
</table>

### Choosing the model, by measurement

The eval suite ([`services/realtime/eval`](services/realtime/eval)) scripts real conversations: both prototype failures,
a declined name in English and Roman Hinglish, a dish declared while answering something else, *"itna"* → camera,
corrections, silence while she talks to family, timers, a family story, a full Maggi session. First run, 20 cases and
70 checks:

| Model (Bedrock) | Check pass | Case pass | Reply ready p50 / p95 |
|---|---|---|---|
| **moonshotai.kimi-k2.5** | **100%** (210/210, 3 runs) | **100%** | 1175 / 1699 ms |
| mistral.mistral-large-3 | 97.6% | 92% | 1147 / 2406 ms |
| qwen.qwen3-next-80b-a3b | 97.1% | 90% | 1495 / 2885 ms |
| zai.glm-4.7 | 95.7% | 85% | 1233 / 2406 ms |
| us.amazon.nova-2-lite | 94.3% | 80% | 953 / 2155 ms |
| amazon.nova-pro | 92.9% | 75% | 1268 / 2572 ms |
| openai.gpt-oss-120b | 68.4% | 50% | 2737 / 4332 ms |

<sub>Measured 17 Dec 2026 from a laptop in India. "Reply ready" is the time to a complete <code>say</code> string. The
suite later grew to 25 cases; Kimi K2.5 passes all of them. Re-run with <code>bun run eval -- --model &lt;id&gt; --repeat 3</code>.</sub>

<br>

## 🎙 Speech for a real kitchen

Speech runs through **Gnani Prisma** (streaming STT, Hindi + English code-mix, cooking key-terms) and **Gnani Timbre**
(streaming TTS), with **Sarvam** (`saaras:v4`, `bulbul:v4-flash`) as the fallback. Keys never reach the browser.

<details>
<summary><b>What makes it work in a kitchen</b> (click to expand)</summary>

<br>

| Problem in a kitchen | What Svaad does |
|---|---|
| She pauses mid-sentence to stir | The session waits for about 800 ms of quiet before answering. If she keeps talking, the turns are merged and any uncommitted reply is dropped. |
| She talks over Svaad | Speech start stops Svaad's voice at once (`tts.stop`). If the interruption had no words, Svaad resumes from the sentence that was playing. |
| Svaad hears itself on the phone speaker | An echo filter drops transcripts that mostly match what Svaad just said, including whole multi-sentence replies. |
| Waiting for a full reply feels slow | The first sentence is spoken while the model is still writing the rest, over a warm Gnani TTS WebSocket, with a short-phrase cache. |
| A model call hangs | Every Bedrock call is capped at 9 s. A failed turn stays silent and sends a retryable error. |
| A guardrail intervenes | Svaad says it can't help with that and returns to the recipe. The session continues. |
| No speech keys at all | The session runs text-only with captions, and the web app's demo mode replays a scripted Hinglish session. |

</details>

<br>

## 🛡 Built for the cook's side

| Principle | How it shows up |
|---|---|
| **A quantity is never invented** | Every amount is `said`, `seen`, `estimated` or `missing`, and the book shows a badge such as *अंदाज़ से / approx.* The scribe cannot add an amount, duration or heat level that isn't in her transcript. |
| **Never ask twice** | Questions already asked are in every prompt. A declined question is never repeated. |
| **Checks ask, never correct** | Kitchen sense turns doubts into polite questions. A doubt from the model that contains a number is dropped. |
| **Nutrition from her own amounts** | Worked out from her raw ingredients and quantities, as honest ranges, never from a stored dish value. General information, not medical advice. |
| **Her vessel, measured** | Her katori, glass or chammach is measured on camera against a coin or card of known size. No reference object, no measurement. |
| **Memory she can see** | Every fact Svaad keeps is listed on her profile and can be deleted. New facts must quote what she said. |
| **Checkout only on a tap** | Swiggy Instamart is called as a fixed sequence (search → cart → checkout → payment), never by an agent loop. |
| **Family media stays out of git** | Videos, photos, audio and transcripts are never committed. |

<br>

## 🖥 What's in the app

| Area | Screens |
|---|---|
| **Record** | Live kitchen session (voice only: captions, assistant state, camera requests, the recipe filling in), review, *what Svaad understood* |
| **Book** | Bilingual A5 recipe book with photos, one-tap PDF, share |
| **Kitchen and shelf** | My recipes and drafts, purchases, earnings |
| **Marketplace** | Browse, search, filters (region, dish, diet, health), recipe detail with variations, cook profiles, demo checkout |
| **Cook-along** | Step by step by voice, timers, doubts by voice or camera, Hinglish by default |
| **What can I make?** | Fridge photos or a typed list → matching recipes, by craving and meal time → missing ingredients on Instamart |
| **Onboarding** | Sign-up with roles and consent, a voice-narrated walkthrough for first-time users |

Mobile-first (a phone in the kitchen), works on desktop, light and dark, Hindi and English throughout. The visual
language comes from a family cookbook: paper surfaces, chilli red, haldi and curry leaf. See
[`docs/DESIGN.md`](docs/DESIGN.md).

<br>

## ⚡ Run it locally

**Prerequisites:** [Bun](https://bun.sh). For the backend, an AWS profile with Bedrock access; a Gnani key for live speech.

**Just the web app, in demo mode** (no keys, no backend: fictional sample books, browser-local accounts, a scripted
Hinglish recording):

```sh
cd apps/web
bun install
bun run dev          # http://localhost:3000
```

**The whole stack** (real Bedrock in `ap-southeast-2`, in-memory store, dev auth, everything bound to `127.0.0.1`):

```sh
cp services/realtime/.env.example services/realtime/.env.local   # then fill in keys
services/realtime/scripts/local.sh --check   # preflight only
services/realtime/scripts/local.sh --web     # backend :8787 + web app :3000
```

Without speech keys the session runs text-only. To try it in a text terminal against a running server:
`bun services/realtime/scripts/chat.ts ws://localhost:8787`.

**Deploy to AWS** (needs Docker running and an AWS login):

```sh
AWS_PROFILE=<profile> infra/deploy.sh dev
```

<details>
<summary><b>Checks</b></summary>

```sh
cd apps/web && bun run typecheck && bun run lint && bun test
cd services/realtime && bun run typecheck && bun run test
cd packages/contracts && bun run typecheck && bun test
cd infra && bun run typecheck && bun run synth
```

Unit tests never call Bedrock, Gnani or Swiggy. The end-to-end test with real Bedrock runs only with `RUN_E2E=1`.

</details>

<br>

## 🧱 Tech stack

| Layer | Choice | Why |
|---|---|---|
| Brain | Amazon Bedrock (Kimi K2.5), Strands Agents | Passed every eval case; one JSON decision per turn. |
| Memory | Bedrock AgentCore Memory | Long-term facts per cook, managed. |
| Speech | Gnani Prisma + Timbre, Sarvam fallback | Indic, code-mixed, streaming both ways. |
| Realtime service | Bun, Hono, WebSockets, zod | Long-lived sockets with per-session state. |
| Contract | `packages/contracts` (TypeScript + zod) | One typed source for events, the ledger and REST, shared by web and service. |
| Web | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, shadcn/ui patterns | Mobile-first, Devanagari typography. |
| Books | puppeteer-core + `@sparticuz/chromium` on Lambda, Noto Devanagari | Correct Hindi shaping without system fonts. |
| Infra | AWS CDK | One stack: ECS, ALB, CloudFront, DynamoDB, S3, SQS, Lambda, Step Functions, Cognito, Guardrails, AgentCore. |
| Groceries | Swiggy Instamart MCP server (OAuth 2.1 + PKCE) | The only consumer cart and checkout Swiggy offers third parties. |

<details>
<summary><b>Repository map</b></summary>

```text
apps/web/                 Next.js app: landing, record, review, book, market, guide, fridge, profile
packages/contracts/       shared types + zod schemas: realtime events, ledger, REST, kitchen sense, cravings
services/realtime/
├── src/
│   ├── session/          voice loop: turn-taking, barge-in, echo filter, deadlines
│   ├── brain/            capture brain, ledger ops, scribe, guide, kitchen sense
│   ├── voice/            Gnani and Sarvam STT/TTS providers
│   ├── llm/              Bedrock streaming client, guardrail checks
│   ├── memory/           cook memory (AgentCore or app store), vessel measuring
│   ├── perception/       cooking perception: frames, timeline, watcher, auditor
│   ├── book/             bilingual book template and PDF
│   ├── health/           nutrition per recipe and listing
│   ├── instamart/        Swiggy Instamart MCP client and demo store
│   ├── review/           after-session review stages and family story
│   ├── store/            DynamoDB, S3 and in-memory backends
│   └── api/              REST routes (Hono): recipes, fridge, Instamart
├── eval/                 scripted conversations and checks for model choice
└── scripts/              local run, chat client, benchmarks, nutrition table builders
infra/                    AWS CDK stack, deploy script, smoke test
docs/                     architecture, API, design, fridge, Instamart, nutrition data, PR log
```

</details>

<br>

## 🧪 Engineering quality

- **342 tests passing** (271 realtime service, 68 web, 3 contracts; 4 live end-to-end tests skipped by default), counted
  20 Dec 2026. Tests run against fakes, never a paid provider.
- **A model is chosen by an eval suite**, not by feel: scripted Hinglish conversations with structured checks, run
  across seven Bedrock models.
- **One typed contract** between web and service, validated with zod on both sides.
- **Decisions are written down:** [architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [design](docs/DESIGN.md),
  [build plan and ownership](docs/BUILD-PLAN.md), and a [record of how every PR reached `main`](docs/PULL-REQUESTS.md).
- **Latency is measured, not described:** per-turn timings go to the client and to CloudWatch.

<br>

## 🗺 Status

| Area | State |
|---|---|
| Live voice recording with the agentic brain, camera and photos | ✅ Working, deployed |
| Bilingual recipe book and PDF | ✅ Working |
| Login, library, shelf, earnings | ✅ Working |
| Marketplace: publish, browse, filters, cook profiles | ✅ Working · 🧪 purchases are demo transactions |
| Cook-along voice guide with timers and camera checks | ✅ Working |
| Cook memory and vessel measuring | ✅ Working |
| Nutrition ranges and health filters | ✅ Working |
| Buyer feedback grouped for the cook | ✅ Working |
| What can I make? (fridge photos, cravings, meal times) | ✅ Working |
| Swiggy Instamart ordering | 🧪 Demo store on the deployed app · live flow verified from a laptop, awaiting Swiggy's approval |
| Languages | ✅ Hindi, Hinglish, English |

<br>

## 👥 Team

| | Member | Contributions |
|---|---|---|
| 🎙️ | **Nishant** · [@Nishannt-X](https://github.com/Nishannt-X) | Repository owner. Realtime voice loop and Gnani integration, the agentic brain, cook-along guide, marketplace, recipe book, nutrition, Bedrock Guardrails, AWS infrastructure and deployment, most of the web app. |
| 🧠 | **Nikhil Sah** · [@Sah-Nikhil](https://github.com/Sah-Nikhil) | Recording turn-taking (quiet intervals, yielding to the cook, closing questions by voice), fridge suggestions by craving and meal time, Swiggy Instamart integration, the app header and fridge filters. |
| 🎨 | **Chirrag Chhabria** · [@Chirragchhabria](https://github.com/Chirragchhabria) | Home, kitchen, market and recipe-reading redesign, phone layouts and navigation, the recipe blueprint sheet, account recovery, food photography and artwork. |

<br>

## 🤖 AI tools used

As the hackathon rules ask, every AI tool used to build Svaad:

- **In the product:** Amazon Bedrock (Kimi K2.5; Nova 2 Lite, Nova Pro, Mistral Large 3, Qwen3 Next, GLM 4.7 and
  gpt-oss-120b evaluated), Strands Agents, Bedrock AgentCore Memory, Bedrock Guardrails, Gnani Prisma and Timbre,
  Sarvam (fallback speech).
- **To build it:** Claude Code (Anthropic Claude), OpenAI Codex, and T3 Code to run them; 21st.dev Magic for component
  search; OpenAI ImageGen for sample artwork.

<br>

## 📚 Data and credits

Nutrition is always worked out from a recipe's own raw ingredients and their amounts, never taken from a stored dish
value: every cook's quantities differ.

- **Indian Food Composition Tables 2017** (Longvah T., Ananthan R., Bhaskarachary K., Venkaiah K., National Institute
  of Nutrition, ICMR, Hyderabad): the main source, for about 540 raw foods. Read from the open
  [ifct2017 dataset](https://github.com/ifct2017/compositions) by Subhajit Sahu (MIT).
- **USDA FoodData Central**, SR Legacy (public domain, CC0): foods IFCT does not list (salt, sugar, butter, curd,
  sabudana and a few others) and spoon, cup and piece weights.
- **Indian Nutrient Databank (INDB)**, Anuvaad Solutions (Vijayakumar A., Dubasi H.B., Awasthi A., Jaacks L.M.,
  *Current Developments in Nutrition*, 2024): the composition of spice blends (garam masala, rasam and sambar powder),
  and a cross-check of a recipe against the same dish's usual serving. Dish values are shown beside Svaad's count,
  never mixed into it. Entries whose numbers are not believable (a poori at 921 kcal a serving) are left out; see
  [`docs/NUTRITION-DATA.md`](docs/NUTRITION-DATA.md).
- **Swiggy Instamart** (Swiggy Builders Club MCP server, `mcp.swiggy.com/im`): ordering a recipe's missing
  ingredients. Svaad uses Swiggy's documented tools and OAuth flow; the demo store's products and prices are made up.
  See [`docs/INSTAMART.md`](docs/INSTAMART.md).
- **Fonts:** Noto Sans and Noto Serif Devanagari (SIL OFL) in the book; Outfit, Mukta and Tiro Devanagari in the app.
- **Textures and icons:** Wikimedia Commons photographs (Byadgi chili powder, ground turmeric, curry leaves, wheat
  flour) under CC BY-SA 4.0 and CC BY 2.0 DE, and Lucide icons (ISC). Full attribution in
  [`docs/DESIGN.md`](docs/DESIGN.md).

`services/realtime/scripts/build-nutrition.ts` and `build-indb.ts` build the tables from these sources. The numbers are
general information, not medical advice.

<br>

<div align="center">

**Svaad.ai** · dadi's recipes, in her own words.

<sub>Brain on <b>Amazon Bedrock</b> · Speech by <b>Gnani</b> · Built for <b>WeMakeDevs x AWS WinterHacks</b><br>
Sample cooks, stories and books are fictional. Marketplace purchases are demo transactions.</sub>

</div>
