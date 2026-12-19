import { afterAll, beforeEach, describe, expect, test } from "bun:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
});

const { ApiError, keepSignedIn, request } = await import("../lib/api/service");

const jwt = (expInMs: number, tag: string) =>
  ["h", btoa(JSON.stringify({ exp: Math.floor((Date.now() + expInMs) / 1000), tag })).replace(/=+$/, ""), "s"].join(".");
const user = () => JSON.parse(store.get("svaad2.user") ?? "null");
const signIn = (token: string, refreshToken?: string) =>
  store.set("svaad2.user", JSON.stringify({ id: "u1", name: "Chirrag", email: "c@example.com", token, refreshToken }));

let refreshOk = true;
let accepted = "";
let duringRefresh: (() => void) | undefined;
const seen: string[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  if (u.endsWith("/v1/auth/config")) return Response.json({ mode: "cognito", cognito: { region: "test-region", clientId: "client" } });
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.includes("cognito-idp")) {
    seen.push("refresh");
    duringRefresh?.();
    if (!refreshOk) return Response.json({ message: "Refresh Token has expired" }, { status: 400 });
    accepted = jwt(3_600_000, "renewed");
    return Response.json({ AuthenticationResult: { IdToken: accepted } });
  }
  seen.push(u);
  return headers.Authorization === "Bearer " + accepted
    ? Response.json({ ok: true })
    : Response.json({ error: { code: "unauthorized", message: "sign in required" } }, { status: 401 });
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

beforeEach(() => {
  store.clear();
  seen.length = 0;
  refreshOk = true;
  accepted = "";
  duringRefresh = undefined;
});

describe("sign-in renewal", () => {
  test("a token close to expiry is renewed before the request goes out", async () => {
    signIn(jwt(60_000, "old"), "refresh-1");
    expect(await request<{ ok: boolean }>("/v1/purchases")).toEqual({ ok: true });
    expect(seen).toEqual(["refresh", "/v1/purchases"]);
    expect(user().token).toBe(accepted);
    expect(user().refreshToken).toBe("refresh-1");
  });

  test("a refused token is renewed once and the request retried", async () => {
    signIn(jwt(3_600_000, "revoked"), "refresh-1");
    expect(await request<{ ok: boolean }>("/v1/purchases")).toEqual({ ok: true });
    expect(seen).toEqual(["/v1/purchases", "refresh", "/v1/purchases"]);
  });

  test("an expired sign-in that can't be renewed signs out with a clear message", async () => {
    signIn(jwt(-60_000, "old"));
    const err = (await request("/v1/marketplace/listings/l1/purchase", { method: "POST" }).catch((e: unknown) => e)) as InstanceType<typeof ApiError>;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("session_expired");
    expect(user()).toBeNull();
  });

  test("a failed renewal of an expired token signs out on load", async () => {
    refreshOk = false;
    signIn(jwt(-60_000, "old"), "refresh-1");
    expect(await keepSignedIn()).toBeNull();
    expect(user()).toBeNull();
  });

  test("a purchase is never retried under a replacement sign-in", async () => {
    const path = "/v1/marketplace/listings/l1/purchase";
    const replacement = jwt(3_600_000, "new-sign-in");
    signIn(jwt(3_600_000, "revoked"), "refresh-1");
    duringRefresh = () => signIn(replacement, "refresh-2");

    await expect(request(path, { method: "POST" })).rejects.toMatchObject({ code: "session_expired" });
    expect(seen).toEqual([path, "refresh"]);
    expect(user().token).toBe(replacement);
  });

  test("a token with plenty of time left is left alone", async () => {
    const token = jwt(3_600_000, "fine");
    signIn(token, "refresh-1");
    expect((await keepSignedIn())?.token).toBe(token);
    expect(seen).toEqual([]);
  });
});
