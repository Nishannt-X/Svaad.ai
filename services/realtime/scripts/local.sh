#!/usr/bin/env bash
# One-command local run: Svaad backend (real Bedrock in Sydney + Gnani speech
# when the key works), memory store, dev auth. Optionally the web app too.
#
#   services/realtime/scripts/local.sh          # backend on http://localhost:8787
#   services/realtime/scripts/local.sh --web    # + web app on http://localhost:3000
#   services/realtime/scripts/local.sh --check  # only run the preflight checks
#
# Env: AWS_PROFILE (default kitchen-feasibility), PORT (8787), WEB_PORT (3000).
# Everything listens on 127.0.0.1 only. For a phone, see docs/requests/opus-status.md.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BUN="${BUN:-$(command -v bun || echo "$HOME/.local/bin/bun")}"
export AWS_PROFILE="${AWS_PROFILE:-kitchen-feasibility}"
export AWS_REGION="${AWS_REGION:-ap-southeast-2}"
export PORT="${PORT:-8787}" HOST=127.0.0.1 AUTH_MODE=dev STORE=memory
WEB_PORT="${WEB_PORT:-3000}"
WITH_WEB=0; CHECK_ONLY=0
for a in "$@"; do case "$a" in --web) WITH_WEB=1 ;; --check) CHECK_ONLY=1 ;; esac; done

cd "$HERE"
[ -f .env.local ] || { cp .env.example .env.local; chmod 600 .env.local; echo "Created services/realtime/.env.local from the example (add GNANI_API_KEY)."; }

# --- preflight -------------------------------------------------------------
"$BUN" install --frozen-lockfile >/dev/null
if aws sts get-caller-identity >/dev/null 2>&1; then
  echo "AWS     ok (profile $AWS_PROFILE, Bedrock in $AWS_REGION)"
else
  echo "AWS     login needed: aws login --profile $AWS_PROFILE" >&2; exit 1
fi
# Speech key check without printing it: one tiny TTS request. A rejected key
# turns speech off for this run, so sessions do not error on every reply.
SPEECH=0
"$BUN" -e '
  const k = process.env.GNANI_API_KEY;
  if (!k) { console.log("Gnani   no key: voice is off, typed text and captions still work"); process.exit(0); }
  const r = await fetch("https://api.vachana.ai/api/v1/tts/inference", { method: "POST",
    headers: { "X-API-Key-ID": k, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "ok", voice: "Shivani", model: "timbre-v3.0", language: "en-IN",
      audio_config: { sample_rate: 24000, num_channels: 1, sample_width: 2, encoding: "pcm_s16le", container: "raw" } }) });
  console.log(r.ok ? "Gnani   ok (STT + TTS)" : `Gnani   key rejected (HTTP ${r.status}): voice is off until the key is fixed in .env.local`);
  process.exit(r.ok ? 0 : 2);
' 2>/dev/null || SPEECH=$?
if [ "$SPEECH" != 0 ]; then export STT_PROVIDER=none TTS_PROVIDER=none; fi
[ "$CHECK_ONLY" = 1 ] && exit 0

# --- run -------------------------------------------------------------------
pids=()
cleanup() { for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

"$BUN" src/server.ts &
pids+=($!)
for _ in $(seq 1 50); do curl -sf "http://localhost:$PORT/healthz" >/dev/null && break; sleep 0.2; done
echo "Backend http://localhost:$PORT  (WebSocket ws://localhost:$PORT/v1/realtime?token=dev:<name>)"

if [ "$WITH_WEB" = 1 ]; then
  (cd "$ROOT/apps/web" && "$BUN" install >/dev/null && \
    NEXT_PUBLIC_SVAAD_API_URL="http://localhost:$PORT" "$BUN" x next dev -H 127.0.0.1 -p "$WEB_PORT") &
  pids+=($!)
  echo "Web     http://localhost:$WEB_PORT"
fi
echo "Ctrl+C stops everything."
wait
