/** A capture session on fake timers with scripted speech recognition, voice and brain. */
import { afterEach, beforeEach, jest, spyOn } from "bun:test";
import { setImmediate } from "node:timers/promises";
import type { ServerMessage } from "@svaad/contracts";
import { getApp, setApp, newRecipeRecord } from "../src/app/context";
import { config } from "../src/config";
import { setBedrockClient } from "../src/llm/bedrock";
import { Session } from "../src/session/session";
import { MemoryStore } from "../src/store/memory";
import type { SttEvents, TtsProvider } from "../src/voice/types";

export const question = "Did you add one or two cups of water?";
export const asks = { about: "quantity", ref: "ing_1" };
export const water = { op: "ingredient", ref: null, en: "Water", hi: "पानी", provenance: "missing" };
let now: number;
let previousApp: ReturnType<typeof getApp>;
let guardrailId: string;
let activeSession: Session | undefined;

/** Call at the top of a test file. */
export function useCaptureHarness() {
  beforeEach(() => {
    now = 0;
    jest.useFakeTimers();
    spyOn(performance, "now").mockImplementation(() => now);
    previousApp = getApp();
    guardrailId = config.guardrailId;
    config.guardrailId = "";
  });

  afterEach(async () => {
    await activeSession?.onClose();
    activeSession = undefined;
    jest.useRealTimers();
    jest.restoreAllMocks();
    setApp(previousApp);
    config.guardrailId = guardrailId;
    setBedrockClient(null);
  });
}

export async function advance(ms: number) {
  now += ms;
  jest.advanceTimersByTime(ms);
  await setImmediate();
}

export type Reply = {
  action: "speak" | "silent";
  say?: string;
  asks?: typeof asks;
  ops?: Record<string, unknown>[];
  end_session?: boolean;
  skip_clarification?: boolean;
  camera?: { reason: string; step_ref: string | null };
};

export async function capture(reply: (prompt: string) => Reply | Promise<Reply>, greetingTail?: Promise<void>, opening?: Reply, fresh = false) {
  const messages: ServerMessage[] = [];
  const prompts: string[] = [];
  const synthesis: string[] = [];
  const store = new MemoryStore();
  const saveSession = spyOn(store, "putSession");
  setApp({
    store,
    media: {
      async put() {},
      async getUrl(key) { return `https://media.test/${key}`; },
      async getUploadUrl(key) { return { url: `https://media.test/${key}`, headers: {} }; },
      async get() { return null; },
    },
  });
  setBedrockClient({
    async send(command: { input: { messages: { content: { text: string }[] }[] } }) {
      const prompt = command.input.messages[0].content[0].text;
      const greeting = prompt?.includes("NEW EVENT: The session has just started");
      const cook = prompt?.includes("COOK JUST SAID");
      if (greeting || cook) prompts.push(prompt);
      const decision = greeting
        ? opening ?? { action: "speak", say: `I have a quick question. ${question}`, asks, ops: [water] }
        : cook ? await reply(prompt) : { action: "silent", ops: [] };
      return {
        stream: (async function* () {
          const text = JSON.stringify({ lang: "en", ...decision });
          if (greeting && greetingTail) {
            const cut = text.indexOf(question);
            yield { contentBlockDelta: { delta: { text: text.slice(0, cut) } } };
            await greetingTail;
            yield { contentBlockDelta: { delta: { text: text.slice(cut) } } };
          } else yield { contentBlockDelta: { delta: { text } } };
          yield { messageStop: { stopReason: "end_turn" } };
        })(),
      };
    },
  } as unknown as Parameters<typeof setBedrockClient>[0]);

  let stt!: SttEvents;
  const tts: TtsProvider = {
    name: "test",
    async synthesize(text, _lang, onChunk) {
      synthesis.push(text);
      onChunk({ data: new Uint8Array(48000), sampleRate: 24000, encoding: "pcm_s16le" });
    },
  };
  const session = new Session("cook", (message) => messages.push(message), {
    model: "capture-session-test",
    stt: {
      name: "test", endpointSilenceMs: 350,
      async open(_opts, events) {
        stt = events;
        return { write() {}, close() {}, commit() {} };
      },
    },
    tts,
  });
  // Session shutdown persists the draft, then launches a separate Bedrock
  // scribe/review workflow outside the voice path under test.
  spyOn(session as unknown as { finishInBackground(): Promise<void> }, "finishInBackground").mockResolvedValue(undefined);
  activeSession = session;
  // Scripted openings use the contextual greeting of a resumed recording.
  const draft = newRecipeRecord("cook");
  if (!fresh) await store.putRecipe(draft);
  await session.onText(JSON.stringify({ type: "session.start", mode: "capture", lang: fresh ? "hi" : "en", recipeId: fresh ? undefined : draft.recipeId }));
  await setImmediate();
  return {
    session, stt, synthesis, prompts, messages, saveSession,
    audio: () => messages.filter((m) => m.type === "tts.audio"),
    say: () => messages.filter((m) => m.type === "agent.say").map((m) => m.text),
    async finish() {
      await session.onClose();
      await setImmediate();
    },
  };
}
