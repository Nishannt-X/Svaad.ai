// Interactive terminal client for the realtime service (text in, captions + ledger out).
//   bun scripts/chat.ts [ws://localhost:8787] [capture|guide] [recipeId]
// Type what the cook says; "/end" finishes the session; "/ledger" prints the ledger.
import type { RecipeLedger, ServerMessage } from "@svaad/contracts";
const [base = "ws://localhost:8787", mode = "capture", recipeId] = process.argv.slice(2);
const ws = new WebSocket(`${base}/v1/realtime?token=dev:${process.env.USER_ID ?? "chat"}`);
let ledger: RecipeLedger | null = null;
let ready!: () => void;
const isReady = new Promise<void>((r) => (ready = r));
ws.onopen = () => ws.send(JSON.stringify({ type: "session.start", lang: "auto", mode, recipeId, tts: false }));
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data)) as ServerMessage;
  switch (m.type) {
    case "session.ready": console.log(`\x1b[2m[session ${m.sessionId} recipe ${m.recipeId} llm=${m.providers.llm}]\x1b[0m`); ready(); break;
    case "agent.say": console.log(`\x1b[36mSvaad:\x1b[0m ${m.text} \x1b[2m(${m.intent})\x1b[0m`); break;
    case "ledger.update": ledger = m.ledger; if (m.changes.length) console.log(`\x1b[2m  + ${m.changes.join(" | ")}\x1b[0m`); break;
    case "agent.request_camera": console.log(`\x1b[33m  [camera requested: ${m.reason}]\x1b[0m`); break;
    case "agent.capture_photo": console.log(`\x1b[33m  [photo for ${m.stepId}]\x1b[0m`); break;
    case "timer.set": console.log(`\x1b[33m  [timer ${m.seconds}s: ${m.label.en}]\x1b[0m`); break;
    case "guide.step": console.log(`\x1b[33m  [step ${m.stepIndex + 1}/${m.totalSteps}]\x1b[0m`); break;
    case "turn.metrics": console.log(`\x1b[2m  ${Math.round(m.llmMs ?? 0)} ms\x1b[0m`); break;
    case "error": console.log(`\x1b[31m  error ${m.code}: ${m.message}\x1b[0m`); break;
    case "session.ended": console.log(JSON.stringify(m.ledger, null, 1)); process.exit(0);
  }
};
await isReady;
for await (const line of console) {
  const t = line.trim();
  if (!t) continue;
  if (t === "/end") ws.send(JSON.stringify({ type: "session.end" }));
  else if (t === "/ledger") console.log(JSON.stringify(ledger, null, 1));
  else ws.send(JSON.stringify({ type: "text.input", text: t }));
  await Bun.sleep(Number(process.env.CHAT_DELAY_MS ?? 0));
}
// stdin closed (piped input): give the last turn time to finish, then end the session.
await Bun.sleep(Number(process.env.CHAT_TAIL_MS ?? 8000));
ws.send(JSON.stringify({ type: "session.end" }));
setTimeout(() => process.exit(0), 40000);
