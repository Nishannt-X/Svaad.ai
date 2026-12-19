import { expect, test } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { advance, asks, capture, question, useCaptureHarness, water, type Reply } from "./capture-harness";

useCaptureHarness();

test("stops immediately, merges speech across endpoints, keeps short answers and drops the answered question", async () => {
  const call = await capture(() => ({
    action: "speak", say: `Got it. ${question}`, asks,
    ops: [{ ...water, ref: "ing_1", provenance: "said", amount: 2, unit: "cup", qty_text: "Two cups of water" }],
  }));
  expect(call.synthesis).toEqual(["I have a quick question.", question]);
  await advance(100);
  call.stt.onSpeechStart();
  expect(call.messages.at(-2)?.type).toBe("tts.stop");
  const audio = call.audio().length;
  await advance(2100);
  expect(call.audio()).toHaveLength(audio);
  call.stt.onSpeechEnd();
  await advance(200);
  call.stt.onSpeechStart();
  call.stt.onTranscript("Two cups of water", "a", "en");
  await advance(500);
  expect(call.prompts).toHaveLength(1);
  expect(call.audio()).toHaveLength(audio);

  call.stt.onSpeechEnd();
  call.stt.onTranscript("then I stir", "b", "en");
  await advance(449);
  expect(call.prompts).toHaveLength(1);
  expect(call.audio()).toHaveLength(audio);
  await advance(1);
  expect(call.prompts[1]).toContain('COOK JUST SAID: "Two cups of water then I stir"');
  expect(call.prompts[1]).toContain("INTERRUPTION:");
  expect(call.synthesis.at(-1)).toBe("Got it.");
  expect(call.say().at(-1)).toBe("Got it.");
  const ledger = call.messages.filter((m) => m.type === "ledger.update").at(-1)?.ledger;
  expect(ledger?.ingredients[0]?.quantity).toMatchObject({ amount: 2, unit: "cup", provenance: "said" });
  await call.finish();
  const record = call.saveSession.mock.calls.at(-1)?.[0];
  expect(record?.turns.filter((turn) => turn.who === "cook").map((turn) => turn.text)).toEqual(["Two cups of water", "then I stir"]);
});

test("replays only the interrupted sentence when the onset resolves to noise", async () => {
  const call = await capture(() => ({ action: "silent" }));
  await advance(1200);
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("[cough]", "cough", null);
  await advance(449);
  expect(call.synthesis).toHaveLength(2);
  await advance(1);
  expect(call.synthesis).toEqual(["I have a quick question.", question, question]);
  expect(call.prompts).toHaveLength(1);
  expect(call.say()).toHaveLength(2);
  await call.finish();
});

test("drops echo when recognition returns two assistant sentences together", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript(`I have a quick question. ${question}`, "echo", "en");
  await advance(450);
  expect(call.messages.some((m) => m.type === "stt.final")).toBe(false);
  expect(call.prompts).toHaveLength(1);
  await call.finish();
});

test("keeps an interrupted question when it is still unanswered and the new reply selects it", async () => {
  const call = await capture(() => ({ action: "speak", say: question, asks }));
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("Can you ask that again?", "again", "en");
  await advance(450);
  expect(call.prompts[1]).toContain(question);
  expect(call.synthesis.at(-1)).toBe(question);
  await call.finish();
});

test("holds a streamed reply's remaining audio during speech and resumes it after an empty final", async () => {
  const tail = Promise.withResolvers<void>();
  const call = await capture(() => ({ action: "silent" }), tail.promise);
  expect(call.synthesis).toEqual(["I have a quick question."]);
  call.stt.onSpeechStart();
  tail.resolve();
  await advance(2500);
  expect(call.synthesis).toHaveLength(1);
  call.stt.onSpeechEnd();
  call.stt.onTranscript("", "empty", null);
  await advance(450);
  expect(call.synthesis).toEqual(["I have a quick question.", "I have a quick question.", question]);
  await call.finish();
});

test("a superseded streamed draft carries its question without marking it asked", async () => {
  const tail = Promise.withResolvers<void>();
  const call = await capture(() => ({
    action: "speak", say: `Got it. ${question}`, asks,
    ops: [{ ...water, ref: "ing_1", amount: 2, unit: "cup", qty_text: "Two cups", provenance: "said" }],
  }), tail.promise);
  expect(call.synthesis).toEqual(["I have a quick question."]);
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("Two cups", "answer", "en");
  tail.resolve();
  await advance(450);
  expect(call.prompts[1]).toContain(question);
  expect(call.prompts[1]).not.toContain("WAITING FOR ANSWER:");
  expect(call.synthesis).toEqual(["I have a quick question.", "Got it."]);
  await call.finish();
});

test("an explicit tap cancels automatic replay", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  await call.session.onText(JSON.stringify({ type: "client.interrupt" }));
  call.stt.onSpeechEnd();
  call.stt.onTranscript("", "empty", null);
  await advance(450);
  expect(call.synthesis).toHaveLength(2);
  expect(call.prompts).toHaveLength(1);
  await call.finish();
});

test("a late final stops a replay and carries the interrupted question into the next turn", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  await advance(1800);
  const replay = call.audio().at(-1)!.utteranceId;
  expect(replay).not.toBe(call.audio()[0]?.utteranceId);

  call.stt.onTranscript("Two cups of water", "late", "en");
  expect(call.messages).toContainEqual({ type: "tts.stop", utteranceId: replay });
  await advance(800);
  expect(call.prompts[1]).toContain("INTERRUPTION:");
  expect(call.prompts[1]).toContain(question);
  expect(call.prompts[1]).toContain('COOK JUST SAID: "Two cups of water"');
  expect(call.audio().at(-1)?.utteranceId).toBe(replay);
  await call.finish();
});

test("a provider disconnect during speech abandons automatic replay", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  call.stt.onClose?.();
  await advance(100);
  expect(call.synthesis).toHaveLength(2);
  expect(call.prompts).toHaveLength(1);
  await call.finish();
});

test("a disconnect during newer speech gives a recovered stream time before answering an older final", async () => {
  const call = await capture(() => ({ action: "speak", say: "Got it." }));
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onSpeechStart();
  call.stt.onTranscript("Two cups", "old", "en");
  call.stt.onClose?.();
  await advance(799);
  expect(call.prompts).toHaveLength(1);
  expect(call.synthesis).toHaveLength(2);
  await advance(1);
  expect(call.prompts[1]).toContain('COOK JUST SAID: "Two cups"');
  expect(call.synthesis.at(-1)).toBe("Got it.");
  await call.finish();
});

test("a continuation supersedes an unspoken model turn and retries with both parts", async () => {
  const first = Promise.withResolvers<Reply>();
  const call = await capture((prompt) => prompt.includes('COOK JUST SAID: "Add the cumin"')
    ? first.promise
    : { action: "speak", say: "Cumin after the ghee melts." });
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("Add the cumin", "first", "en");
  await advance(450);
  expect(call.prompts).toHaveLength(2);
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("after the ghee melts", "second", "en");
  await advance(450);
  first.resolve({ action: "speak", say: "Does the cumin go in now?" });
  await setImmediate();
  expect(call.prompts[2]).toContain('COOK JUST SAID: "Add the cumin after the ghee melts"');
  expect(call.synthesis.slice(2)).toEqual(["Cumin after the ghee melts."]);
  await call.finish();
});

test("ending the session preserves finals that were still waiting for quiet", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("Add two cups of water", "water", "en");
  await call.finish();
  expect(call.prompts).toHaveLength(1);
  const record = call.saveSession.mock.calls.at(-1)?.[0];
  expect(record?.turns.find((turn) => turn.who === "cook")?.text).toBe("Add two cups of water");
});

test("answers consecutive Hindi transcripts when the provider skips processing", async () => {
  const call = await capture(
    () => ({ action: "speak", say: "आगे बताइए।" }),
    undefined,
    { action: "speak", say: "नमस्ते, मैं स्वाद एआई हूँ। आज क्या बनाना सीखाएँगे?" },
  );
  const words = ["आपको मेरा नाम पता है?", "क्या आपको मेरा नाम पता है?", "आज Maggi बनाएंगे।"];
  for (const [i, text] of words.entries()) {
    call.stt.onSpeechStart();
    call.stt.onTranscript(text, String(i), "hi");
    await advance(799);
    expect(call.prompts).toHaveLength(i + 1);
    await advance(1);
    expect(call.prompts[i + 1]).toContain(text);
    expect(call.synthesis.at(-1)).toBe("आगे बताइए।");
    await advance(2000);
  }
  await call.finish();
});

test("an empty final without processing releases playback after quiet", async () => {
  const call = await capture(() => ({ action: "silent" }));
  call.stt.onSpeechStart();
  call.stt.onTranscript("", "noise", null);
  await advance(800);
  expect(call.synthesis.length).toBeGreaterThan(2);
  expect(call.prompts).toHaveLength(1);
  await call.finish();
});
