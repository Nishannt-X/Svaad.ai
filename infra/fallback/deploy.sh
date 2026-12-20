#!/usr/bin/env bash
# Fallback deployment for accounts where CloudFormation/ECS/DynamoDB/Cognito are
# denied by a service control policy. Uses only services the account allows:
#   Amazon S3 (records, photos, books), AWS IAM (service user for Bedrock + S3),
#   Amazon Lightsail (instance running the Bun service, distribution for HTTPS/WSS),
#   Amazon Bedrock (brain), Amazon CloudWatch (PutMetricData).
#
# Idempotent: re-run to redeploy the current git HEAD.
#   AWS_PROFILE=kitchen-feasibility infra/fallback/deploy.sh [stage]
#
# Secrets never touch the repo: generated credentials live in ~/.svaad/<stage>/,
# speech keys are read from services/realtime/.env.local.
set -euo pipefail

STAGE="${1:-dev}"
REGION="${AWS_REGION:-us-east-1}"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
NAME="svaad-$STAGE"
BUCKET="$NAME-media-$ACCOUNT"
IAM_USER="$NAME-service"
INSTANCE="$NAME-realtime"
STATIC_IP="$NAME-ip"
DIST="$NAME-edge"
STATE="$HOME/.svaad/$STAGE"
WEB_ORIGINS="${WEB_ORIGINS:-*}"
mkdir -p "$STATE" && chmod 700 "$STATE"

log() { printf '\033[1;33m==> %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- S3
log "S3 bucket $BUCKET"
if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  if [ "$REGION" = "us-east-1" ]; then aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null; fi
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
ORIGINS_JSON="$(printf '%s' "$WEB_ORIGINS" | python3 -c 'import sys,json;print(json.dumps(sys.stdin.read().split(",")))')"
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "{\"CORSRules\":[{\"AllowedMethods\":[\"GET\",\"PUT\"],\"AllowedOrigins\":$ORIGINS_JSON,\"AllowedHeaders\":[\"*\"],\"MaxAgeSeconds\":3000}]}"

# ---------------------------------------------------------------- IAM service user (Lightsail has no instance roles)
log "IAM user $IAM_USER"
aws iam get-user --user-name "$IAM_USER" >/dev/null 2>&1 || aws iam create-user --user-name "$IAM_USER" --tags Key=project,Value=svaad >/dev/null
POLICY=$(cat <<JSON
{"Version":"2012-10-17","Statement":[
 {"Sid":"Bedrock","Effect":"Allow","Action":["bedrock:InvokeModel","bedrock:InvokeModelWithResponseStream","bedrock:Converse","bedrock:ConverseStream"],
  "Resource":["arn:aws:bedrock:*::foundation-model/*","arn:aws:bedrock:*:$ACCOUNT:inference-profile/*"]},
 {"Sid":"Media","Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject"],"Resource":"arn:aws:s3:::$BUCKET/*"},
 {"Sid":"MediaList","Effect":"Allow","Action":["s3:ListBucket"],"Resource":"arn:aws:s3:::$BUCKET"},
 {"Sid":"Metrics","Effect":"Allow","Action":["cloudwatch:PutMetricData"],"Resource":"*","Condition":{"StringEquals":{"cloudwatch:namespace":"Svaad"}}}
]}
JSON
)
aws iam put-user-policy --user-name "$IAM_USER" --policy-name svaad-service --policy-document "$POLICY"
if [ ! -s "$STATE/aws.env" ]; then
  log "creating access key (stored in $STATE/aws.env)"
  aws iam create-access-key --user-name "$IAM_USER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text \
    | awk '{print "AWS_ACCESS_KEY_ID="$1"\nAWS_SECRET_ACCESS_KEY="$2}' > "$STATE/aws.env"
  chmod 600 "$STATE/aws.env"
fi
[ -s "$STATE/auth_secret" ] || { openssl rand -hex 32 > "$STATE/auth_secret"; chmod 600 "$STATE/auth_secret"; }

# ---------------------------------------------------------------- Lightsail instance
log "Lightsail instance $INSTANCE"
if ! aws lightsail get-instance --instance-name "$INSTANCE" >/dev/null 2>&1; then
  aws lightsail create-instances --instance-names "$INSTANCE" --availability-zone "${REGION}a" \
    --blueprint-id debian_12 --bundle-id "${BUNDLE:-small_3_0}" \
    --user-data "file://$ROOT/infra/fallback/user-data.sh" --tags key=project,value=svaad >/dev/null
fi
for i in $(seq 1 60); do
  st=$(aws lightsail get-instance --instance-name "$INSTANCE" --query 'instance.state.name' --output text)
  [ "$st" = "running" ] && break; sleep 5
done
aws lightsail get-static-ip --static-ip-name "$STATIC_IP" >/dev/null 2>&1 || aws lightsail allocate-static-ip --static-ip-name "$STATIC_IP" >/dev/null
attached=$(aws lightsail get-static-ip --static-ip-name "$STATIC_IP" --query 'staticIp.attachedTo' --output text)
[ "$attached" = "$INSTANCE" ] || aws lightsail attach-static-ip --static-ip-name "$STATIC_IP" --instance-name "$INSTANCE" >/dev/null
IP=$(aws lightsail get-static-ip --static-ip-name "$STATIC_IP" --query 'staticIp.ipAddress' --output text)
aws lightsail put-instance-public-ports --instance-name "$INSTANCE" --port-infos fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp >/dev/null

KEY="$STATE/lightsail.pem"
if [ ! -s "$KEY" ]; then
  aws lightsail download-default-key-pair --query privateKeyBase64 --output text > "$KEY"; chmod 600 "$KEY"
fi
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$STATE/known_hosts" -o ConnectTimeout=10 admin@"$IP")
log "waiting for SSH and bootstrap on $IP"
for i in $(seq 1 60); do "${SSH[@]}" 'test -f /var/lib/svaad-bootstrapped' 2>/dev/null && break; sleep 10; done

# ---------------------------------------------------------------- Distribution (HTTPS + WSS)
log "Lightsail distribution $DIST"
if ! aws lightsail get-distributions --distribution-name "$DIST" >/dev/null 2>&1; then
  aws lightsail create-distribution --distribution-name "$DIST" --bundle-id small_1_0 \
    --origin "name=$INSTANCE,regionName=$REGION,protocolPolicy=http-only" \
    --default-cache-behavior behavior=dont-cache \
    --cache-behavior-settings '{"allowedHTTPMethods":"GET,HEAD,OPTIONS,PUT,PATCH,POST,DELETE","cachedHTTPMethods":"GET,HEAD","forwardedHeaders":{"option":"all"},"forwardedCookies":{"option":"all"},"forwardedQueryStrings":{"option":true},"defaultTTL":0,"minimumTTL":0,"maximumTTL":0}' \
    --ip-address-type ipv4 >/dev/null
fi
DOMAIN=$(aws lightsail get-distributions --distribution-name "$DIST" --query 'distributions[0].domainName' --output text)

# ---------------------------------------------------------------- App
log "deploying $(git -C "$ROOT" rev-parse --short HEAD)"
TAR="$STATE/app.tgz"
git -C "$ROOT" archive --format=tar.gz -o "$TAR" HEAD packages/contracts services/realtime
ENVF="$STATE/svaad.env"
{
  echo "STAGE=$STAGE"; echo "PORT=80"; echo "AWS_REGION=$REGION"
  echo "STORE=s3"; echo "MEDIA_BUCKET=$BUCKET"; echo "DATA_BUCKET=$BUCKET"
  echo "AUTH_MODE=local"; echo "AUTH_SECRET=$(cat "$STATE/auth_secret")"
  echo "PUBLIC_BASE_URL=https://$DOMAIN"; echo "METRICS_MODE=api"; echo "METRICS_NAMESPACE=Svaad"
  echo "CHROME_PATH=/usr/bin/chromium"; echo "APP_VERSION=$(git -C "$ROOT" rev-parse --short HEAD)"
  cat "$STATE/aws.env"
  # Speech keys and model overrides from the local env file, if present.
  if [ -f "$ROOT/services/realtime/.env.local" ]; then
    grep -E '^(GNANI_API_KEY|GNANI_TTS_VOICE|GNANI_TTS_MODEL|SARVAM_API_KEY|TURN_MODEL|SCRIBE_MODEL|VISION_MODEL|GUIDE_MODEL|GUIDE_VISION_MODEL|GUIDE_TIMEOUT_MS)=' "$ROOT/services/realtime/.env.local" || true
  fi
} > "$ENVF"
chmod 600 "$ENVF"
scp -q -i "$KEY" -o UserKnownHostsFile="$STATE/known_hosts" "$TAR" "$ENVF" admin@"$IP":/tmp/
"${SSH[@]}" 'set -e
  sudo install -m 600 -o root /tmp/svaad.env /etc/svaad.env && rm /tmp/svaad.env
  sudo rm -rf /opt/svaad/next && sudo mkdir -p /opt/svaad/next
  sudo tar -xzf /tmp/app.tgz -C /opt/svaad/next && rm /tmp/app.tgz
  sudo chown -R svaad:svaad /opt/svaad/next
  sudo -u svaad bash -lc "cd /opt/svaad/next/services/realtime && ~/.bun/bin/bun install --production --frozen-lockfile >/dev/null"
  sudo rm -rf /opt/svaad/prev && { [ -d /opt/svaad/current ] && sudo mv /opt/svaad/current /opt/svaad/prev || true; }
  sudo mv /opt/svaad/next /opt/svaad/current
  sudo systemctl restart svaad'
for i in $(seq 1 30); do curl -sf "http://$IP/healthz" >/dev/null && break; sleep 2; done
curl -sf "http://$IP/v1/health" && echo
log "done"
echo "API:      https://$DOMAIN/v1"
echo "Realtime: wss://$DOMAIN/v1/realtime"
echo "Origin:   http://$IP"
