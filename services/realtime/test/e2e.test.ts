/**
 * End-to-end test of the realtime service over a real WebSocket and REST,
 * with the real Bedrock brain. Speech providers are faked so the test runs
 * without Gnani credentials: FakeStt turns injected PCM into transcripts using
 * simple energy detection, FakeTts returns silent audio.
 *
 *   RUN_E2E=1 AWS_PROFILE=... bun test test/e2e.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "@svaad/contracts";
import { setApp } from "../src/app/context";
import { LocalMedia } from "../src/store/media";
import { MemoryStore } from "../src/store/memory";
import { startServer } from "../src/server";
import type { SttEvents, SttProvider, SttStream, TtsProvider } from "../src/voice/types";

const RUN = process.env.RUN_E2E === "1";
const d = RUN ? describe : describe.skip;

/** Emits speech_start on loud audio and a transcript on the following silence. */
class FakeStt implements SttProvider {
  readonly name = "fake";
  constructor(private readonly script: string[]) {}
  async open(_o: unknown, ev: SttEvents): Promise<SttStream> {
    let inSpeech = false;
    let silentBytes = 0;
    const script = this.script;
    return {
      write(pcm) {
        const v = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
        let energy = 0;
        for (const s of v) energy += Math.abs(s);
        const loud = v.length && energy / v.length > 500;
        if (loud) {
          silentBytes = 0;
          if (!inSpeech) {
            inSpeech = true;
            ev.onSpeechStart();
          }
        } else if (inSpeech) {
          silentBytes += pcm.byteLength;
          if (silentBytes >= 16000 * 2 * 0.45) {
            inSpeech = false;
            ev.onSpeechEnd();
            const text = script.shift() ?? "";
            setTimeout(() => ev.onTranscript(text, crypto.randomUUID(), "hi"), 150);
          }
        }
      },
      commit() {},
      close() {},
    };
  }
}

const fakeTts: TtsProvider = {
  name: "fake",
  async synthesize(_t, _l, onChunk) {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(30);
      onChunk({ data: new Uint8Array(24000 * 2 * 0.2), encoding: "pcm_s16le", sampleRate: 24000 });
    }
  },
};

function pcm(seconds: number, loud: boolean) {
  const n = Math.floor(16000 * seconds);
  const a = new Int16Array(n);
  if (loud) for (let i = 0; i < n; i++) a[i] = Math.round(Math.sin(i / 8) * 8000);
  return new Uint8Array(a.buffer);
}

class Client {
  msgs: ServerMessage[] = [];
  ws: WebSocket;
  private waiters: { pred: (m: ServerMessage) => boolean; res: (m: ServerMessage) => void }[] = [];
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as ServerMessage;
      this.msgs.push(m);
      for (const w of [...this.waiters]) if (w.pred(m)) (this.waiters.splice(this.waiters.indexOf(w), 1), w.res(m));
    };
  }
  open() {
    return new Promise<void>((r, j) => ((this.ws.onopen = () => r()), (this.ws.onerror = () => j(new Error("ws error")))));
  }
  send(m: object) {
    this.ws.send(JSON.stringify(m));
  }
  wait<T extends ServerMessage["type"]>(type: T, pred: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true, ms = 25000) {
    const found = this.msgs.find((m) => m.type === type && pred(m as any));
    if (found) return Promise.resolve(found as Extract<ServerMessage, { type: T }>);
    return new Promise<Extract<ServerMessage, { type: T }>>((res, rej) => {
      const t = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), ms);
      this.waiters.push({ pred: (m) => m.type === type && pred(m as any), res: (m) => (clearTimeout(t), res(m as any)) });
    });
  }
  async streamAudio(chunks: Uint8Array[]) {
    for (const c of chunks) {
      for (let i = 0; i < c.length; i += 1280) {
        this.ws.send(c.slice(i, i + 1280));
        await Bun.sleep(5);
      }
    }
  }
}

d("realtime + REST end to end", () => {
  let server: ReturnType<typeof startServer>;
  let base: string;
  const script = ["नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।", "एक पैकेट मैगी और डेढ़ कप पानी"];

  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), "svaad-e2e-"));
    setApp({ store: new MemoryStore(), media: new LocalMedia(dir, "http://localhost") });
    server = startServer(0, () => ({ stt: new FakeStt([...script]), tts: fakeTts }));
    base = `http://localhost:${server.port}`;
  });
  afterAll(() => server?.stop(true));

  let recipeId = "";

  test("capture session via injected audio builds the ledger", async () => {
    const c = new Client(`ws://localhost:${server.port}/v1/realtime?token=dev:dadi`);
    await c.open();
    c.send({ type: "session.start", lang: "hi", mode: "capture" });
    const ready = await c.wait("session.ready");
    recipeId = ready.recipeId;
    expect(ready.providers.stt).toBe("fake");
    const greet = await c.wait("agent.say", (m) => m.intent === "greet");
    await c.wait("tts.end", (m) => m.utteranceId === greet.utteranceId);
    c.send({ type: "client.playback", utteranceId: greet.utteranceId, state: "ended" });

    // Utterance 1 (spoken): declines name + declares dish.
    await c.streamAudio([pcm(0.8, true), pcm(0.6, false)]);
    const final1 = await c.wait("stt.final");
    expect(final1.text).toContain("मैगी");
    const upd = await c.wait("ledger.update", (m) => /maggi|मैगी/i.test(m.ledger.dish.name.en + m.ledger.dish.name.hi));
    expect(upd.ledger.cook.mode).toBe("anonymous");
    const reply = await c.wait("agent.say", (m) => m.intent !== "greet");
    expect(reply.text).not.toMatch(/सिखाऊँगी जी/);
    await c.wait("tts.audio", (m) => m.utteranceId === reply.utteranceId);
    const metrics = await c.wait("turn.metrics");
    expect(metrics.totalMs).not.toBeNull();
    c.send({ type: "client.playback", utteranceId: reply.utteranceId, state: "ended" });

    // Utterance 2 (typed path): quantities.
    c.send({ type: "text.input", text: script[1] });
    const upd2 = await c.wait("ledger.update", (m) => m.ledger.ingredients.some((i) => /water|पानी/i.test(i.name.en + i.name.hi) && i.quantity.amount === 1.5));
    expect(upd2.ledger.ingredients.length).toBeGreaterThanOrEqual(2);

    // Photo from the cook.
    const jpeg = Buffer.from(new Uint8Array(2000).fill(255)).toString("base64");
    c.send({ type: "camera.frame", jpeg, reason: "cook" });
    const saved = await c.wait("photo.saved");
    expect(saved.photo.key).toContain(recipeId);

    c.send({ type: "session.end" });
    const ended = await c.wait("session.ended", () => true, 60000);
    expect(ended.ledger.ingredients.length).toBeGreaterThanOrEqual(2);
    c.ws.close();
  }, 120000);

  test("barge-in stops TTS", async () => {
    const c = new Client(`ws://localhost:${server.port}/v1/realtime?token=dev:dadi2`);
    await c.open();
    c.send({ type: "session.start", lang: "hi", mode: "capture" });
    const greet = await c.wait("agent.say");
    await Bun.sleep(400);
    c.send({ type: "client.interrupt" });
    const stop = await c.wait("tts.stop");
    expect(stop.utteranceId).toBe(greet.utteranceId);
    c.ws.close();
  }, 30000);

  test("REST: library, publish, marketplace, purchase, earnings", async () => {
    const h = (u: string) => ({ Authorization: `Bearer dev:${u}`, "Content-Type": "application/json" });
    const list = await (await fetch(`${base}/v1/recipes`, { headers: h("dadi") })).json();
    expect(list.items.some((r: any) => r.recipeId === recipeId)).toBe(true);
    const pub = await fetch(`${base}/v1/recipes/${recipeId}/publish`, { method: "POST", headers: h("dadi"), body: JSON.stringify({ visibility: "public", price: { amountInr: 49 } }) });
    expect(pub.status).toBe(200);
    const listing = await pub.json();
    const market = await (await fetch(`${base}/v1/marketplace/listings?q=maggi`)).json();
    expect(market.items.some((l: any) => l.listingId === listing.listingId)).toBe(true);
    const locked = await (await fetch(`${base}/v1/recipes/${recipeId}`, { headers: h("buyer") })).status;
    expect(locked).toBe(404);
    const buy = await fetch(`${base}/v1/marketplace/listings/${listing.listingId}/purchase`, { method: "POST", headers: h("buyer") });
    expect(buy.status).toBe(201);
    const unlocked = await (await fetch(`${base}/v1/recipes/${recipeId}`, { headers: h("buyer") })).json();
    expect(unlocked.access).toBe("buyer");
    const earn = await (await fetch(`${base}/v1/me/earnings`, { headers: h("dadi") })).json();
    expect(earn).toMatchObject({ totalInr: 49, salesCount: 1, payoutInr: 39 });
    const unauth = await fetch(`${base}/v1/recipes`);
    expect(unauth.status).toBe(401);
  });

  test("guide mode teaches step by step", async () => {
    const c = new Client(`ws://localhost:${server.port}/v1/realtime?token=dev:buyer`);
    await c.open();
    c.send({ type: "session.start", lang: "hi", mode: "guide", recipeId });
    await c.wait("session.ready");
    const intro = await c.wait("agent.say");
    expect(intro.text.length).toBeGreaterThan(0);
    c.send({ type: "guide.control", action: "next" });
    const step = await c.wait("guide.step").catch((e) => (console.log(JSON.stringify(c.msgs.map((m) => [m.type, (m as any).text ?? (m as any).message ?? (m as any).state]))), Promise.reject(e)));
    expect(step.stepIndex).toBe(0);
    c.ws.close();
  }, 60000);
});

describe("built-in auth", () => {
  let server: ReturnType<typeof startServer>;
  beforeAll(() => {
    setApp({ store: new MemoryStore(), media: new LocalMedia(mkdtempSync(join(tmpdir(), "svaad-auth-")), "http://localhost") });
    server = startServer(0);
  });
  afterAll(() => server?.stop(true));
  test("signup, login, use token, reject bad password", async () => {
    const base = `http://localhost:${server.port}/v1`;
    const j = { "Content-Type": "application/json" };
    const cfg = await (await fetch(`${base}/auth/config`)).json();
    expect(cfg.mode).toBe("dev");
    const su = await fetch(`${base}/auth/signup`, { method: "POST", headers: j, body: JSON.stringify({ email: "Dadi@Example.com", password: "kheer-1234", displayName: "Sharda" }) });
    expect(su.status).toBe(201);
    const dup = await fetch(`${base}/auth/signup`, { method: "POST", headers: j, body: JSON.stringify({ email: "dadi@example.com", password: "kheer-1234", displayName: "X" }) });
    expect(dup.status).toBe(409);
    const bad = await fetch(`${base}/auth/login`, { method: "POST", headers: j, body: JSON.stringify({ email: "dadi@example.com", password: "nope-nope" }) });
    expect(bad.status).toBe(401);
    const li = await (await fetch(`${base}/auth/login`, { method: "POST", headers: j, body: JSON.stringify({ email: "dadi@example.com", password: "kheer-1234" }) })).json();
    const me = await (await fetch(`${base}/me`, { headers: { Authorization: `Bearer ${li.idToken}` } })).json();
    expect(me.displayName).toBe("Sharda");
    const tampered = li.idToken.slice(0, -2) + "xx";
    expect((await fetch(`${base}/me`, { headers: { Authorization: `Bearer ${tampered}` } })).status).toBe(401);
  });
});
