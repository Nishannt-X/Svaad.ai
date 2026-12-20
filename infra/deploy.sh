#!/usr/bin/env bash
# One-command deploy of the Svaad backend to AWS (Sydney, ap-southeast-2).
#
#   AWS_PROFILE=kitchen-feasibility infra/deploy.sh [stage]
#
# What it does, in order:
#   1. checks the AWS session and that Docker is running (CDK builds two images);
#   2. bootstraps CDK in the account/region (idempotent);
#   3. deploys the Svaad-<stage> stack and writes its outputs to
#      infra/cdk.out/outputs-<stage>.json;
#   4. copies the speech keys from services/realtime/.env.local into the stack's
#      Secrets Manager secret (through a temporary 0600 file, never the command
#      line or the logs) and restarts the service when they changed;
#   5. runs the post-deploy smoke test (infra/smoke.ts).
#
# Optional env: WEB_ORIGINS (comma-separated browser origins for S3 uploads),
# TURN_MODEL / SCRIBE_MODEL / VISION_MODEL / GUIDE_MODEL / GUIDE_VISION_MODEL / GUIDE_TIMEOUT_MS, SKIP_SMOKE=1.
set -euo pipefail

STAGE="${1:-dev}"
REGION="${CDK_DEPLOY_REGION:-ap-southeast-2}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
STACK="Svaad-${STAGE}"
OUT="$HERE/cdk.out/outputs-${STAGE}.json"
BUN="${BUN:-$(command -v bun || echo "$HOME/.local/bin/bun")}"

if ! ACCOUNT="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"; then
  echo "AWS login needed: aws login --profile ${AWS_PROFILE:-<profile>}" >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running. Start Docker Desktop and re-run." >&2
  exit 1
fi
echo "Deploying ${STACK} to ${ACCOUNT}/${REGION}"

cd "$HERE"
"$BUN" install --frozen-lockfile >/dev/null
export CDK_DEPLOY_ACCOUNT="$ACCOUNT" CDK_DEPLOY_REGION="$REGION" STAGE="$STAGE"
"$BUN" x cdk bootstrap "aws://${ACCOUNT}/${REGION}" >/dev/null
mkdir -p "$(dirname "$OUT")"
"$BUN" x cdk deploy "$STACK" --require-approval never --outputs-file "$OUT"

out() { "$BUN" -e "console.log(require('$OUT')['$STACK']['$1'] ?? '')"; }
SECRET="$(out ProviderSecretName)"
CLUSTER="svaad-${STAGE}"
SERVICE="svaad-${STAGE}-realtime"

# Speech keys: .env.local -> Secrets Manager (only when they differ).
ENV_FILE="$ROOT/services/realtime/.env.local"
if [ -f "$ENV_FILE" ]; then
  TMP="$(mktemp)"
  chmod 600 "$TMP"
  trap 'rm -f "$TMP" "$TMP.cur"' EXIT
  "$BUN" -e '
    const env = Object.fromEntries((await Bun.file(process.argv[1]).text()).split("\n")
      .filter((l) => /^(GNANI_API_KEY|SARVAM_API_KEY)=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
    await Bun.write(process.argv[2], JSON.stringify({ GNANI_API_KEY: env.GNANI_API_KEY ?? "", SARVAM_API_KEY: env.SARVAM_API_KEY ?? "" }));
  ' "$ENV_FILE" "$TMP"
  aws secretsmanager get-secret-value --region "$REGION" --secret-id "$SECRET" --query SecretString --output text > "$TMP.cur" 2>/dev/null || true
  if ! cmp -s <("$BUN" -e 'console.log(JSON.stringify(JSON.parse(await Bun.file(process.argv[1]).text())))' "$TMP") \
             <("$BUN" -e 'try{console.log(JSON.stringify(JSON.parse(await Bun.file(process.argv[1]).text())))}catch{console.log("")}' "$TMP.cur"); then
    aws secretsmanager put-secret-value --region "$REGION" --secret-id "$SECRET" --secret-string "file://$TMP" >/dev/null
    echo "Speech keys updated in ${SECRET}; restarting ${SERVICE}"
    aws ecs update-service --region "$REGION" --cluster "$CLUSTER" --service "$SERVICE" --force-new-deployment >/dev/null
    aws ecs wait services-stable --region "$REGION" --cluster "$CLUSTER" --services "$SERVICE"
  fi
fi

echo "API:      $(out ApiBaseUrl)"
echo "Realtime: $(out RealtimeUrl)"
echo "Cognito:  $(out CognitoUserPoolId) / $(out CognitoClientId)"

if [ "${SKIP_SMOKE:-0}" != "1" ]; then
  (cd "$ROOT/services/realtime" && "$BUN" "$HERE/smoke.ts" "$OUT" "$STACK")
fi
