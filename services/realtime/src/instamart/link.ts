/**
 * Linking a Svaad account to the cook's Swiggy account, and the Instamart
 * tools to use for her.
 *
 * Live and staging: OAuth 2.1 with PKCE against Swiggy's MCP auth server.
 * Svaad registers itself once (Dynamic Client Registration, remembered in the
 * store), sends her to Swiggy's sign-in page (phone + OTP happen there, never
 * here), and finishes the link only when the signed-in Svaad account that
 * started it sends back the code (the callback page hands it to the opener
 * window; see api/instamart.ts). Her tokens are kept sealed (AES-256-GCM,
 * bound to her account id) in the store and refreshed shortly before they
 * expire; the refresh token rotates on every refresh. Tokens never reach the
 * browser or the logs.
 * https://mcp.swiggy.com/builders/docs/start/authenticate/
 *
 * Demo: a pretend Instamart per account (instamart-demo.ts), linked on tap.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { InstamartError, type InstamartStatus, type InstamartTools } from "@svaad/contracts/instamart";
import { demoInstamart } from "@svaad/contracts/instamart-demo";
import { getApp } from "../app/context";
import { config } from "../config";
import { log } from "../metrics";
import { NO_RESEND, SwiggyAuthError, SwiggyMcp } from "./mcp";

interface Tokens { access: string; refresh: string | null; expiresAt: number }

const DEV_SECRET = "dev-only-insecure-secret";
/** Refresh this long before expiry, so an order never starts on a token about to lapse. */
const REFRESH_MARGIN = 5 * 60_000;

const origin = () => new URL(config.instamartMcpUrl).origin;
export const redirectUri = () => `${config.publicBaseUrl.replace(/\/$/, "")}/v1/instamart/callback`;
const reconnect = () => new InstamartError("reconnect", "Your Swiggy sign-in has expired. Connect Swiggy again.", 409);

// ---------------------------------------------------------------- sealing

function key() {
  const secret = config.instamartTokenKey;
  if (!secret) throw new InstamartError("off", "Instamart is not set up on this server.", 503);
  if (secret === DEV_SECRET && config.instamartMode !== "demo")
    throw new InstamartError("off", "Set INSTAMART_TOKEN_KEY (or AUTH_SECRET) before linking real Swiggy accounts.", 503);
  return Buffer.from(hkdfSync("sha256", secret, "svaad-instamart", "swiggy-tokens", 32));
}

/** Bound to the account: a sealed link copied to another account does not open. */
const aad = (userId: string) => Buffer.from(`svaad-instamart:${userId}`, "utf8");

export function seal(tokens: Tokens, userId: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(aad(userId));
  const body = Buffer.concat([c.update(JSON.stringify(tokens), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export function unseal(sealed: string, userId: string): Tokens | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    d.setAAD(aad(userId));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as Tokens;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- OAuth server

type Meta = { authorization_endpoint: string; token_endpoint: string; registration_endpoint?: string };
let meta: Meta | null = null;
let clientId: string | null = null;

async function metadata(): Promise<Meta> {
  if (meta) return meta;
  try {
    const res = await fetch(`${origin()}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const m = await res.json() as Meta;
      if (m.authorization_endpoint && m.token_endpoint) return (meta = m);
    }
  } catch { /* fall back to the documented paths */ }
  return (meta = { authorization_endpoint: `${origin()}/auth/authorize`, token_endpoint: `${origin()}/auth/token`, registration_endpoint: `${origin()}/auth/register` });
}

/**
 * The registered client id lives in the store under a key no account id can
 * take, per auth server and redirect URI, so restarts reuse one registration.
 * A client id is public (PKCE, no secret).
 */
const clientKey = () => `__oauth_client__#${createHash("sha256").update(`${origin()} ${redirectUri()}`).digest("hex").slice(0, 24)}`;

/** Svaad's OAuth client id: configured, remembered, or registered once with Swiggy (RFC 7591). */
async function client(): Promise<string> {
  if (config.instamartClientId) return config.instamartClientId;
  if (clientId) return clientId;
  const store = getApp().store;
  const saved = await store.getInstamartLink(clientKey());
  if (saved?.sealed) return (clientId = saved.sealed);
  const m = await metadata();
  const res = await fetch(m.registration_endpoint ?? `${origin()}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Svaad",
      redirect_uris: [redirectUri()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "mcp:tools",
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) as { client_id?: string } | null : null;
  if (!body?.client_id) throw new InstamartError("upstream", "Swiggy did not accept Svaad's sign-in setup. Try again later.", 502);
  await store.putInstamartLink(clientKey(), { sealed: body.client_id, connectedAt: new Date().toISOString() });
  log("instamart_client_registered", { redirect: redirectUri() });
  return (clientId = body.client_id);
}

/** Grant errors that mean "link again". Anything else (429, a proxy's 403, 5xx, network) is passing. */
const FATAL_GRANT = new Set(["invalid_grant", "invalid_request", "invalid_client", "unauthorized_client"]);

/** New tokens; "invalid" when Swiggy refused the grant (link again); "transient" for anything that may pass. */
async function tokenRequest(body: Record<string, string>): Promise<Tokens | "invalid" | "transient"> {
  const m = await metadata();
  const res = await fetch(m.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res) return "transient";
  const t = await res.json().catch(() => null) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string } | null;
  if (!res.ok) return (res.status === 400 || res.status === 401) && FATAL_GRANT.has(t?.error ?? "") ? "invalid" : "transient";
  if (!t?.access_token) return "transient";
  return { access: t.access_token, refresh: t.refresh_token ?? null, expiresAt: Date.now() + (t.expires_in ?? 432_000) * 1000 };
}

// ---------------------------------------------------------------- authorization

/** state → who asked, and the PKCE verifier. Single process, ten minutes, one per account. */
const pending = new Map<string, { userId: string; verifier: string; at: number }>();
const PENDING_TTL = 10 * 60_000;

export async function authorizeUrl(userId: string): Promise<string> {
  const now = Date.now();
  for (const [s, p] of pending) if (now - p.at > PENDING_TTL || p.userId === userId) pending.delete(s);
  if (pending.size > 5000) pending.delete(pending.keys().next().value!);
  const id = await client();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  pending.set(state, { userId, verifier, at: now });
  const url = new URL((await metadata()).authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: id,
    redirect_uri: redirectUri(),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
    scope: "mcp:tools",
  }).toString();
  return url.toString();
}

/** Swiggy reported a failed sign-in: forget that attempt. */
export function dropPending(state: string) {
  pending.delete(state);
}

/**
 * Keeps her tokens, but only for the account that started this link. A link
 * started by one account and completed in another person's browser fails, so
 * nobody can attach someone else's Swiggy account to theirs.
 */
export async function finishAuthorization(state: string, code: string, userId: string): Promise<boolean> {
  const p = pending.get(state);
  if (!p || p.userId !== userId) return false;
  pending.delete(state);
  if (Date.now() - p.at > PENDING_TTL) return false;
  const tokens = await tokenRequest({ grant_type: "authorization_code", code, code_verifier: p.verifier, client_id: await client(), redirect_uri: redirectUri() });
  if (typeof tokens === "string") return false;
  await getApp().store.putInstamartLink(userId, { sealed: seal(tokens, userId), connectedAt: new Date().toISOString() });
  log("instamart_linked", {});
  return true;
}

async function storedTokens(userId: string) {
  const link = await getApp().store.getInstamartLink(userId);
  const tokens = link ? unseal(link.sealed, userId) : null;
  return link && tokens ? { link, tokens } : null;
}

/** One refresh at a time per account: the refresh token rotates, so a second concurrent refresh would fail. */
const refreshing = new Map<string, Promise<Tokens | null>>();

/**
 * Her access token, refreshed when it is near expiry, or when `failed` (the
 * token Swiggy just refused) is still the stored one. Null: link again.
 */
async function accessToken(userId: string, failed?: string): Promise<string | null> {
  const now = await storedTokens(userId);
  if (!now) return null;
  if (failed ? now.tokens.access !== failed : now.tokens.expiresAt - Date.now() > REFRESH_MARGIN) return now.tokens.access;
  let job = refreshing.get(userId);
  if (!job) {
    job = (async () => {
      // Read again inside the job: another request may have rotated it already.
      const latest = await storedTokens(userId);
      if (!latest) return null;
      if (latest.tokens.access !== now.tokens.access) return latest.tokens;
      if (!latest.tokens.refresh) return null;
      const next = await tokenRequest({ grant_type: "refresh_token", refresh_token: latest.tokens.refresh });
      const store = getApp().store;
      if (next === "transient") throw new InstamartError("upstream", "Could not reach Swiggy. Try again shortly.", 502);
      if (next === "invalid") {
        // Only drop the link if nobody replaced it meanwhile.
        const after = await storedTokens(userId);
        if (after && after.tokens.refresh === latest.tokens.refresh) await store.deleteInstamartLink(userId);
        return null;
      }
      // She may have disconnected while this ran: do not bring the link back.
      if (!(await store.getInstamartLink(userId))) return null;
      const tokens = { ...next, refresh: next.refresh ?? latest.tokens.refresh };
      await store.putInstamartLink(userId, { sealed: seal(tokens, userId), connectedAt: latest.link.connectedAt });
      return tokens;
    })().finally(() => refreshing.delete(userId));
    refreshing.set(userId, job);
  }
  return (await job)?.access ?? null;
}

// ---------------------------------------------------------------- tools

const demos = new Map<string, { tools: InstamartTools; linked: boolean }>();
function demoFor(userId: string) {
  let d = demos.get(userId);
  if (!d) {
    d = { tools: demoInstamart(), linked: false };
    demos.set(userId, d);
    if (demos.size > 5000) demos.delete(demos.keys().next().value!);
  }
  return d;
}

export async function linkStatus(userId: string | null): Promise<InstamartStatus> {
  const mode = config.instamartMode;
  if (mode === "off" || !userId) return { mode, connected: false };
  if (mode === "demo") return { mode, connected: demoFor(userId).linked };
  return { mode, connected: !!(await storedTokens(userId)) };
}

/** Starts linking. Null when there is nothing to open (demo links at once). */
export async function startLink(userId: string): Promise<string | null> {
  if (config.instamartMode === "off") throw new InstamartError("off", "Instamart ordering is turned off.", 403);
  if (config.instamartMode === "demo") {
    demoFor(userId).linked = true;
    return null;
  }
  key(); // fail early when tokens could not be stored
  return authorizeUrl(userId);
}

export async function unlink(userId: string) {
  if (config.instamartMode === "demo") {
    demos.delete(userId);
    return;
  }
  // Let a refresh in flight finish first, so it cannot write the link back afterwards.
  await refreshing.get(userId)?.catch(() => null);
  const access = await accessToken(userId).catch(() => null);
  if (access) {
    // Revoke on Swiggy's side too; dropping our copy matters more, so failures are ignored.
    await fetch(`${origin()}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }
  await getApp().store.deleteInstamartLink(userId);
}

/**
 * The Instamart tools for this account. A token Swiggy refused before the
 * call ran is refreshed and the call sent again, except for checkout and
 * confirm_order, which are never sent twice: she reconnects and reviews.
 */
export async function toolsFor(userId: string): Promise<InstamartTools> {
  if (config.instamartMode === "off") throw new InstamartError("off", "Instamart ordering is turned off.", 403);
  if (config.instamartMode === "demo") {
    const d = demoFor(userId);
    if (!d.linked) throw new InstamartError("not_connected", "Connect Swiggy first.", 409);
    return d.tools;
  }
  const first = await accessToken(userId);
  if (!first) throw new InstamartError("not_connected", "Connect Swiggy first.", 409);
  let token = first;
  return {
    demo: false,
    async call(name, args) {
      try {
        return await new SwiggyMcp(config.instamartMcpUrl, token).call(name, args);
      } catch (e) {
        if (!(e instanceof SwiggyAuthError)) throw e;
        const next = await accessToken(userId, token);
        if (!next) throw reconnect();
        token = next;
        if (NO_RESEND.has(name)) throw reconnect();
        try {
          return await new SwiggyMcp(config.instamartMcpUrl, token).call(name, args);
        } catch (again) {
          if (again instanceof SwiggyAuthError) throw reconnect();
          throw again;
        }
      }
    },
  };
}

/** For tests. */
export function resetInstamartLinks() {
  demos.clear();
  pending.clear();
  refreshing.clear();
  meta = null;
  clientId = null;
}
