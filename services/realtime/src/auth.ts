/**
 * Auth: Cognito ID tokens (verified with aws-jwt-verify against the user pool
 * JWKS). In dev mode, `dev:<userId>` tokens are accepted as well.
 */
import { CognitoJwtVerifier } from "aws-jwt-verify";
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

export async function authenticate(token: string | null | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  if (token.startsWith("dev:")) {
    if (config.authMode !== "dev") return null;
    const id = token.slice(4).replace(/[^\w.-]/g, "").slice(0, 64);
    return id ? { userId: `dev-${id}`, name: id } : null;
  }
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
