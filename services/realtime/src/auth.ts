/**
 * Auth. Accepted tokens, in order:
 *  1. `dev:<userId>` when AUTH_MODE=dev (local development only).
 *  2. Built-in tokens (HS256 JWT signed with AUTH_SECRET) issued by
 *     /v1/auth/login, used when Cognito is not available in the account.
 *  3. Cognito ID tokens, verified against the user pool JWKS.
 */
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";

export interface AuthUser {
  userId: string;
  name?: string;
  email?: string;
}

let verifier: { verify(token: string): Promise<Record<string, unknown>> } | null = null;
function cognito() {
  if (!config.cognitoUserPoolId || !config.cognitoClientId) return null;
  verifier ??= CognitoJwtVerifier.create({
    userPoolId: config.cognitoUserPoolId,
    clientId: config.cognitoClientId,
    tokenUse: "id",
  }) as unknown as { verify(token: string): Promise<Record<string, unknown>> };
  return verifier;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Signs a built-in token (HS256 JWT). */
export function signLocalToken(user: AuthUser, ttlSec = 30 * 24 * 3600): { token: string; expiresAt: string } {
  if (!config.authSecret) throw new Error("AUTH_SECRET is not set");
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ sub: user.userId, name: user.name, email: user.email, iss: "svaad", exp }));
  const sig = b64url(createHmac("sha256", config.authSecret).update(`${head}.${body}`).digest());
  return { token: `${head}.${body}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}

function verifyLocalToken(token: string): AuthUser | null {
  if (!config.authSecret) return null;
  const [head, body, sig] = token.split(".");
  if (!head || !body || !sig) return null;
  const want = createHmac("sha256", config.authSecret).update(`${head}.${body}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString());
    if (claims.iss !== "svaad" || typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
    return { userId: String(claims.sub), name: claims.name, email: claims.email };
  } catch {
    return null;
  }
}

export async function authenticate(token: string | null | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  if (token.startsWith("dev:")) {
    if (config.authMode !== "dev") return null;
    const id = token.slice(4).replace(/[^\w.-]/g, "").slice(0, 64);
    return id ? { userId: `dev-${id}`, name: id } : null;
  }
  const local = verifyLocalToken(token);
  if (local) return local;
  const v = cognito();
  if (!v) return null;
  try {
    const claims = await v.verify(token);
    return {
      userId: String(claims.sub),
      name: (claims.name as string) ?? (claims["cognito:username"] as string) ?? undefined,
      email: (claims.email as string) ?? undefined,
    };
  } catch {
    return null;
  }
}

export function bearer(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1]!.trim() : null;
}
