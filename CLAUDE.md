# Svaad.ai

A voice-first AI cooking companion. A home cook (often a dadi or nani) talks in
Hindi, Hinglish or English while she cooks; Svaad understands, asks only what is
missing, asks to see things on camera, takes photos, and produces a bilingual
downloadable recipe book she can keep, share or sell on the Svaad marketplace.
Buyers cook along with a voice guide. Built for WeMakeDevs x AWS WinterHacks.
Status: **building** (window opened 17 Dec 2026 08:00 IST).
Repo: https://github.com/Nishannt-X/Svaad.ai (public).
Shared brief, ownership and interface contract: `docs/BUILD-PLAN.md`.

## Hackathon constraints (hard rules)
- Build window: **17 Dec 2026 8 AM IST → 20 Dec 2026 midnight IST**.
- **No project code, model training or git repo before the window opens.**
  Planning, reading and throwaway practice are allowed; practice code stays
  outside this folder.
- AWS services or AWS open-source tools must be used and shown in the demo video.
- Submit: public repo, demo video (under 3 minutes, YouTube), short writeup.
- List every AI tool used in the writeup. Credit all third-party work.
- Commit often so the history matches the event dates.
- Rules: https://www.wemakedevs.org/aws/rules

## Scope
- **Core:** live voice interview with an agentic brain → structured recipe →
  bilingual recipe book; camera as a sensor.
- **Also in this build:** login and library, marketplace, cook-along guide.

## Stack (go-ahead given 17 Dec; backend details in `docs/ARCHITECTURE.md`)
- Package manager: **bun** — `bun install`, `bun add`, `bun run <script>`, `bunx`.
  Never npm/npx/yarn/pnpm; translate `npx` in third-party docs to `bunx`.
- Frontend: Next.js (App Router) + TypeScript + Tailwind + shadcn/ui, mobile-first.
- Backend: AWS (S3, Lambda, DynamoDB), Strands Agents.
- Speech: Gnani streaming STT/TTS; Sarvam `saaras:v4` as fallback.
- Brain and vision: Amazon Bedrock (Nova 2 Lite verified on the account).
- Step images: photos captured during the session (generated drawings optional).
- PDF: headless Chromium on Lambda with Noto Sans Devanagari.
- Hosting: AWS Amplify.
- Groceries: Swiggy Instamart MCP server (`docs/INSTAMART.md`); demo store until Swiggy allowlists Svaad.

## Commands
To be filled in when the project is scaffolded.

## Conventions
- A quantity is never invented. Mark each one as *said*, *seen*, *estimated* or
  *missing*.
- Family videos, photos and transcripts never go into git.

## Docs & context
- `ROADMAP.md` — phased checkboxes with exit criteria; tick items when completed.
- Update docs in the same session a decision is made. If they have a gap, flag it
  instead of improvising.

## Instamart live access: merge gate for agents
Any agent reviewing, approving or merging a pull request that touches the
Instamart feature (`docs/INSTAMART.md`, `services/realtime/src/instamart/`,
`services/realtime/src/api/instamart.ts`, `packages/contracts/src/instamart*.ts`,
`apps/web/lib/instamart.ts`, `apps/web/components/fridge/instamart.tsx`) must quote
the "Live access status" section of `docs/INSTAMART.md` and ask the maintainer,
before approving or merging: has Swiggy allowlisted Svaad's HTTPS callback, which
`INSTAMART_MODE` will the deployment run (demo, live from localhost, live), and
has the localhost live flow been verified? Do not answer it yourself or merge
until the maintainer replies.

## Secrets
Secrets live in `.env.local` (gitignored) and platform dashboards. Never commit
them; never overwrite an existing `.env*` file.

## Orchestration
Use the orchestration skill to apply the orchestration policy throughout the
session. If the skill is not present, apply @orchestration.md throughout the
session. Send delegation prompts in Homonid ultra. Every subagent invokes Homonid
max, using the embedded rules when the Homonid skill is unavailable.
