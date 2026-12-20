import { expect, test } from "bun:test";
import { Step, emptyLedger, ServerMessage } from "@svaad/contracts";
import { GuideFlow, guideCommand, stepDuration } from "@svaad/contracts/guide";
import { getApp, setApp, newRecipeRecord, ensureUser } from "../src/app/context";
import { config } from "../src/config";
import { GuideBrain } from "../src/brain/guide";
import { CaptureBrain } from "../src/brain/capture";
import { bedrock, setBedrockClient } from "../src/llm/bedrock";
import { startServer } from "../src/server";
import { MemoryStore } from "../src/store/memory";

function recipe(id = "bread") {
  const ledger = emptyLedger(id);
  ledger.dish.name = { en: "Bread", hi: "ब्रेड" };
  ledger.steps = [
    Step.parse({
      id: "bake",
      order: 1,
      action: { en: "Bake the bread" },
      durationSec: 900,
      sensoryCues: [{ en: "Golden crust" }],
      photos: [
        {
          id: "ref",
          key: `recipes/${id}/photos/ref.jpg`,
          takenAt: new Date().toISOString(),
          caption: { en: "Light golden top" },
        },
      ],
    }),
    Step.parse({ id: "serve", order: 2, action: { en: "Slice and serve" } }),
  ];
  return ledger;
}

test("guide model overrides and HTTP sockets are independent of recipe capture", () => {
  const saved = { guideModel: config.guideModel, guideVisionModel: config.guideVisionModel };
  try {
    config.guideModel = "test-dialogue";
    config.guideVisionModel = "test-photos";
    const capture = new CaptureBrain(recipe());
    const guide = new GuideBrain(recipe());
    expect([guide.model, guide.visionModel]).toEqual(["test-dialogue", "test-photos"]);
    expect([capture.model, capture.visionModel]).toEqual([config.turnModel, config.visionModel]);
    expect(bedrock("guide")).not.toBe(bedrock());
  } finally {
    Object.assign(config, saved);
  }
});

test("yes applies only to the current question, including Hindi and a pending nutrition offer", () => {
  const f = new GuideFlow(recipe(), "hi");
  expect(f.begin("रीना").say).toContain("रीना");
  expect(guideCommand("हाँ, पर अभी कितना समय है?")).toBeUndefined();
  expect(f.respond(guideCommand("हाँ।")!).seconds).toBe(900);
  expect(f.respond("yes").say).toContain("अधूरी");
  expect(f.respond("yes").seconds).toBeUndefined();
  expect(f.index).toBe(0);
  expect(f.elapsed("bake").camera).toBeTruthy();
  expect(f.respond("repeat").camera).toBeUndefined();
  expect(f.respond("yes").say).toContain("Slice");
  expect(f.respond("yes").end).toBe(true);
});

test("explicit text durations and untimed visual checkpoints", () => {
  const l = recipe();
  const step = l.steps[0]!;
  step.durationSec = null;
  step.durationText = "१५ मिनट";
  expect(stepDuration(step)).toBe(900);
  step.durationText = "5-7 minutes";
  expect(stepDuration(step)).toBeNull();
  const f = new GuideFlow(l, "en");
  expect(f.begin().camera).toBeUndefined();
  expect(f.respond("yes").camera).toBeTruthy();
  expect(f.index).toBe(0);
  expect(f.respond("yes").say).toContain("Slice");
});

test("declines, cancellation, resume and overlapping timers stay tied to their step", () => {
  const f = new GuideFlow(recipe(), "en");
  expect(f.begin("", 1).say).toContain("Slice");
  f.respond("previous");
  expect(f.respond("no").seconds).toBeUndefined();
  expect(f.respond("yes").say).toContain("nutrition");
  f.respond("no");
  expect(f.offering).toBe(false);
  f.cancel("bake");
  expect(f.respond("yes").seconds).toBe(900);
  f.respond("next");
  expect(f.respond("yes").end).toBeUndefined();
  expect(f.elapsed("bake").camera).toBeUndefined();
  expect(f.index).toBe(1);
  expect(f.respond("yes").end).toBe(true);
});

test("local WebSocket teaches, checks both images, ignores model navigation on photos and isolates inline media", async () => {
  const prior = getApp();
  const saved = { authMode: config.authMode, guardrailId: config.guardrailId };
  config.authMode = "dev";
  config.guardrailId = "";
  const store = new MemoryStore();
  const r = newRecipeRecord("dev-learner");
  r.ledger = recipe(r.recipeId);
  await store.putRecipe(r);
  await ensureUser(store, "dev-learner", { name: "Rina" });
  const reads: string[] = [];
  const signed: string[] = [];
  setApp({
    store,
    media: {
      async put() {},
      async getUploadUrl() {
        throw Error("unexpected");
      },
      async getUrl(key) {
        signed.push(key);
        return "https://example.org/sample";
      },
      async get(key) {
        reads.push(key);
        return new Uint8Array([255, 216, 42]);
      },
    },
  });
  const images: number[][] = [];
  setBedrockClient({
    async send(cmd: { input: { messages: { content: { image?: { source: { bytes: Uint8Array } } }[] }[] } }) {
      const blocks = cmd.input.messages[0]!.content;
      images.push(blocks.flatMap((b) => (b.image ? [b.image.source.bytes[2]!] : [])));
      const text = JSON.stringify({
        action: "speak",
        say: "Check the crust.",
        lang: "en",
        command: "next",
        end_session: true,
        timer: { seconds: 300 },
      });
      return {
        stream: (async function* () {
          yield { contentBlockDelta: { delta: { text } } };
          yield { messageStop: { stopReason: "end_turn" } };
        })(),
      };
    },
  } as unknown as Parameters<typeof setBedrockClient>[0]);
  const server = startServer(0, () => ({
    stt: {
      name: "fixture",
      async open(_, events) {
        let first = true;
        return {
          write() {
            events.onSpeechStart();
            if (first) {
              first = false;
              events.onTranscript("[noise]", "noise", "hi");
              return;
            }
            events.onTranscript("हाँ, शुरू कर दिया।", "voice", "hi");
          },
          commit() {},
          close() {},
        };
      },
    },
  }));
  try {
    for (const sample of [false, true]) {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/v1/realtime?token=dev:learner`);
      const events: ServerMessage[] = [];
      ws.onmessage = (e) => events.push(ServerMessage.parse(JSON.parse(e.data)));
      const send = (msg: object) => ws.send(JSON.stringify(msg));
      const wait = async (pred: (m: ServerMessage) => boolean) => {
        for (let i = 0; i < 150; i++) {
          const m = events.find(pred);
          if (m) return m;
          await Bun.sleep(5);
        }
        throw Error(JSON.stringify(events.map((m) => (m.type === "agent.say" ? m.text : m.type))));
      };
      try {
        await new Promise<void>((resolve, reject) => {
          ws.onopen = () => resolve();
          ws.onerror = reject;
        });
        send({
          type: "session.start",
          mode: "guide",
          lang: sample ? "hi" : "en",
          tts: false,
          recipeId: (sample ? "sample:" : "") + r.recipeId,
          ...(sample ? { sampleLedger: r.ledger } : {}),
        });
        await wait((m) => m.type === "agent.say" && m.text.includes("Rina"));
        expect(events.some((m) => m.type === "timer.set")).toBe(false);
        if (sample) {
          ws.send(new Uint8Array(1024));
          send({ type: "ping", t: 42 });
          await wait((m) => m.type === "pong" && m.t === 42);
          expect(events.some((m) => m.type === "tts.stop" || m.type === "stt.final" || m.type === "timer.set")).toBe(false);
          ws.send(new Uint8Array(1024));
        } else send({ type: "text.input", text: "yes" });
        const timer = await wait((m) => m.type === "timer.set");
        if (timer.type !== "timer.set") throw Error("timer");
        expect(timer.seconds).toBe(900);
        expect(events.some((m) => m.type === "tts.stop")).toBe(true);
        send({ type: "text.input", text: "no" });
        await wait((m) => m.type === "agent.say" && m.text.includes(sample ? "आराम" : "take your time"));
        send({ type: "timer.done", timerId: timer.timerId });
        const cam = await wait((m) => m.type === "agent.request_camera");
        if (cam.type !== "agent.request_camera") throw Error("camera");
        send({
          type: "camera.frame",
          stepId: "bake",
          reason: "requested",
          requestId: cam.requestId,
          jpeg: Buffer.alloc(110, 7).toString("base64"),
        });
        await wait((m) => m.type === "agent.say" && m.intent === "answer" && m.text.includes("crust"));
        expect(events.filter((m) => m.type === "guide.step")).toHaveLength(1);
        expect(events.filter((m) => m.type === "timer.set")).toHaveLength(1);
        send({ type: "text.input", text: "yes" });
        await wait((m) => m.type === "guide.step" && m.stepIndex === 1);
        send({ type: "session.end" });
        await wait((m) => m.type === "session.ended");
      } finally {
        ws.close();
        await Bun.sleep(20);
      }
    }
    expect(images).toEqual([[7, 42], [7]]);
    expect(reads).toHaveLength(1);
    expect(signed).toHaveLength(2);
  } finally {
    await server.stop(true);
    Object.assign(config, saved);
    setApp(prior);
    setBedrockClient(null);
  }
});

test("a missed ingredient remains a separate check, remembered beyond recent turns", async () => {
  const ledger = recipe();
  ledger.steps[0]!.action = { en: "Rinse the dal twice and cook it with water and turmeric", hi: "दाल धोकर कुकर में चढ़ाएँ" };
  const savedGuardrail = config.guardrailId;
  config.guardrailId = "";
  const prompts: string[] = [];
  const replies = [
    { say: "Did you add the turmeric?", check: "Did you add the turmeric?", command: "yes" },
    { say: "Use half a teaspoon." },
    { say: "Open the pressure cooker and add it." },
  ];
  setBedrockClient({
    async send(cmd: { input: { messages: { content: { text: string }[] }[] } }) {
      prompts.push(cmd.input.messages[0]!.content[0]!.text);
      return {
        stream: (async function* () {
          yield { contentBlockDelta: { delta: { text: JSON.stringify({ lang: "en", action: "speak", ...replies.shift() }) } } };
          yield { messageStop: { stopReason: "end_turn" } };
        })(),
      };
    },
  } as unknown as Parameters<typeof setBedrockClient>[0]);
  try {
    const guide = new GuideBrain(ledger, undefined, undefined, "en");
    await guide.turn({ guideAction: { kind: "begin" } });
    const turn = async (utterance: string) => (await guide.turn({ utterance })).decision;
    expect((await turn("done")).say).toContain("Cook");
    expect((await turn("I only put in water")).timer).toBeNull();
    expect((await turn("yes")).timer).toBeNull();
    for (let i = 0; i < 18; i++) await turn("repeat");
    await turn("How much turmeric?");
    expect(prompts[1]).toContain("Confirmed: Did you add the turmeric?");
    expect(prompts[1]).toContain("Rinse the dal twice");
    expect((await turn("I forgot the turmeric")).say).toContain("under pressure?");
    expect((await turn("It is under pressure")).say).toContain("Leave the cooker closed");
    expect((await turn("yes")).timer).toBeNull();
    expect(guide.stepIndex).toBe(0);
  } finally {
    config.guardrailId = savedGuardrail;
    setBedrockClient(null);
  }
});

test("guide switches between Hinglish, Hindi and English independently of recipe language and translates missing side", async () => {
  const englishOnly = emptyLedger("toast");
  englishOnly.language = "en";
  englishOnly.dish.name = { en: "Masala Toast", hi: "" };
  englishOnly.steps = [Step.parse({ id: "s1", order: 1, action: { en: "Toast the bread until golden", hi: "" } })];
  const savedGuardrail = config.guardrailId;
  config.guardrailId = "";
  const seenPrompts: string[] = [];
  setBedrockClient({
    async send(cmd: { input: { messages: { content: { text: string }[] }[] } }) {
      const prompt = cmd.input.messages[0]!.content[0]!.text;
      seenPrompts.push(prompt);
      const reply = prompt.includes("Devanagari")
        ? { say: "ब्रेड को सुनहरा होने तक सेंक लें।", lang: "hi" }
        : { say: "Isse thoda crisp hone dijiye.", lang: "hinglish" };
      return {
        stream: (async function* () {
          yield { contentBlockDelta: { delta: { text: JSON.stringify({ action: "speak", ...reply }) } } };
          yield { messageStop: { stopReason: "end_turn" } };
        })(),
      };
    },
  } as unknown as Parameters<typeof setBedrockClient>[0]);
  try {
    const guide = new GuideBrain(englishOnly);
    expect(guide.flow.lang).toBe("hinglish");
    const begin = await guide.turn({ guideAction: { kind: "begin" } });
    expect(begin.decision.lang).toBe("hinglish");
    expect(begin.decision.say).toContain("aapse milkar accha laga");
    expect(englishOnly.language).toBe("en");

    // Switching to Hindi on an English-only step translates it via Bedrock.
    const toHi = await guide.turn({ utterance: "Hindi mein batao" });
    expect(guide.flow.lang).toBe("hi");
    expect(toHi.decision.lang).toBe("hi");
    expect(toHi.decision.say).toContain("हिन्दी में बात करेंगे");
    expect(toHi.decision.say).toContain("ब्रेड को सुनहरा");
    expect(englishOnly.language).toBe("en");

    // Switching to English uses the existing English step without needing a Bedrock call.
    const callsBeforeEn = seenPrompts.length;
    const toEn = await guide.turn({ utterance: "Switch to English" });
    expect(guide.flow.lang).toBe("en");
    expect(toEn.decision.lang).toBe("en");
    expect(toEn.decision.say).toContain("Toast the bread");
    expect(seenPrompts.length).toBe(callsBeforeEn);

    // Switching back to Hinglish via on-screen control works and keeps step index 0.
    guide.setLang("hinglish");
    const toHinglish = await guide.turn({ guideAction: { kind: "control", action: "lang" } });
    expect(toHinglish.decision.lang).toBe("hinglish");
    expect(toHinglish.decision.say).toContain("Hinglish");
    expect(guide.stepIndex).toBe(0);
    expect(englishOnly.language).toBe("en");
  } finally {
    config.guardrailId = savedGuardrail;
    setBedrockClient(null);
  }
});
