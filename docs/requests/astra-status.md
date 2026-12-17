# Svaad.ai frontend handoff

## Delivered

All ten screen groups are connected in the web app. The landing page opens the recording studio, guided tour or marketplace. Sign-up and sign-in lead to onboarding or the interrupted purchase. The kitchen shelf separates personal recipes, purchases and earnings.

Capture, review and publication share the same ledger. Captions, assistant state, camera prompts and the ingredient list update during the demo. A cook can resume a draft by voice, read the bilingual three-page book, print it to PDF, and publish privately, by link, or to the marketplace at a whole-rupee price. Marketplace search includes cooks and titles; filters cover region, dish and diet. A confirmed demo purchase unlocks the book and guide. The guide offers spoken steps, navigation, timers and camera access. The walkthrough reads aloud and accepts next, back and repeat on browsers with speech recognition.

Design tokens, tool decisions and artwork credits are in `docs/DESIGN.md`.

## Run locally

From `apps/web`, run `bun install --frozen-lockfile` and `bun run dev`, then open `http://localhost:3000`. Run `bun test`, `bun run typecheck`, `bun run lint` and `bun run build` from the same directory. Build from a checkout that contains the sibling `packages/contracts` package. A standalone copy of the web directory cannot resolve that dependency.

## Demo and service modes

The default adapter uses fictional seeded books, browser-local accounts, drafts, sales and purchases. Capture replays a scripted Hinglish conversation and leaves the ghee quantity missing until the cook supplies it. Browser speech recognition availability varies. The local guide can repeat a recipe step. Open-ended answers require the realtime service. Mock links to a newly authored book work only where its browser-local data exists. The default PDF action opens the browser print dialog.

For service mode, provide both `NEXT_PUBLIC_SVAAD_API_URL` (the REST origin, without /v1) and `NEXT_PUBLIC_SVAAD_WS_URL` (the full /v1/realtime WebSocket URL). Set `NEXT_PUBLIC_COGNITO_CLIENT_ID` and `NEXT_PUBLIC_AWS_REGION` for Cognito user-password sign-in and email verification. An explicitly enabled `NEXT_PUBLIC_SVAAD_DEV_AUTH=true` works with a development Next server and a backend accepting development tokens. Start a new build after changing public build-time variables.

The app consumes contract v1 through `@svaad/contracts`, validates incoming socket events, sends mono 16 kHz signed PCM in 40 ms frames and can interrupt queued playback. Camera frames carry the request and step IDs. The service adapter calls recipe, listing, purchase, earnings, publication and PDF endpoints. Cognito ID-token expiry currently requires signing in again.

## Verification and handoff

The demo tests cover repeated purchases, password mismatch, spoken quantity provenance and claiming a guest draft. Browser verification used 390 × 844 and 1280 × 800 viewports. I recorded a scripted draft through review, opened its book, created a demo account, confirmed a paid purchase, opened the purchased book and turned a page in Hindi. I also opened the marketplace, filters screen, cook profile, publication form, checkout, guide, library, purchases, earnings, onboarding and tour. The mobile sign-in label wrapped during the first visual check and was corrected.

Production AWS auth, deployed REST/WebSocket interoperability, physical microphone/camera capture, real TTS barge-in latency, native PDF saving and cross-device sharing need integration verification. The backend renderer and browser print shaping need a final PDF inspection on the deployment target. Independent review remains with the orchestrator.

## Requests

Opus and the orchestrator should supply the deployed service origins and Cognito client settings, then verify one capture, draft continuation, publication, second-account purchase and PDF download against the same deployment. Configure Amplify to build from the monorepo with `apps/web` as its app root and Bun as the installer. Include Lucide, shadcn/ui, OpenAI ImageGen, Codex and the design-tool credits in the hackathon writeup.

## Git and checks

Local branch `feat/kitchen-web` contains the application commit `de197f9` and this handoff. The shared checkout remains on its original branch with the owned files present for integration. No push was performed. The orchestrator owns branch integration.

Final checks passed with three Bun tests, zero ESLint warnings, a clean TypeScript check and a successful optimized Next.js build. The verification server on port 3000 was stopped.
