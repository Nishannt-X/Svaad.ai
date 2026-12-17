/**
 * Svaad realtime service: REST API (/v1/*) and the realtime WebSocket
 * (/v1/realtime) on one Bun server.
 */
import type { ServerMessage } from "@svaad/contracts";
import { restApi } from "./api/rest";
import { authenticate, type AuthUser } from "./auth";
import { config } from "./config";
import { log } from "./metrics";
import { Session, type SessionDeps } from "./session/session";

interface WsData {
  user: AuthUser;
  session?: Session;
}

export function startServer(port = config.port, sessionDeps: () => SessionDeps = () => ({})) {
  const app = restApi();
  const server = Bun.serve<WsData>({
    port,
    hostname: config.host,
    idleTimeout: 120,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/realtime") {
        const user = await authenticate(url.searchParams.get("token"));
        if (!user) return new Response(JSON.stringify({ error: { code: "unauthorized", message: "invalid token" } }), { status: 401 });
        if (srv.upgrade(req, { data: { user } })) return undefined;
        return new Response("expected websocket", { status: 426 });
      }
      if (url.pathname === "/" || url.pathname === "/healthz") return new Response("ok");
      if (url.pathname.startsWith("/v1")) {
        const sub = new Request(new URL(url.pathname.slice(3) + url.search, url.origin), req);
        return app.fetch(sub);
      }
      return new Response("not found", { status: 404 });
    },
    websocket: {
      maxPayloadLength: 4 * 1024 * 1024,
      idleTimeout: 120,
      open(ws) {
        const send = (m: ServerMessage) => {
          if (ws.readyState === 1) ws.send(JSON.stringify(m));
        };
        ws.data.session = new Session(ws.data.user.userId, send, sessionDeps());
      },
      message(ws, msg) {
        const s = ws.data.session!;
        if (typeof msg === "string") void s.onText(msg);
        else s.onAudio(new Uint8Array(msg));
      },
      close(ws) {
        void ws.data.session?.onClose();
      },
    },
  });
  log("server_start", { host: config.host, port: server.port, stage: config.stage, model: config.turnModel, store: config.store });
  return server;
}

if (import.meta.main) startServer();
