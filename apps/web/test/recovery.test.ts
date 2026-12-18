import { afterAll, describe, expect, test } from "bun:test";
import { serviceClient } from "../lib/api/service";

const originalFetch = globalThis.fetch;
const calls: { action: string; body: Record<string, string> }[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).endsWith("/v1/auth/config")) return Response.json({ mode: "cognito", cognito: { region: "test-region", clientId: "client" } });
  const action = (init?.headers as Record<string, string>)["X-Amz-Target"].split(".").pop()!;
  calls.push({ action, body: JSON.parse(String(init?.body)) });
  return Response.json({});
}) as typeof fetch;
afterAll(() => { globalThis.fetch = originalFetch; });

describe("Cognito recovery", () => {
  test("sends verification and reset requests with the correct details", async () => {
    await serviceClient.resendConfirmation!("cook@example.com");
    await serviceClient.forgotPassword!("cook@example.com");
    await serviceClient.resetPassword!("cook@example.com", "123456", "newpassword");
    expect(calls).toEqual([
      { action: "ResendConfirmationCode", body: { ClientId: "client", Username: "cook@example.com" } },
      { action: "ForgotPassword", body: { ClientId: "client", Username: "cook@example.com" } },
      { action: "ConfirmForgotPassword", body: { ClientId: "client", Username: "cook@example.com", ConfirmationCode: "123456", Password: "newpassword" } },
    ]);
  });
});
