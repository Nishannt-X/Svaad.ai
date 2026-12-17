# Svaad.ai build plan

Written 17 Dec 2026, 08:15 IST, when the build window opened. This is the shared brief
for everyone working on the repo. Update it when a decision changes.

## What Svaad.ai is

A voice-first AI cooking companion for Indian home cooks, built mainly for dadis and
nanis who have cooked for decades but never written a recipe down. The cook talks
(Hindi, Hinglish or English) while she cooks. Svaad listens, understands, asks only what
is missing ("itna matlab kitna?"), and asks to see things on camera when a look matters
("ek baari camera mein dikha dijiye"). It takes photos at the key moments. At the end
it produces a beautiful bilingual (Hindi + English) recipe book she can download, keep
private, share with family or sell on the Svaad marketplace. Buyers then cook along
with a voice guide that teaches her exact method: step by step, with timers, and
answering doubts by voice or camera.

Positioning: anyone can use it, but the story is an opportunity for experienced home
cooks to be recognised and to earn.

## The core problem to solve first

The practice prototype's dialogue was rule-based and failed on real speech:

- Svaad asked for her name. She said "नाम की जरूरत नहीं है, मैं बस आज आपको…". Svaad
  said the name was unclear and asked again.
- She said "मैगी बनाना सिखाऊँगा।". Svaad greeted her as "मैगी बनाना सिखाऊँगा जी".

The new brain must understand intent on every turn: declining a question, declaring the
dish while answering something else, correcting an earlier fact, vague quantities,
visual cues worth a photo, and topic changes. It keeps the whole conversation and a
structured recipe state in context, and it never asks for something already said.
No regex parsing of meaning.

## Ownership

| Area | Owner | Paths |
|---|---|---|
| Backend, agent brain, realtime voice, data, AWS infrastructure, API contract | Opus (backend agent) | `services/**`, `packages/contracts/**`, `infra/**`, `docs/ARCHITECTURE.md`, `docs/API.md` |
| Web app (all screens, UX, design system, recipe-book visual design) | Astra (frontend agent) | `apps/web/**`, `docs/DESIGN.md` |
| Shared docs, root files, git pushes | Orchestrator | `README.md`, `CLAUDE.md`, `ROADMAP.md`, `docs/BUILD-PLAN.md`, root config |

Do not edit another owner's paths. If you need a change there, write it as a request
in your final report (or a note in `docs/requests/<you>-<topic>.md`).

## Interface contract (outline; Opus writes the exact version)

Opus publishes the typed contract in `packages/contracts` (TypeScript types + zod
schemas) and describes it in `docs/API.md`, early on day one. Until then, the web app
uses a mock adapter in `apps/web` behind one client interface, so the switch to the
real backend is a config change.

**Realtime session (WebSocket)**
- Client → server: `session.start {lang, recipeId?}`, binary or base64 audio chunks
  (16 kHz PCM), `camera.frame {jpeg, reason}`, `client.interrupt` (barge-in),
  `session.end`.
- Server → client: `stt.partial` / `stt.final` (live captions), `agent.state`
  (listening / thinking / speaking), `agent.say {text, lang}` plus streamed TTS audio,
  `agent.request_camera {reason, prompt}`, `agent.capture_photo {stepId}`,
  `ledger.update` (the full or patched recipe state), `timer.set`, `error`.

**Recipe ledger (the structured state)**
Dish name (hi/en), servings, cook (or anonymous), ingredients with quantities, each
quantity marked `said | seen | estimated | missing`, utensils, ordered steps with
actions, durations, sensory cues ("jab tak tel chhod de"), photos per step, open
questions, and tips.

**REST**
Auth (Cognito), my recipes (list/get/update/delete), recipe book (generate PDF, get
URL), photo upload (S3 presigned), marketplace (listings, publish with
visibility public/private/unlisted and price free/paid, purchase as a demo
transaction, cook profiles, earnings), cook-along sessions (reuse the realtime
channel with mode `guide`).

## Screens the web app must have (Astra)

A full application with real flows, not one page with header links:

1. Landing page: the story (dadi's recipes, recognition, earning), how it works, a
   short AI walkthrough, marketplace preview, sign-up call to action.
2. Sign up and log in (Cognito; mocked until the backend is ready), language choice,
   short onboarding.
3. Home / library: my recipes, drafts, start a new recording.
4. Live kitchen session: voice-only (no typing), camera preview, assistant presence
   (listening / thinking / speaking), live captions, photos captured, recipe state
   filling in as she talks, camera requests from the agent.
5. Review: what Svaad understood, missing items resolved by voice.
6. Recipe book: beautiful bilingual book with photos, one-tap PDF download, share.
7. Publish: visibility and price.
8. Marketplace: browse, search, filter (region, dish type, diet), recipe detail,
   cook profile, buy (demo), my purchases, cook earnings dashboard.
9. Cook-along guide: step by step, voice, timers, ask a doubt by voice or camera.
10. AI walkthrough: a guided, voice-capable tour for first-time users,
    especially the non-tech-savvy.

Mobile-first (phone in the kitchen), works on desktop. Hindi and English fully
supported, including Devanagari typography.

## Stack

- bun only (never npm/npx/yarn/pnpm).
- Web: Next.js (App Router), TypeScript, Tailwind, shadcn/ui; Astra may adopt
  components from the installed design tools when they fit.
- Backend: Opus decides and documents in `docs/ARCHITECTURE.md`. Starting
  assumptions: Amazon Bedrock (Nova 2 Lite verified working on the account; check
  others), Strands Agents, Gnani streaming STT/TTS (Sarvam as fallback), DynamoDB,
  S3, Cognito, CDK, CloudWatch. Use as many AWS services as are genuinely useful. Add
  Redis or a queue only when it solves a real problem.
- Hosting: AWS (Amplify for web; Opus chooses the realtime service host).

## Rules that apply to everyone

- Fresh code only. Nothing is copied from the pre-hackathon practice prototype.
- A quantity is never invented: `said`, `seen`, `estimated` or `missing`.
- Family videos, photos, audio and transcripts never go into git.
- Secrets only in `.env.local` (gitignored). Never print or commit them.
- Commit often, small commits, only your own paths (`git add <your paths>`). The
  orchestrator pushes.
- Every AI tool used is listed in the final writeup.
