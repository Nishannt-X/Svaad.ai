# Web status (round 2)

Updated 17 Dec 2026. Branch `feat/web-app-shell`, commits 5d156c3 to d765602. Owner: frontend agent.

## Run locally
Whole stack: `services/realtime/scripts/local.sh --web` starts the backend and the web app in service mode.
From `apps/web`: `bun install`, `bun run dev` (http://localhost:3000), `bun run typecheck`, `bun run lint`, `bun test`, `bun run build`.
Demo mode is the default: browser storage, a fictional sample archive (18 recipes, variations, sample cooks) and a scripted Hinglish capture replay.
Service mode: set `NEXT_PUBLIC_SVAAD_API_URL` (REST origin) and optionally `NEXT_PUBLIC_SVAAD_WS_URL` (defaults to `<api>/v1/realtime`), then rebuild. Sign-in follows `GET /v1/auth/config` (cognito, local or dev). AWS region is ap-southeast-2.

## Built
App shell (phone tab bar with a record button, desktop rail, contextual top bar), landing story page, sign-up with roles and consent, onboarding, profile, voice-narrated walkthrough, live kitchen session, record start, review, paged bilingual book with A5 print, publish, kitchen home, shelf, marketplace, recipe detail with a variation tree, demo checkout, cook pages, earnings chart, and a cook-along guide with timers and doubts.
The realtime client sends 16 kHz Int16 40 ms frames, plays `tts.audio` in seq order, flushes on `tts.stop`, reports `client.playback` (`ended` only after `tts.end` and the last chunk), treats a repeated `agent.say` utteranceId as a caption update, answers camera requests and falls back to browser speech with `text.input` when the server has no STT.

## Verified
typecheck, lint (0 errors) and build clean; `bun test` 16/16 (demo client, guide answers, capture replay against contract v1).
Screenshots at 390x844 and 1280x800 of the landing, auth, tour, market, recipe detail, earnings, cook page, book reader, kitchen and guide. Headless A5 PDF of a sample book, with Hindi conjuncts checked.

## Not verified
- Service mode in a browser against the local backend: the capture session, the guide session and the PDF endpoints were not run in this round.
- The live session screen after its final edits, plus the publish, shelf tabs, checkout success, onboarding and the profile page: none were screenshotted.
- A real microphone, camera and TTS playback on a phone.

## Known issues
- The kitchen page's own "show me around" card and the tour's first-visit prompt can both appear.
- In service mode, the role and the elder's name are kept only in the browser, because the profile API has no field for them.
- Seen quantities with the unit "piece" read "about 2 piece".
