/**
 * Voice-turn latency through the real session pipeline (WebSocket → Session →
 * Bedrock brain → sentence streaming → TTS), one realistic conversation.
 *
 *   AWS_PROFILE=... bun scripts/latency-bench.ts [--rounds 2] [--url ws://host/v1/realtime?token=...]
 *
 * Without --url an in-process server is started with the providers from
 * .env.local. Turns are sent as text.input (the STT stage is measured
 * separately), so per turn it reports:
 *   firstToken  transcript in → first model token
 *   firstSpeech transcript in → first sentence handed to TTS (agent.say)
 *   ttsFirst    first sentence → first audio chunk (needs a working TTS key)
 *   total       transcript in → first audio (or first speech when text-only)
 */
import type { ServerMessage } from "@svaad/contracts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setApp } from "../src/app/context";
import { startServer } from "../src/server";
import { LocalMedia } from "../src/store/media";
import { MemoryStore } from "../src/store/memory";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const rounds = Number(arg("rounds") ?? 2);
let url = arg("url");
let server: ReturnType<typeof startServer> | null = null;
if (!url) {
  setApp({ store: new MemoryStore(), media: new LocalMedia(mkdtempSync(join(tmpdir(), "svaad-bench-")), "http://localhost") });
  server = startServer(0);
  url = `ws://localhost:${server.port}/v1/realtime?token=dev:bench`;
}

const script = [
  "नाम की ज़रूरत नहीं, आज मैं आपको पोहा बनाना सिखाऊँगी।",
  "दो कटोरी पोहा लीजिए, उसे पानी में धो लीजिए।",
  "अब कढ़ाई में दो चम्मच तेल गरम करो।",
  "फिर राई डालो, थोड़ा सा जीरा और करी पत्ता।",
  "एक प्याज़ बारीक कटा हुआ डालो और सुनहरा होने तक भूनो।",
  "हल्दी आधा चम्मच, नमक स्वाद अनुसार।",
  "अब पोहा डालकर मिलाओ और दो मिनट ढक कर रखो।",
  "ऊपर से धनिया और नींबू, बस हो गया।",
];

type Row = { firstToken: number | null; firstSpeech: number | null; ttsFirst: number | null; total: number | null };
const rows: Row[] = [];

for (let r = 0; r < rounds; r++) {
  const ws = new WebSocket(url);
  const msgs: ServerMessage[] = [];
  const waiters: ((m: ServerMessage) => void)[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    msgs.push(m);
    for (const w of [...waiters]) w(m);
  };
  const next = <T extends ServerMessage["type"]>(type: T, ms = 30000) =>
    new Promise<Extract<ServerMessage, { type: T }>>((res, rej) => {
      const t = setTimeout(() => rej(new Error(`timeout ${type}`)), ms);
      const w = (m: ServerMessage) => {
        if (m.type !== type) return;
        clearTimeout(t);
        waiters.splice(waiters.indexOf(w), 1);
        res(m as Extract<ServerMessage, { type: T }>);
      };
      waiters.push(w);
    });
  await new Promise((res) => (ws.onopen = res));
  ws.send(JSON.stringify({ type: "session.start", lang: "hi", mode: "capture" }));
  await next("session.ready");
  const greet = await next("agent.say");
  await Bun.sleep(2500); // the greeting plays; warm-ups happen meanwhile
  ws.send(JSON.stringify({ type: "client.playback", utteranceId: greet.utteranceId, state: "ended" }));
  for (const line of script) {
    const sent = performance.now();
    const say = next("agent.say");
    const audio = next("tts.audio", 30000).catch(() => null);
    const metrics = next("turn.metrics", 30000);
    ws.send(JSON.stringify({ type: "text.input", text: line }));
    const s = await say.catch(() => null);
    const tSay = s ? performance.now() - sent : null;
    const m = await metrics;
    const a = s ? await Promise.race([audio, Bun.sleep(8000).then(() => null)]) : null;
    const tAudio = a ? m.ttsFirstAudioMs : null;
    rows.push({ firstToken: m.firstTokenMs ?? null, firstSpeech: tSay, ttsFirst: tAudio, total: tSay != null ? tSay + (tAudio ?? 0) : null });
    console.log(`${line.slice(0, 28).padEnd(28)} firstToken ${fmt(m.firstTokenMs)} firstSpeech ${fmt(tSay)} tts ${fmt(tAudio)}  "${s?.text.slice(0, 50) ?? "(silent)"}"`);
    if (s) {
      await next("tts.end", 20000).catch(() => null);
      ws.send(JSON.stringify({ type: "client.playback", utteranceId: s.utteranceId, state: "ended" }));
    }
    await Bun.sleep(600);
  }
  ws.send(JSON.stringify({ type: "session.end" }));
  await next("session.ended", 60000).catch(() => null);
  ws.close();
}

function fmt(v: number | null | undefined) {
  return v == null ? "   -  " : `${Math.round(v)}`.padStart(5) + "ms";
}
function pct(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!) : null;
}
const summary: Record<string, { n: number; p50: number | null; p95: number | null }> = {};
for (const k of ["firstToken", "firstSpeech", "ttsFirst", "total"] as const) {
  const xs = rows.map((r) => r[k]).filter((x): x is number => x != null);
  summary[k] = { n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95) };
}
console.log(JSON.stringify(summary, null, 2));
server?.stop(true);
process.exit(0);
