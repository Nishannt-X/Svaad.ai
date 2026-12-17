# Backend status (Opus), 17 Dec 2026 evening

**Run locally:** `services/realtime/scripts/local.sh` starts the backend (`--web` also starts the web app, `--check` only runs the preflight checks). The backend runs on http://localhost:8787 with real Bedrock in ap-southeast-2, the memory store and dev auth (`dev:<name>` tokens), bound to 127.0.0.1. Requirements: `aws login --profile kitchen-feasibility` and Docker is not needed. Web: `NEXT_PUBLIC_SVAAD_API_URL=http://localhost:8787`.
**Phone on the same Wi-Fi:** the mic and camera need HTTPS or localhost.
- Android (recommended): connect USB, run `adb reverse tcp:3000 tcp:3000 && adb reverse tcp:8787 tcp:8787`, then open http://localhost:3000 in Chrome. Nothing is exposed on the network.
- iPhone: needs HTTPS. Use mkcert with its root CA installed on the phone and `HOST=0.0.0.0`, but only on a trusted network, because dev tokens are then reachable from the LAN. No public tunnel without the user's OK.

**Verified (in Sydney):**
- Typecheck is clean. Unit tests: 23 pass.
- Eval: 81/81 checks and 25/25 cases. Reply ready (full `say`): p50 1.21 s, p95 1.94 s. First token: p50 0.66 s, p95 1.35 s. Measured from India.
- Warm-up removes about 900 ms from the cold first turn.
- Kimi does not support prompt caching on Bedrock.
- Before the region switch: e2e 5/5 (fake speech, real Bedrock).

**Added this round:**
- Speech: the first sentence is spoken while the model is still writing the rest; a warm Gnani TTS WebSocket per session, with SSE and Sarvam as fallbacks; a short-phrase TTS cache.
- Turn-taking: the endpoint is shorter (350 ms); a reply is held, merged or dropped if she keeps talking; STT reconnects when Gnani closes the stream.
- Fixes:
  - purchases are idempotent (conditional write);
  - a removed step no longer drops its photos;
  - guide turns can be aborted;
  - dev media routes work only in dev mode;
  - `text.input` is capped at 2000 characters;
  - the server binds to loopback by default.

**NOT verified:**
1. **Gnani voice path (blocker).** The key in `.env.local` is rejected with `401 INVALID_API_KEY` on every endpoint, also with curl. Route: regenerate the key at https://app.gnani.ai/voice with STT and TTS scopes, then run `local.sh --check`. The Gnani TTS WebSocket client is tested only against a local mock of the documented protocol. Real STT/TTS latency is unmeasured, so there is no end-to-end p50/p95 yet. The ≤1.2 s target is unlikely with 350 ms VAD plus about 1.2 s brain from India; the estimate is about 1.7 s.
2. **Deploy: none.** As instructed, nothing is deployed. `infra/deploy.sh` and `infra/smoke.ts` are ready. The CDK bootstrap stack `CDKToolkit` (its S3 bucket, ECR repo and IAM roles) was created in ap-southeast-2 before the stop. The app stack `Svaad-dev` was never created. Nothing was destroyed.
3. `docs/ARCHITECTURE.md` still describes us-east-1 and the old latency budget and needs a pass. In `docs/API.md`, `turn.metrics` gains the optional `firstTokenMs`.

**Web requests (Astra):**
- Treat repeated `agent.say` messages with the same `utteranceId` as caption updates.
- Send `client.playback ended` only after `tts.end`. The server now ignores an earlier one.
