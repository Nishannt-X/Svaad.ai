/**
 * Post-deploy smoke test against the real stack (CloudFront → ALB → Fargate,
 * Cognito, DynamoDB, S3, Bedrock).
 *
 *   bun infra/smoke.ts infra/cdk.out/outputs-dev.json Svaad-dev
 *
 * Creates a throwaway Cognito user, exercises REST, a presigned S3 upload and
 * one realtime brain turn over WSS, checks that dev tokens are refused, then
 * deletes the recipe and the user. Needs the AWS CLI with the deploy profile.
 * Exits non-zero on the first failure.
 */
const [outFile, stack] = process.argv.slice(2);
if (!outFile || !stack) throw new Error("usage: bun smoke.ts <outputs.json> <stack>");
const outs = (await Bun.file(outFile).json())[stack] as Record<string, string>;
const api = outs.ApiBaseUrl!;
const wss = outs.RealtimeUrl!;
const root = api.replace(/\/v1$/, "");
const region = process.env.CDK_DEPLOY_REGION ?? "ap-southeast-2";
const results: [string, boolean, string][] = [];

function check(name: string, ok: boolean, detail = "") {
  results.push([name, ok, detail]);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  if (!ok) throw new Error(`smoke failed at ${name}`);
}

async function aws(...args: string[]) {
  const p = Bun.spawn(["aws", ...args, "--region", region, "--output", "json"], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`aws ${args[0]} ${args[1]} failed: ${err.slice(0, 300)}`);
  return out ? JSON.parse(out) : null;
}

const email = `smoke-${Date.now()}@example.com`;
const password = `Smoke-${crypto.randomUUID()}`;
let token = "";
let recipeId = "";
const t0 = performance.now();

try {
  // 1. Health through CloudFront.
  const hz = await fetch(`${root}/healthz`);
  check("healthz", hz.ok && (await hz.text()) === "ok", `status ${hz.status}`);
  const health = (await (await fetch(`${api}/health`)).json()) as { ok: boolean; providers: Record<string, string> };
  check("health", health.ok === true, JSON.stringify(health.providers));

  // 2. Auth mode and refusal of dev tokens.
  const cfg = (await (await fetch(`${api}/auth/config`)).json()) as { mode: string; cognito: { region: string } | null };
  check("auth mode is cognito", cfg.mode === "cognito" && cfg.cognito?.region === region, cfg.mode);
  const devRest = await fetch(`${api}/recipes`, { headers: { Authorization: "Bearer dev:smoke" } });
  check("dev token refused (REST)", devRest.status === 401, `status ${devRest.status}`);
  const devWs = await new Promise<boolean>((resolve) => {
    const ws = new WebSocket(`${wss}?token=dev:smoke`);
    ws.onopen = () => (ws.close(), resolve(false));
    ws.onerror = () => resolve(true);
    setTimeout(() => resolve(false), 8000);
  });
  check("dev token refused (WebSocket)", devWs);
  const signup = await fetch(`${api}/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, displayName: "x" }) });
  check("built-in signup disabled", signup.status === 404, `status ${signup.status}`);

  // 3. Real Cognito user and ID token.
  await aws("cognito-idp", "admin-create-user", "--user-pool-id", outs.CognitoUserPoolId!, "--username", email, "--message-action", "SUPPRESS", "--user-attributes", `Name=email,Value=${email}`, "Name=email_verified,Value=true");
  await aws("cognito-idp", "admin-set-user-password", "--user-pool-id", outs.CognitoUserPoolId!, "--username", email, "--password", password, "--permanent");
  const auth = await aws("cognito-idp", "initiate-auth", "--client-id", outs.CognitoClientId!, "--auth-flow", "USER_PASSWORD_AUTH", "--auth-parameters", `USERNAME=${email},PASSWORD=${password}`);
  token = auth.AuthenticationResult.IdToken;
  check("cognito sign-in", !!token);
  const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  // 4. REST + DynamoDB.
  const me = await fetch(`${api}/me`, { headers: h });
  check("GET /me", me.ok, `status ${me.status}`);
  const created = await fetch(`${api}/recipes`, { method: "POST", headers: h, body: JSON.stringify({ language: "hi" }) });
  const recipe = (await created.json()) as { recipeId: string };
  recipeId = recipe.recipeId;
  check("POST /recipes", created.status === 201 && !!recipeId, recipeId);

  // 5. Realtime brain turn over WSS (Bedrock), text path.
  const turn = await new Promise<{ say: string; dish: string; ms: number }>((resolve, reject) => {
    const ws = new WebSocket(`${wss}?token=${encodeURIComponent(token)}`);
    let sent = 0;
    let say = "";
    const timer = setTimeout(() => (ws.close(), reject(new Error("realtime turn timed out"))), 45000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "session.start", lang: "hi", mode: "capture", recipeId, tts: false }));
    ws.onerror = () => reject(new Error("websocket error"));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type === "error" && !m.retryable) reject(new Error(`server error ${m.code}: ${m.message}`));
      if (m.type === "session.ready") {
        sent = performance.now();
        ws.send(JSON.stringify({ type: "text.input", text: "नाम की ज़रूरत नहीं, आज मैं पोहा बनाना सिखाऊँगी।" }));
      }
      if (m.type === "agent.say" && sent && m.intent !== "greet") say ||= m.text;
      if (m.type === "ledger.update" && sent && (m.ledger.dish.name.en || m.ledger.dish.name.hi)) {
        clearTimeout(timer);
        ws.send(JSON.stringify({ type: "session.end" }));
        setTimeout(() => ws.close(), 500);
        resolve({ say, dish: m.ledger.dish.name.en || m.ledger.dish.name.hi, ms: Math.round(performance.now() - sent) });
      }
    };
  });
  check("realtime turn (Bedrock)", /poha|पोहा/i.test(turn.dish), `dish=${turn.dish}, ${turn.ms} ms, say="${turn.say}"`);

  // 6. Presigned S3 upload.
  const up = await fetch(`${api}/recipes/${recipeId}/photos/upload-url`, { method: "POST", headers: h, body: JSON.stringify({ contentType: "image/jpeg" }) });
  const upj = (await up.json()) as { uploadUrl: string; headers: Record<string, string>; photo: { url: string } };
  const put = await fetch(upj.uploadUrl, { method: "PUT", headers: upj.headers, body: new Uint8Array(1200).fill(255) });
  check("presigned S3 upload", up.ok && put.ok, `put ${put.status}`);
  const get = await fetch(upj.photo.url);
  check("presigned S3 read", get.ok, `get ${get.status}`);
} finally {
  if (recipeId && token) await fetch(`${api}/recipes/${recipeId}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  if (token) await aws("cognito-idp", "admin-delete-user", "--user-pool-id", outs.CognitoUserPoolId!, "--username", email).catch(() => {});
  const failed = results.filter((r) => !r[1]).length;
  console.log(`smoke: ${results.length - failed}/${results.length} passed in ${Math.round((performance.now() - t0) / 1000)} s`);
}
