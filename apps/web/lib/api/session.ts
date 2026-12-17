import { replay } from "./replay";
import type { ClientMessageInput, ServerMessage } from "@svaad/contracts";
import { emptyLedger, ServerMessage as ServerEvent } from "@svaad/contracts";
import type { Recipe, Lang } from "../recipes";
import { currentUser, wsUrl } from "./index";
export type LinkSession = {
  send: (msg: ClientMessageInput | ArrayBuffer) => void;
  close: () => void;
};
export function openSession(
  lang: Lang,
  mode: "guide" | "capture",
  recipe: Recipe | undefined,
  emit: (e: ServerMessage) => void,
  failed: (message: string) => void,
): LinkSession {
  if (wsUrl) {
    const url = new URL(wsUrl);
    const token = currentUser()?.token;
    if (token) url.searchParams.set("token", token);
    const socket = new WebSocket(url);
    const send = (msg: ClientMessageInput | ArrayBuffer) => {
      if (
        socket.readyState === WebSocket.OPEN &&
        (!(msg instanceof ArrayBuffer) || ready)
      )
        socket.send(msg instanceof ArrayBuffer ? msg : JSON.stringify(msg));
    };
    let ready = false;
    let closed = false;
    socket.onopen = () =>
      send({ type: "session.start", lang, mode, recipeId: recipe?.id });
    socket.onmessage = (e) => {
      try {
        const event = ServerEvent.parse(JSON.parse(e.data));
        if (event.type === "session.ready") ready = true;
        emit(event);
      } catch {
        failed("Invalid session response · सत्र का उत्तर पढ़ा नहीं जा सका");
      }
    };
    socket.onerror = () => failed("Connection failed · कनेक्शन विफल");
    socket.onclose = () => {
      if (!closed) failed("Session disconnected · सत्र का कनेक्शन टूट गया");
    };
    return {
      send,
      close() {
        closed = true;
        socket.close();
      },
    };
  }
  const l = recipe?.ledger
    ? structuredClone(recipe.ledger)
    : emptyLedger(recipe?.id || crypto.randomUUID());
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const say = (en: string, hi: string) =>
    emit({
      type: "agent.say",
      lang,
      utteranceId: crypto.randomUUID(),
      text: lang === "hi" ? hi : en,
      intent: "ask",
    });
  const update = () => {
    l.version++;
    emit({ type: "ledger.update", ledger: structuredClone(l), changes: [] });
  };
  later(100, () =>
    emit({
      type: "session.ready",
      recipeId: l.id,
      sessionId: l.id,
      mode,
      ledger: structuredClone(l),
      providers: { stt: "demo", tts: "browser", llm: "script" },
      protocol: 1,
    }),
  );
  if (mode === "capture" && !recipe) {
    replay(l, later, emit, update, lang);
  } else if (mode === "capture")
    later(500, () => say("How much ghee did you use?", "आपने कितना घी डाला?"));
  return {
    send(msg) {
      if (msg instanceof ArrayBuffer) return;
      if (msg.type === "session.end")
        emit({
          type: "session.ended",
          recipeId: l.id,
          ledger: structuredClone(l),
        });
      if (msg.type === "text.input" && recipe) {
        const missing = l.ingredients.find(
          (i) => i.quantity.provenance === "missing",
        );
        if (missing) {
          missing.quantity.text = msg.text;
          missing.quantity.provenance = "said";
          update();
        }
      }
      if (msg.type === "camera.frame" && mode === "capture") {
        const step = l.steps.find((s) => s.id === msg.stepId) || l.steps.at(-1);
        if (step) {
          step.photos.push({
            id: crypto.randomUUID(),
            key: "local",
            url: "data:image/jpeg;base64," + msg.jpeg,
            stepId: step.id,
            source: "cook",
            caption: null,
            takenAt: new Date().toISOString(),
          });
          update();
        }
      }
      if (msg.type === "camera.frame" || msg.type === "camera.unavailable")
        emit({ type: "agent.state", state: "listening" });
    },
    close() {
      timers.forEach(clearTimeout);
    },
  };
}
