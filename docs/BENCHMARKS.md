# Benchmarks, tests & verification notes

All numbers below come directly from recorded evaluations, git history, data-build scripts, and a live run of the unit test suites on **20 Dec 2026**. Measurement gaps are listed plainly at the end.

---

## 1. Model evaluation (accuracy vs latency)

<p align="center">
  <img src="assets/chart-model-eval.svg" alt="Model evaluation chart comparing check pass rate and reply-ready p50/p95 latency across seven Bedrock models." width="100%">
</p>

Measured **17 Dec 2026** against Amazon Bedrock `us-east-1` from a laptop in India (~270 ms RTT). The suite scripts 20 Hindi, Hinglish, and English conversations with 70 structured checks (declined names, dish declared while answering another question, vague amounts asked once, *"itna"* → camera, family chatter ignored, timers, family stories, full Maggi session).

| Model (Bedrock) | Check pass | Case pass | Reply ready p50 / p95 | Notes |
|---|---:|---:|---:|---|
| **`moonshotai.kimi-k2.5`** | **100%** (210/210, 3 runs) | **100%** | **1,175 / 1,699 ms** | Default turn, scribe, and vision model |
| `mistral.mistral-large-3` | 97.6% (3 runs) | 92% | 1,147 / 2,406 ms | Fails *"talking to family → silent"* |
| `qwen.qwen3-next-80b-a3b` | 97.1% | 90% | 1,495 / 2,885 ms | |
| `zai.glm-4.7` | 95.7% | 85% | 1,233 / 2,406 ms | |
| `us.amazon.nova-2-lite` | 94.3% | 80% | 953 / 2,155 ms | Replies in Hindi to English speakers; misses Hindi number words |
| `amazon.nova-pro` | 92.9% | 75% | 1,268 / 2,572 ms | Same language issue; invents durations as scribe |
| `openai.gpt-oss-120b` | 68.4% | 50% | 2,737 / 4,332 ms | |

**Expanded Sydney suite (`ap-southeast-2`):** Kimi K2.5 passes **25/25 cases (81/81 checks)** with first token **p50 0.66 s / p95 1.35 s** and full `say` ready **p50 1.21 s / p95 1.94 s** ([`requests/opus-status.md`](requests/opus-status.md)).

**Vision check (CC-licensed dal photo):** `Nova 2 Lite` replied in **3.6 s** with a shallow description; `Kimi K2.5` took **4.8 s** and accurately named the tadka, consistency, and garnish ([`ARCHITECTURE.md`](ARCHITECTURE.md)).

**Rejected optimization:** Putting `say` first in the JSON decision saved **~60 ms**, but dropped pass rate from **100% → 98.1%** because the model committed to a reply before working out what the cook said.

Re-run:
```sh
cd services/realtime
bun run eval -- --model moonshotai.kimi-k2.5 --repeat 3
```

---

## 2. Latency & audio tuning

<p align="center">
  <img src="assets/chart-latency-improvements.svg" alt="Latency and audio tuning KPI cards: -900 ms warm-up, 270 to 1 ms network RTT, 20 to 150 ms TTS pre-buffer, ~350 ms Gnani STT ready, vision comparison, and 9 s / 20 s timeout split." width="100%">
</p>

<p align="center">
  <img src="assets/chart-voice-pipeline-evolution.svg" alt="Voice pipeline hardening and latency timeline from 17 to 20 Dec 2026: warm-up and streaming TTS (a2ab4cc), 150 ms pre-buffer (586bf89), Gnani STT ready in ~0.35 s (c2261f2), split 9 s / 20 s timeout (d7eb023), unstuck recording turns (1da65ee, 2392113), overlapped inference (e967c6b), and 3 MB clip upload cap." width="100%">
</p>

| Change | Measured effect | Source |
|---|---|---|
| Bedrock warm-up during greeting + HTTPS keep-alive | **−900 ms** on the cold first turn | `a2ab4cc`, [`requests/opus-status.md`](requests/opus-status.md) |
| Move from laptop → inside AWS region | **~270 ms → ~1 ms** network RTT share | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| TTS playback pre-buffer & 24 kHz `AudioContext` | **20 ms lookahead → 150 ms** pre-buffer; eliminates crackling on mic/camera start | `586bf89` |
| Gnani STT streaming header fix | Connects and reports ready in **~0.35 s** (single locale + `multi_lang_codes`) | `c2261f2` |
| Sentence-by-sentence TTS + warm WebSocket + phrase cache | Speaks sentence 1 while the rest of the reply streams; short phrases cached process-wide | `a2ab4cc` |
| Overlapped capture inference during listening pause | Starts Bedrock as pending transcripts arrive; audio & ledger wait for quiet; superseded turns discarded | `e967c6b` |
| Shorter STT endpointing | `STT_MIN_SILENCE_MS` set to **350 ms** (targeting **800 ms** total quiet) | `a2ab4cc`, [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| Split turn timeout | **9 s** to start speaking + **20 s** to finish ops (prevents losing edits during **5–25 s** Bedrock spikes) | `d7eb023` |
| Async Bedrock Guardrails | `streamProcessingMode: async` keeps speech start unblocked | `bdc4875`, [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| PDF render offloading | **2–3 s** headless Chromium render moved to SQS + Lambda with retries & DLQ | [`ARCHITECTURE.md`](ARCHITECTURE.md) |

Benchmark live sessions:
```sh
AWS_PROFILE=<profile> bun services/realtime/scripts/latency-bench.ts --rounds 2
```

CloudWatch records per-turn metrics via Embedded Metric Format (`TotalMs`, `SayReadyMs`, `LlmMs`, `TtsFirstAudioMs`, `FinalToTurnMs`, `FinalToFirstAudioMs`, `FinalToFullAudioMs`, barge-ins, op errors).

---

## 3. Tests, nutrition filtering & AWS footprint

<p align="center">
  <img src="assets/chart-quality-growth.svg" alt="Test suite growth (342 passing, 4 skipped, 0 failing), INDB nutrition filtering (1,014 to 757 dishes), and verification summary." width="100%">
</p>

### Automated test suites (verified 20 Dec 2026)

| Suite | Passed | Skipped | Failed | Files | Assertions | Time |
|---|---:|---:|---:|---:|---:|---:|
| `services/realtime` | **271** | 4 *(live Bedrock e2e)* | 0 | 21 | 1,136 | 1.40 s |
| `apps/web` | **68** | 0 | 0 | 14 | 521 | 7.77 s |
| `packages/contracts` | **3** | 0 | 0 | 1 | 6 | 0.14 s |
| **Total** | **342** | **4** | **0** | **36** | **1,663** | **~9.3 s** |

Documented suite growth:
- `apps/web`: **3** ([`requests/astra-status.md`](requests/astra-status.md)) → **16** ([`requests/web-status.md`](requests/web-status.md)) → **68** (**22.7×**).
- `services/realtime`: **23** ([`requests/opus-status.md`](requests/opus-status.md)) → **271** (**11.8×**).
- Pre-Sydney live Bedrock e2e (fake speech): **5/5 passing** ([`requests/opus-status.md`](requests/opus-status.md)).

### INDB nutrition outlier filtering (`services/realtime/scripts/indb.ts` + `build-indb.ts`)

INDB 2024 holds **1,014** cooked recipes. Raw-ingredient counts always come from IFCT 2017 (~540 Indian foods) + USDA SR Legacy + INDB spice blends; INDB dishes are cross-checks only, filtered before writing `dishes.json`:

- **757** kept
- **108** removed: > 1,000 kcal in a single serving (e.g. a kofta curry at ~4,600 kcal)
- **92** removed: missing serving size / unit
- **39** removed: energy does not match macros (4/4/9 Atwater check within ±15%)
- **18** removed: > 600 kcal per 100 g for a dish that is not a fat or dry snack (e.g. poori at 921 kcal/serving)

### Kitchen Sense & AWS footprint

- **Kitchen Sense false positives:** **0 doubts raised across all 19 sample books** ([`ARCHITECTURE.md`](ARCHITECTURE.md)).
- **Fargate footprint (`878e1d1`):** **0.5 vCPU / 1 GB**, max 2 tasks, Container Insights off, no X-Ray on the book Lambda, and no Redis/Kafka needed.

---

## 4. Post-deploy smoke test ([`infra/smoke.ts`](../infra/smoke.ts))

Runs automatically at the end of `infra/deploy.sh` against the live CloudFront → ALB → Fargate stack, then cleans up its throwaway user and recipe. **12 checks:**

1. `healthz` returns `200 ok`
2. `/v1/health` returns `ok: true` with active providers
3. Auth mode is `cognito` in the target region
4. Dev tokens refused on REST (`401`)
5. Dev tokens refused on WebSocket
6. Built-in signup disabled (`404`)
7. Real throwaway Cognito user sign-in (`USER_PASSWORD_AUTH`)
8. `GET /v1/me` succeeds
9. `POST /v1/recipes` creates a recipe in DynamoDB (`201`)
10. Realtime WSS brain turn (Bedrock) parses Hindi input (`पोहा`) and updates the ledger *(logs turn latency in `ms`)*
11. Presigned S3 photo `PUT` upload succeeds
12. Presigned S3 photo `GET` read succeeds

---

## 5. Notable reliability & safety fixes

- **Voice turn-taking & echo:** multi-sentence echo filtering (`f41d345`), late Gnani double-completion guard (`c30e2f5`), releasing stalled recording turns on final transcripts (`1da65ee`), expiring unresolved transcript waits across speech starts (`2392113`).
- **Audio output stability:** rebuilds `AudioContext` when Bluetooth/headset routing changes (`a008ca5`).
- **Non-blocking wrap-up & clean photos:** session end saves immediately and finishes write-up/review in the background; live camera waits for a real frame before capturing so photos never come out black (`f138c45`).
- **Data & auth safety:** concurrent-edit conflict recovery keeping the cook's answer (`a3d5383`), idempotent conditional purchase writes, renewing expired Cognito sign-ins before retrying purchases (`21a1c6e`), loopback-only default bind `127.0.0.1` (`436d779`).
- **Media & upload guards:** clip uploads capped at **3 MB** (`3_000_000` bytes in `services/realtime/src/session/session.ts`); `text.input` capped at **2,000 characters**.

---

## 6. Known measurement gaps

- **Live end-to-end voice p50/p95** (real Gnani STT + Bedrock + real Gnani TTS) has not been checked into the repo yet. [`requests/opus-status.md`](requests/opus-status.md) estimated ~1.7 s from India with 350 ms VAD + ~1.2 s brain.
- **No saved stdout log** of a past `infra/smoke.ts` run is checked into git.
- **Model eval timing** was measured from India; inside the AWS region the ~270 ms network RTT drops to ~1 ms.
