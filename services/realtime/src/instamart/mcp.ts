/**
 * A small client for Swiggy's Instamart MCP server (Streamable HTTP,
 * JSON-RPC 2.0): initialize once per access token, then tools/call. Replies
 * come as JSON or as a server-sent event stream; both are read here.
 *
 * Results follow Swiggy's "read tool results" contract: data from
 * structuredContent, else the JSON envelope in the first text block; a failed
 * call (isError or success:false) throws with Swiggy's message.
 * https://mcp.swiggy.com/builders/docs/build/read-tool-results/
 */
import { InstamartError, type InstamartTools } from "@svaad/contracts/instamart";

/**
 * The access token was refused before the call ran (HTTP 401/419 from the
 * gateway, or JSON-RPC -32001 on a call that changes nothing): refresh it, or
 * link Swiggy again.
 */
export class SwiggyAuthError extends Error {}

/**
 * Calls that place or finish an order. Swiggy does not de-duplicate them and
 * asks clients never to resend them automatically, so no signal here (a lost
 * MCP session, a -32001 that could also be a timeout) leads to a second send.
 */
export const NO_RESEND: ReadonlySet<string> = new Set(["checkout", "confirm_order"]);

const PROTOCOL = "2025-06-18";
const sessions = new Map<string, { id: string | null; at: number }>();
const SESSION_TTL = 10 * 60_000;

type Rpc = { jsonrpc: "2.0"; id?: number; result?: unknown; error?: { code: number; message: string } };

let nextId = 1;

async function readRpc(res: Response, id: number): Promise<Rpc | null> {
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("text/event-stream")) {
    // Each event's data lines form one JSON-RPC message; take ours.
    const text = await res.text();
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      try {
        const msg = JSON.parse(data) as Rpc;
        if (msg.id === id) return msg;
      } catch { /* keep looking */ }
    }
    return null;
  }
  if (type.includes("application/json")) return (await res.json()) as Rpc;
  return null;
}

function retryAfter(res: Response) {
  const s = Number(res.headers.get("retry-after"));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 120) : 10;
}

/** Turns a CallToolResult into its data, or throws Swiggy's message. */
export function toolData(result: unknown): unknown {
  const r = (result ?? {}) as { structuredContent?: unknown; content?: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content?.find(b => b.type === "text")?.text;
  let envelope: Record<string, unknown> | undefined;
  try {
    const parsed = text ? JSON.parse(text) : undefined;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) envelope = parsed;
  } catch { /* prose summary */ }
  const structured = r.structuredContent as Record<string, unknown> | undefined;
  const failed = (p?: Record<string, unknown>) => p?.success === false && p?.error != null;
  if (r.isError || failed(structured) || failed(envelope)) {
    const error = (structured?.error ?? envelope?.error) as { message?: string } | string | undefined;
    const message = (typeof error === "string" ? error : error?.message) || text || "Instamart could not do that.";
    throw new InstamartError("upstream", message.slice(0, 300), 400);
  }
  // Swiggy asks clients to show its own confirmation text (checkout): keep it next to the data.
  const message = typeof envelope?.message === "string" ? envelope.message : !envelope && text ? text : undefined;
  if (structured && typeof structured === "object" && Object.keys(structured).length)
    return message && !("message" in structured) ? { ...structured, message } : structured;
  if (envelope) {
    const { success: _s, message: _m, data, ...siblings } = envelope;
    if (data === undefined) return { ...siblings, ...(message ? { message } : {}) };
    return data && typeof data === "object" && !Array.isArray(data) ? { ...siblings, ...data, ...(message ? { message } : {}) } : data;
  }
  throw new InstamartError("upstream", "Instamart sent no data.", 502);
}

export class SwiggyMcp implements InstamartTools {
  readonly demo = false;
  constructor(private url: string, private token: string, private fetcher: typeof fetch = fetch) {}

  private async post(body: object, session: string | null, timeoutMs: number) {
    let res: Response;
    try {
      res = await this.fetcher(this.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": PROTOCOL,
          ...(session ? { "Mcp-Session-Id": session } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new InstamartError("upstream", "Could not reach Instamart.", 502);
    }
    if (res.status === 401 || res.status === 419) throw new SwiggyAuthError("swiggy_auth");
    if (res.status === 429) throw new InstamartError("rate_limited", `Instamart is busy. Try again in ${retryAfter(res)} seconds.`, 429);
    return res;
  }

  private async session(fresh = false): Promise<string | null> {
    const cached = sessions.get(this.token);
    if (!fresh && cached && Date.now() - cached.at < SESSION_TTL) return cached.id;
    const id = nextId++;
    const res = await this.post({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "svaad", version: "0.1.0" } } }, null, 15_000);
    if (!res.ok) throw new InstamartError("upstream", "Instamart did not start a session.", 502);
    const rpc = await readRpc(res, id);
    if (rpc?.error?.code === -32001) throw new SwiggyAuthError("swiggy_auth");
    const sid = res.headers.get("mcp-session-id");
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, sid, 10_000).then(r => r.body?.cancel()).catch(() => {});
    sessions.set(this.token, { id: sid, at: Date.now() });
    if (sessions.size > 2000) sessions.delete(sessions.keys().next().value!);
    return sid;
  }

  async call(name: string, args: Record<string, unknown>, retried = false): Promise<unknown> {
    const sid = await this.session(retried);
    const id = nextId++;
    // check_payment_status long-polls for ~19 s.
    const res = await this.post({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, sid, 40_000);
    if (res.status === 404 && NO_RESEND.has(name)) throw new InstamartError("upstream", "Instamart lost track of the request.", 502);
    if (res.status === 404 && sid && !retried) {
      // MCP answers 404 for an expired session: the call did not run, so start a new session and send it again.
      sessions.delete(this.token);
      return this.call(name, args, true);
    }
    if (res.status >= 500) throw new InstamartError("upstream", "Instamart had a problem. Try again shortly.", 502);
    const rpc = await readRpc(res, id);
    if (!rpc) throw new InstamartError("upstream", "Instamart sent an unreadable reply.", 502);
    if (rpc.error) {
      // -32001 is also the MCP SDK's request-timeout code: for an order it does not prove the call never ran.
      if (rpc.error.code === -32001 && NO_RESEND.has(name)) throw new InstamartError("upstream", "Instamart did not answer in time.", 502);
      if (rpc.error.code === -32001) throw new SwiggyAuthError("swiggy_auth");
      if (rpc.error.code === -32000 && /too many|rate/i.test(rpc.error.message)) throw new InstamartError("rate_limited", "Instamart is busy. Try again in a minute.", 429);
      if (rpc.error.code === -32003) throw new InstamartError("reconnect", "Swiggy did not allow this. Connect Swiggy again.", 409);
      throw new InstamartError("upstream", (rpc.error.message || "Instamart could not do that.").slice(0, 300), rpc.error.code === -32603 ? 502 : 400);
    }
    return toolData(rpc.result);
  }
}
