/**
 * Latency path units: partial `say` parsing, sentence streaming, the Gnani TTS
 * WebSocket client (against a local server that speaks the documented
 * protocol), the phrase cache and photo-safe step removal.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { readPartialSay } from "../src/llm/bedrock";
import { CachedTts } from "../src/voice";
import { GnaniStt, GnaniTtsWs } from "../src/voice/gnani";
import { firstCut, SayStreamer } from "../src/voice/segment";
import type { TtsChunk, TtsProvider } from "../src/voice/types";

describe("partial say", () => {
  test("reads an unfinished string and escapes", () => {
    expect(readPartialSay('{"heard":"x","action":"speak"')).toBeNull();
    expect(readPartialSay('{"say": "अच्छा जी।')).toEqual({ text: "अच्छा जी।", closed: false });
    expect(readPartialSay('{"say":"a \\"b\\" c\\nd","x":1')).toEqual({ text: 'a "b" c\nd', closed: true });
    expect(readPartialSay('{"say":"\\u0905\\u091a')).toEqual({ text: "अच", closed: false });
    // An escape cut at the end of the buffer is held back.
    expect(readPartialSay('{"say":"ab\\')).toEqual({ text: "ab", closed: false });
    expect(readPartialSay('{"say":"ab\\u09')).toEqual({ text: "ab", closed: false });
  });
});

describe("sentence streaming", () => {
  test("first sentence early, the rest once complete", () => {
    const out: string[] = [];
    const s = new SayStreamer((piece) => out.push(piece));
    const full = "अच्छा जी, मैगी। कितना पानी डालती हैं? एक कप या डेढ़?";
    for (let i = 1; i <= full.length; i++) s.update(full.slice(0, i), false);
    expect(out).toEqual(["अच्छा जी, मैगी।"]);
    s.update(full, true);
    expect(out).toEqual(["अच्छा जी, मैगी।", "कितना पानी डालती हैं? एक कप या डेढ़?"]);
  });
  test("a short reply goes out whole when the string closes", () => {
    const out: string[] = [];
    const s = new SayStreamer((p) => out.push(p));
    s.update("Achha ji", false);
    s.update("Achha ji", true);
    expect(out).toEqual(["Achha ji"]);
  });
  test("decimals and a bare terminator do not cut", () => {
    expect(firstCut("1.5 cup paani")).toBe(0);
    expect(firstCut("। hello")).toBe(0);
    expect(firstCut("Okay. Next")).toBe(5);
  });
  test("a long opening clause is cut at a comma", () => {
    const t = "Bahut badhiya ji, ab aap mujhe yeh bataiye ki tadke mein kya kya daalti hain aur kitna";
    expect(t.slice(0, firstCut(t))).toBe("Bahut badhiya ji,");
  });
});

test("Gnani STT opens with one main locale and Hindi plus English in multi_lang_codes", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const { headers } = req;
      // The live service rejects a comma list in language_code (error, then close 1008).
      if (headers.get("language_code") !== "hi-IN" || headers.get("multi_lang_codes") !== "hi-IN,en-IN") {
        return new Response("invalid language headers", { status: 400 });
      }
      return srv.upgrade(req, { data: undefined }) ? undefined : new Response("upgrade", { status: 426 });
    },
    websocket: {
      open(ws) { ws.send(JSON.stringify({ type: "connected" })); },
      message() {},
    },
  });
  try {
    const stt = new GnaniStt("test-key", { url: `ws://127.0.0.1:${server.port}` });
    const stream = await stt.open({ lang: "hinglish" }, {
      onSpeechStart() {}, onSpeechEnd() {}, onTranscript() {}, onError() {},
    });
    stream.close();
  } finally {
    server.stop(true);
  }
});

describe("Gnani TTS WebSocket client", () => {
  let server: ReturnType<typeof Bun.serve>;
  let connections = 0;
  const seen: any[] = [];
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (req.headers.get("x-api-key-id") !== "test-key") return new Response("no", { status: 401 });
        return srv.upgrade(req, { data: undefined }) ? undefined : new Response("upgrade", { status: 426 });
      },
      websocket: {
        open() {
          connections++;
        },
        async message(ws, raw) {
          const req = JSON.parse(String(raw));
          seen.push(req);
          if (req.text === "fail") {
            ws.send(JSON.stringify({ type: "error", message: "bad voice" }));
            return;
          }
          if (req.text === "कितनी डालनी है, एक पैकेट?") {
            // Deliver the first sentence's second completion after the next request.
            ws.send(JSON.stringify({ type: "complete", request_id: "previous" }));
          }
          ws.send(JSON.stringify({ type: "start", request_id: req.text === "जी, थोड़ी सी मैगी।" ? "previous" : "r1" }));
          if (req.text === "empty") {
            ws.send(JSON.stringify({ type: "complete", request_id: "r1" }));
            return;
          }
          if (req.text === "जी, थोड़ी सी मैगी।") {
            ws.send(JSON.stringify({ type: "audio", data: { audio: "AQI=", is_final: false } }));
            ws.send(JSON.stringify({ type: "complete", data: { audio: "", is_final: true } }));
            return;
          }
          // 3 bytes then 3 bytes: the client must re-align to whole samples.
          for (const b of [[1, 2, 3], [4, 5, 6]]) {
            await Bun.sleep(5);
            ws.send(JSON.stringify({ type: "audio", data: { chunk_index: 1, audio: Buffer.from(b).toString("base64"), is_final: false } }));
          }
          if (req.text === "slow") await Bun.sleep(300);
          ws.send(JSON.stringify({ type: "complete", data: { chunk_index: 3, audio: "", is_final: true } }));
        },
      },
    });
  });
  afterAll(() => server.stop(true));

  test("streams aligned PCM, reuses one socket, sends documented fields", async () => {
    const tts = new GnaniTtsWs("test-key", "Shivani", "timbre-v3.0", `ws://localhost:${server.port}`);
    await tts.warm();
    const got: number[] = [];
    await tts.synthesize("नमस्ते", "hi", (c) => got.push(...c.data));
    await tts.synthesize("hello", "en", (c) => got.push(...c.data));
    expect(got).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]);
    expect(connections).toBe(1);
    expect(seen[0]).toMatchObject({ text: "नमस्ते", voice: "Shivani", model: "timbre-v3.0", language: "hi-IN", audio_config: { sample_rate: 24000, encoding: "pcm_s16le", container: "raw" } });
    expect(seen[1].language).toBe("en-IN");
    await expect(tts.synthesize("fail", "hi", () => {})).rejects.toThrow("bad voice");
    tts.close();
  });

  test("a late completion for the acknowledgement cannot swallow the Hindi question", async () => {
    const tts = new GnaniTtsWs("test-key", "Shivani", "timbre-v3.0", `ws://localhost:${server.port}`);
    try {
      const heard: number[][] = [];
      for (const sentence of ["जी, थोड़ी सी मैगी।", "कितनी डालनी है, एक पैकेट?"]) {
        const bytes: number[] = [];
        await tts.synthesize(sentence, "hi", (c) => bytes.push(...c.data));
        heard.push(bytes);
      }
      expect(heard).toEqual([[1, 2], [1, 2, 3, 4, 5, 6]]);
      await expect(tts.synthesize("empty", "hi", () => {})).rejects.toThrow("no audio");
    } finally {
      tts.close();
    }
  });

  test("abort drops the socket and the next request reconnects", async () => {
    const before = connections;
    const tts = new GnaniTtsWs("test-key", "Shivani", "timbre-v3.0", `ws://localhost:${server.port}`);
    const ac = new AbortController();
    const p = tts.synthesize("slow", "hi", () => ac.abort(), ac.signal);
    await p;
    const got: number[] = [];
    await tts.synthesize("again", "hi", (c) => got.push(...c.data));
    expect(got).toEqual([1, 2, 3, 4, 5, 6]);
    expect(connections - before).toBe(2);
    tts.close();
  });

  test("wrong key fails fast", async () => {
    const tts = new GnaniTtsWs("bad", "Shivani", "timbre-v3.0", `ws://localhost:${server.port}`);
    await expect(tts.synthesize("x", "hi", () => {})).rejects.toThrow();
    tts.close();
  });
});

describe("phrase cache", () => {
  test("second request for a short phrase does not hit the provider", async () => {
    let calls = 0;
    const inner: TtsProvider = {
      name: "test-cache",
      async synthesize(_t, _l, on) {
        calls++;
        on({ data: new Uint8Array([9, 9]), encoding: "pcm_s16le", sampleRate: 24000 });
      },
    };
    const tts = new CachedTts(inner);
    const a: TtsChunk[] = [];
    await tts.synthesize("अच्छा जी", "hi", (c) => a.push(c));
    await tts.synthesize("अच्छा जी", "hi", (c) => a.push(c));
    expect(calls).toBe(1);
    expect(a).toHaveLength(2);
    // Aborted syntheses are not cached.
    const ac = new AbortController();
    ac.abort();
    await tts.synthesize("ठीक है", "hi", () => {}, ac.signal);
    await tts.synthesize("ठीक है", "hi", () => {});
    expect(calls).toBe(3);
  });
});

describe("photo safety", () => {
  test("removing a step moves its photos; the last photo step stays", () => {
    let l = applyOps(emptyLedger("r"), [{ op: "step", ref: null, hi: "क", en: "A" } as any, { op: "step", ref: null, hi: "ख", en: "B" } as any]).ledger;
    l.steps[1]!.photos.push({ id: "p1", key: "k", url: null, stepId: "step_2", caption: null, source: "agent", takenAt: "" });
    l = applyOps(l, [{ op: "remove_step", ref: "step_2" } as any]).ledger;
    expect(l.steps).toHaveLength(1);
    expect(l.steps[0]!.photos).toMatchObject([{ id: "p1", stepId: "step_1" }]);
    l = applyOps(l, [{ op: "remove_step", ref: "step_1" } as any]).ledger;
    expect(l.steps).toHaveLength(1);
  });
});

import { forSpeech } from "../src/voice/pronounce";
describe("pronunciation", () => {
  test("Svaad is said swaad in Hindi and English; other text is untouched", () => {
    expect(forSpeech("Svaad asks only what is missing.", "en")).toBe("Swaad asks only what is missing.");
    expect(forSpeech("नमस्ते, मैं Svaad AI हूँ", "hi")).toBe("नमस्ते, मैं स्वाद एआई हूँ");
    expect(forSpeech("Welcome to Svaad.ai", "hi")).toBe("Welcome to स्वाद एआई");
    expect(forSpeech("svaadish", "en")).toBe("svaadish");
  });
});
