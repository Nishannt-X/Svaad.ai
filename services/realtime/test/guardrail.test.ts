import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { emptyLedger } from "@svaad/contracts";
import { config } from "../src/config";
import { applyGuardrail, GUARDRAIL_LINE, GuardrailBlocked, guardrailOn, setBedrockClient, streamJson } from "../src/llm/bedrock";
import { guardPublicText, restApi } from "../src/api/rest";
import { newRecipeRecord, setApp } from "../src/app/context";
import { MemoryStore } from "../src/store/memory";
import { LocalMedia } from "../src/store/media";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CaptureBrain } from "../src/brain/capture";

/** A fake Bedrock runtime client: records every command and answers from a script. */
function fakeClient(answer: (name: string, input: any, calls: { name: string; input: any }[]) => any) {
  const calls: { name: string; input: any }[] = [];
  const client = {
    calls,
    async send(cmd: any) {
      const name = cmd.constructor.name;
      calls.push({ name, input: cmd.input });
      const a = answer(name, cmd.input, calls);
      if (a instanceof Error) throw a;
      return a;
    },
  };
  return client;
}

/** A ConverseStream response that streams the given text and stops for the given reason. */
function stream(text: string, stopReason = "end_turn") {
  return {
    stream: (async function* () {
      yield { contentBlockDelta: { delta: { text } } };
      yield { messageStop: { stopReason } };
    })(),
  };
}

const saved = { id: config.guardrailId, version: config.guardrailVersion };
beforeEach(() => {
  config.guardrailId = "gr-test";
  config.guardrailVersion = "1";
});
afterEach(() => {
  config.guardrailId = saved.id;
  config.guardrailVersion = saved.version;
  setBedrockClient(null);
});

describe("guardrail config", () => {
  test("off when no id or version is set", async () => {
    config.guardrailId = "";
    expect(guardrailOn()).toBe(false);
    const c = fakeClient(() => stream('{"say":"ok"}'));
    setBedrockClient(c as any);
    await streamJson({ modelId: "m", system: "s", user: "u", guardText: "namak kitna" });
    expect(c.calls[0]!.input.guardrailConfig).toBeUndefined();
    expect(c.calls[0]!.input.messages[0].content.some((b: any) => b.guardContent)).toBe(false);
    expect(await applyGuardrail("anything", "OUTPUT")).toEqual({ blocked: false, text: null });
    expect(c.calls.length).toBe(1);
  });

  test("on: ConverseStream gets an async guardrail with trace off, and only her words are guarded", async () => {
    const c = fakeClient(() => stream('{"say":"ji"}'));
    setBedrockClient(c as any);
    const r = await streamJson({ modelId: "moonshotai.kimi-k2.5", system: "s", user: "LEDGER ...", guardText: "do chammach namak" });
    expect(r.json).toEqual({ say: "ji" });
    const input = c.calls[0]!.input;
    expect(input.guardrailConfig).toEqual({ guardrailIdentifier: "gr-test", guardrailVersion: "1", trace: "disabled", streamProcessingMode: "async" });
    expect(input.messages[0].content.at(-1)).toEqual({ guardContent: { text: { text: "do chammach namak" } } });
  });

  test("calls without the person's words are not guarded", async () => {
    const c = fakeClient(() => stream('{"say":"ji"}'));
    setBedrockClient(c as any);
    await streamJson({ modelId: "m", system: "s", user: "u" });
    expect(c.calls[0]!.input.guardrailConfig).toBeUndefined();
  });

  test("an intervention raises GuardrailBlocked instead of a parse error", async () => {
    setBedrockClient(fakeClient(() => stream("Sorry, I can't help with that.", "guardrail_intervened")) as any);
    const e = await streamJson({ modelId: "m", system: "s", user: "u", guardText: "x" }).catch((x) => x);
    expect(e).toBeInstanceOf(GuardrailBlocked);
    expect((e as GuardrailBlocked).where).toBe("input");
  });

  test("a model that refuses the guardrail falls back to ApplyGuardrail on her words", async () => {
    const c = fakeClient((name, input) => {
      if (name === "ApplyGuardrailCommand") return { action: "NONE", outputs: [] };
      if (input.guardrailConfig) {
        const e = new Error("The model does not support guardrails");
        e.name = "ValidationException";
        return e;
      }
      return stream('{"say":"ji"}');
    });
    setBedrockClient(c as any);
    const r = await streamJson({ modelId: "fallback-model", system: "s", user: "u", guardText: "hello" });
    expect(r.json).toEqual({ say: "ji" });
    expect(c.calls.map((x) => x.name)).toEqual(["ConverseStreamCommand", "ApplyGuardrailCommand", "ConverseStreamCommand"]);
    expect(c.calls[1]!.input).toMatchObject({ guardrailIdentifier: "gr-test", guardrailVersion: "1", source: "INPUT", content: [{ text: { text: "hello" } }] });
    expect(c.calls[2]!.input.guardrailConfig).toBeUndefined();
    // Remembered: the next call goes straight to ApplyGuardrail.
    c.calls.length = 0;
    await streamJson({ modelId: "fallback-model", system: "s", user: "u", guardText: "again" });
    expect(c.calls.map((x) => x.name)).toEqual(["ApplyGuardrailCommand", "ConverseStreamCommand"]);
  });
});

describe("a guardrail intervention does not crash a turn", () => {
  test("the capture brain says the polite line and carries on", async () => {
    setBedrockClient(fakeClient(() => stream("blocked", "guardrail_intervened")) as any);
    const brain = new CaptureBrain(emptyLedger("r1"), { model: "m", timeoutMs: 2000 });
    const out = await brain.turn({ utterance: "कुछ गलत बात" });
    expect(out.failed).toBeUndefined();
    expect(out.decision.action).toBe("speak");
    expect(out.decision.say).toBe(GUARDRAIL_LINE.hi);
    expect(out.ops).toEqual([]);
  });
});

describe("marketplace text", () => {
  test("blocked title or description → a bilingual 400", async () => {
    const c = fakeClient(() => ({ action: "GUARDRAIL_INTERVENED", outputs: [{ text: "Call {PHONE}" }] }));
    setBedrockClient(c as any);
    const e: any = await guardPublicText(["Dal", "Call me on 98xxxxxx10"]).catch((x) => x);
    expect(e.status).toBe(400);
    expect(e.code).toBe("guardrail_blocked");
    expect(e.message).toMatch(/marketplace/);
    expect(e.hi).toMatch(/[ऀ-ॿ]/);
    expect(c.calls[0]!.input).toMatchObject({ source: "OUTPUT", content: [{ text: { text: "Dal\nCall me on 98xxxxxx10" } }] });
  });

  test("clean text passes; a guardrail outage does not block publishing", async () => {
    setBedrockClient(fakeClient(() => ({ action: "NONE", outputs: [] })) as any);
    await guardPublicText(["Dal", "Grandma's dal"]);
    setBedrockClient(fakeClient(() => new Error("network")) as any);
    await guardPublicText(["Dal", "Grandma's dal"]);
  });
});

describe("POST /recipes/:id/publish with the guardrail on", () => {
  test("blocked market text is refused with a bilingual guardrail_blocked error, and nothing is listed", async () => {
    const store = new MemoryStore();
    setApp({ store, media: new LocalMedia(mkdtempSync(join(tmpdir(), "svaad-gr-")), "http://localhost") });
    const r = newRecipeRecord("dev-dadi");
    r.ledger.dish.name = { en: "Dal", hi: "दाल" };
    await store.putRecipe(r);
    setBedrockClient(fakeClient(() => ({ action: "GUARDRAIL_INTERVENED", outputs: [] })) as any);
    const res = await restApi().request(`/recipes/${r.recipeId}/publish`, {
      method: "POST",
      headers: { Authorization: "Bearer dev:dadi", "Content-Type": "application/json" },
      body: JSON.stringify({ visibility: "public", price: { amountInr: 49 }, description: { en: "Call 9876543210", hi: "" } }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("guardrail_blocked");
    expect(body.error.hi).toMatch(/[\u0900-\u097F]/);
    expect((await store.getRecipe(r.recipeId))?.listingId ?? null).toBeNull();
  });
});
