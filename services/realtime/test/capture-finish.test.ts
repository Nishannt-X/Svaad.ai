import { expect, test } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { advance, capture, useCaptureHarness, type Reply } from "./capture-harness";

useCaptureHarness();

type Call = Awaited<ReturnType<typeof capture>>;
type Op = Record<string, unknown>;

const ingredient = (en: string, hi: string, rest: Op = {}): Op => ({ op: "ingredient", ref: null, en, hi, provenance: "missing", ...rest });
const said = (en: string, hi: string, amount: number, unit: string): Op => ingredient(en, hi, { provenance: "said", amount, unit, qty_text: `${amount} ${unit}` });
const step = (en: string, hi: string, rest: Op = {}): Op => ({ op: "step", ref: null, en, hi, ...rest });
const butter = ingredient("Butter", "मक्खन");
const cheese = ingredient("Cheese", "चीज़", { provenance: "said", amount: 1, qty_text: "एक अमूल" });

const opened = (...ops: Op[]): Reply => ({ action: "silent", ops });
const silent = (): Reply => ({ action: "silent" });

/** Moves time in small steps, so timers that start other timers run as they would live. */
async function wait(ms: number) {
  for (let t = 0; t < ms; t += 100) await advance(100);
}

async function settle() {
  for (let i = 0; i < 6; i++) await setImmediate();
}

const finish = async (call: Call) => {
  await call.session.onText(JSON.stringify({ type: "session.end", clarify: true }));
  await settle();
};

const finishNow = async (call: Call) => {
  await call.session.onText(JSON.stringify({ type: "session.end" }));
  await settle();
};

/** The cook answers: an onset, the words and enough quiet for her turn to run. */
async function speak(call: Call, text: string) {
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript(text, text, "en");
  await wait(600);
}

const ended = (call: Call) => call.messages.find((m) => m.type === "session.ended");
const count = (call: Call, type: string) => call.messages.filter((m) => m.type === type).length;
/** What Svaad said, one entry per utterance. */
const lines = (call: Call) => [...new Map(call.messages.flatMap((m) => (m.type === "agent.say" ? [[m.utteranceId, m.text] as const] : []))).values()];

test("Finish asks a missing amount aloud and saves the spoken answer before ending", async () => {
  const call = await capture(
    () => opened({ ...butter, ref: "ing_1", provenance: "said", amount: 2, unit: "tbsp", qty_text: "two spoons" }),
    undefined, opened(butter),
  );
  await finish(call);
  expect(ended(call)).toBeUndefined();
  expect(call.messages.findIndex((m) => m.type === "session.clarifying")).toBeLessThan(call.messages.findIndex((m) => m.type === "agent.say"));
  expect(call.synthesis.join(" ")).toContain("How much Butter did you use?");

  await wait(2500);
  await speak(call, "two spoons");
  expect(call.prompts.at(-1)).toContain("FINISH CLARIFICATION");
  expect(call.prompts.at(-1)).toContain("ing_1");
  expect(ended(call)?.ledger.ingredients[0]?.quantity).toMatchObject({ amount: 2, unit: "tbsp", provenance: "said" });
  expect(count(call, "session.clarifying")).toBe(1);
  expect(lines(call)).toHaveLength(1);
});

test("Finish ends at once when nothing is open", async () => {
  const call = await capture(silent, undefined, opened(said("Butter", "मक्खन", 2, "tbsp")));
  await finish(call);
  expect(ended(call)).toBeDefined();
  expect(count(call, "session.clarifying")).toBe(0);
  expect(call.synthesis).toHaveLength(0);
});

test("asks when unused ingredients go in and how the eggs are done, one question at a time", async () => {
  const replies: Reply[] = [
    opened({ op: "step", ref: "step_1", cues: [{ en: "the yolk is firm", hi: "ज़र्दी जम जाए" }] }),
    opened({ op: "step", ref: "step_1", ingredients: ["ing_2", "ing_3", "ing_4"] }),
  ];
  const call = await capture(() => replies.shift()!, undefined, opened(
    said("Egg", "अंडा", 2, "piece"), said("Onion", "प्याज़", 1, "piece"), said("Capsicum", "शिमला मिर्च", 1, "piece"), said("Butter", "मक्खन", 1, "tbsp"),
    step("Cook the egg in the pan", "अंडा तवे पर पकाएँ", { ingredients: ["ing_1"] }),
  ));
  await finish(call);
  expect(lines(call)).toHaveLength(1);
  expect(lines(call)[0]).toContain("For the Egg, how do you know when it’s done?");
  await wait(3500);
  await speak(call, "when the yolk is firm");
  expect(lines(call)).toHaveLength(2);
  expect(lines(call)[1]).toBe("When do the Onion, Capsicum and Butter go in?");
  await wait(3500);
  await speak(call, "all of them in the pan first");
  for (const id of ["ing_2", "ing_3", "ing_4"]) expect(call.prompts.at(-1)).toContain(id);
  expect(ended(call)?.ledger.steps[0]).toMatchObject({ ingredientIds: ["ing_1", "ing_2", "ing_3", "ing_4"], sensoryCues: [{ en: "the yolk is firm" }] });
});

test("Finish now ends in the middle of a question and keeps words still waiting for their turn", async () => {
  const call = await capture(silent, undefined, opened(butter, ingredient("Salt", "नमक")));
  await finish(call);
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("two spoons of butter", "late", "en");
  await finishNow(call);
  expect(ended(call)).toBeDefined();
  expect(call.saveSession.mock.calls.at(-1)?.[0].turns.filter((t) => t.who === "cook").map((t) => t.text)).toEqual(["two spoons of butter"]);
  const spoken = call.synthesis.length;
  await wait(120_000);
  expect(call.synthesis).toHaveLength(spoken);
  expect(count(call, "session.ended")).toBe(1);
});

test("ends after two questions without a reply", async () => {
  const call = await capture(silent, undefined, opened(butter, ingredient("Salt", "नमक"), ingredient("Milk", "दूध")));
  await finish(call);
  await wait(16_000);
  expect(ended(call)).toBeUndefined();
  expect(lines(call)).toHaveLength(2);
  await wait(16_000);
  expect(lines(call)).toHaveLength(2);
  expect(ended(call)).toBeDefined();
});

test("an amount that is still unclear is asked once more, then left as it is", async () => {
  const call = await capture(silent, undefined, opened(cheese));
  await finish(call);
  expect(lines(call)[0]).toContain("I noted “एक अमूल” for Cheese. How much is that?");
  await wait(4000);
  await speak(call, "one amul");
  expect(lines(call)).toHaveLength(2);
  expect(lines(call)[1]).toBe("Sorry, I didn't catch that. I noted “एक अमूल” for Cheese. How much is that?");
  await wait(4000);
  await speak(call, "one amul, that is all");
  expect(lines(call)).toHaveLength(2);
  expect(ended(call)?.ledger.ingredients[0]?.quantity).toMatchObject({ text: "एक अमूल" });
});

test("a declined question is not asked again", async () => {
  const call = await capture(
    (prompt) => opened({ op: "resolve_question", id: /ledger question ids: ([\w:]+)/.exec(prompt)![1], status: "dismissed" }),
    undefined, opened(cheese, butter),
  );
  await finish(call);
  for (let i = 0; i < 2; i++) {
    await wait(4000);
    await speak(call, "leave that one");
  }
  expect(lines(call)).toHaveLength(2);
  expect(lines(call)[0]).toContain("Cheese");
  expect(lines(call)[1]).toContain("Butter");
  expect(ended(call)?.ledger.openQuestions.map((q) => q.status)).toEqual(["dismissed", "dismissed"]);
});

test("speaking over a closing question stops it; the facts are kept and it is asked again only while open", async () => {
  const replies: Reply[] = [
    opened(said("Salt", "नमक", 1, "tsp")),
    opened({ op: "step", ref: "step_1", cues: [{ en: "golden", hi: "सुनहरा" }] }),
  ];
  const call = await capture(() => replies.shift()!, undefined, opened(
    said("Onion", "प्याज़", 1, "piece"), step("Fry the onion", "प्याज़ भूनें", { ingredients: ["ing_1"] }),
  ));
  await finish(call);
  expect(lines(call)[0]).toContain("how do you know it’s done?");
  await advance(100);
  call.stt.onSpeechStart();
  expect(call.messages.at(-2)?.type).toBe("tts.stop");
  const audio = call.audio().length;
  await wait(3000);
  expect(call.audio()).toHaveLength(audio);
  call.stt.onSpeechEnd();
  call.stt.onTranscript("and a spoon of salt", "salt", "en");
  await wait(600);

  // The salt is recorded, and the question she talked over comes back once.
  expect(lines(call)).toHaveLength(2);
  expect(lines(call)[1]).toContain("how do you know it’s done?");
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("when it is golden", "golden", "en");
  await wait(600);
  // The onion question is settled; only the salt that just came up is left.
  expect(lines(call)).toHaveLength(3);
  expect(lines(call)[2]).toBe("When does the Salt go in?");
  await finishNow(call);
  expect(ended(call)?.ledger.ingredients[1]?.quantity).toMatchObject({ amount: 1, unit: "tsp" });
});

test("noise while waiting for an answer does not hold the call open", async () => {
  const call = await capture(silent, undefined, opened(butter));
  await finish(call);
  await wait(5000);
  call.stt.onSpeechStart();
  call.stt.onSpeechEnd();
  call.stt.onTranscript("[cough]", "cough", null);
  await wait(9000);
  expect(ended(call)).toBeUndefined();
  await wait(5000);
  expect(ended(call)).toBeDefined();
  expect(lines(call)).toHaveLength(1);
});

test("when the cook says she is done, Svaad closes its line, asks what is open and marks the recipe complete", async () => {
  const call = await capture((prompt) => prompt.includes("FINISH CLARIFICATION")
    ? opened({ ...butter, ref: "ing_1", provenance: "said", amount: 1, unit: "tbsp", qty_text: "one spoon" })
    : { action: "speak", say: "Wonderful.", end_session: true }, undefined, opened(butter));
  await speak(call, "that is it, we are done");
  expect(lines(call)).toEqual(["Wonderful."]);
  await wait(2500);
  expect(lines(call)[1]).toContain("How much Butter did you use?");
  await wait(3500);
  await speak(call, "one spoon");
  expect(ended(call)?.ledger).toMatchObject({ status: "complete", ingredients: [{ quantity: { amount: 1 } }] });
});

test("asking to skip the questions ends the call without them", async () => {
  const call = await capture(() => ({ action: "speak", say: "Goodbye.", end_session: true, skip_clarification: true }), undefined, opened(butter));
  await speak(call, "just finish, no questions");
  await wait(2500);
  expect(lines(call)).toEqual(["Goodbye."]);
  expect(ended(call)?.ledger.status).toBe("complete");

  const later = await capture(() => ({ action: "silent", end_session: true, skip_clarification: true }), undefined, opened(butter, ingredient("Salt", "नमक")));
  await finish(later);
  await wait(3500);
  await speak(later, "no more questions, finish");
  expect(lines(later)).toHaveLength(1);
  expect(ended(later)).toBeDefined();
});

test("a reply still being written when Finish is tapped stays unsaid, but its facts are kept", async () => {
  const reply = Promise.withResolvers<Reply>();
  const call = await capture(() => reply.promise, undefined, opened());
  await speak(call, "add a spoon of butter");
  await finish(call);
  reply.resolve({ action: "speak", say: "Lovely. May I see the pan?", camera: { reason: "the pan", step_ref: null }, ops: [said("Butter", "मक्खन", 1, "tbsp")] });
  await settle();
  expect(call.synthesis).toHaveLength(0);
  expect(count(call, "agent.request_camera")).toBe(0);
  expect(ended(call)?.ledger.ingredients).toMatchObject([{ name: { en: "Butter" }, quantity: { amount: 1 } }]);
});

test("an ignored request for a picture does not stop the closing questions", async () => {
  const call = await capture(() => ({ action: "speak", say: "Show me the dish.", camera: { reason: "the finished dish", step_ref: null }, end_session: true }), undefined, opened(butter));
  await speak(call, "we are done");
  await wait(20_000);
  expect(lines(call)).toHaveLength(1);
  await wait(15_000);
  expect(lines(call)[1]).toContain("How much Butter did you use?");
});

test("the call ends even when speech recognition never reports the end of her words", async () => {
  const call = await capture(silent, undefined, opened(butter));
  await finish(call);
  await wait(3000);
  call.stt.onSpeechStart();
  await wait(180_000);
  expect(ended(call)).toBeUndefined();
  await wait(15_000);
  expect(ended(call)).toBeDefined();
});

test("a question asked just before time runs out still gets its answer", async () => {
  const replies: Reply[] = [silent(), opened({ ...butter, ref: "ing_1", provenance: "said", amount: 2, unit: "tbsp", qty_text: "two spoons" })];
  const call = await capture(() => replies.shift()!, undefined, opened(butter, ingredient("Salt", "नमक")));
  await finish(call);
  await wait(3000);
  call.stt.onSpeechStart();
  await wait(174_000);
  call.stt.onSpeechEnd();
  call.stt.onTranscript("a long story", "story", "en");
  await wait(6000);
  expect(lines(call)).toHaveLength(2);
  expect(ended(call)).toBeUndefined();
  await speak(call, "two spoons");
  expect(ended(call)?.ledger.ingredients[0]?.quantity).toMatchObject({ amount: 2, unit: "tbsp" });
  expect(lines(call)).toHaveLength(2);
});

test("cutting something thin is not mistaken for frying it", async () => {
  const call = await capture(silent, undefined, opened(said("Onion", "प्याज़", 1, "piece"), step("Slice the onion thin", "प्याज़ पतला काट लें", { ingredients: ["ing_1"] })));
  await finish(call);
  expect(lines(call)).toHaveLength(0);
  expect(ended(call)).toBeDefined();
});

test("an unclear amount is asked at a short pause while cooking, once", async () => {
  const replies: Reply[] = [silent(), opened(cheese), opened({ ...cheese, ref: "ing_1", amount: 200, unit: "g", qty_text: "200 grams" })];
  const call = await capture(() => replies.shift() ?? silent(), undefined, opened());
  await speak(call, "let us start");
  await speak(call, "one amul cheese");
  await wait(6000);
  expect(lines(call)).toHaveLength(0);
  await wait(7000);
  expect(lines(call)).toEqual(["I noted “एक अमूल” for Cheese. How much is that?"]);
  await speak(call, "200 grams");
  expect(call.prompts.at(-1)).toContain("LIVE CLARIFICATION");
  await wait(60_000);
  expect(lines(call)).toHaveLength(1);
  await finish(call);
  expect(ended(call)?.ledger.ingredients[0]?.quantity).toMatchObject({ amount: 200, unit: "g" });
});

test("an amount nobody answered while cooking gets another chance at the end", async () => {
  const call = await capture(silent, undefined, opened(butter));
  await speak(call, "let us start");
  await speak(call, "the pan is hot");
  await wait(13_000);
  expect(lines(call)).toHaveLength(1);
  await finish(call);
  expect(lines(call)[1]).toContain("How much Butter did you use?");
});

test("closing questions stay in the language Svaad has been speaking", async () => {
  const call = await capture(silent, undefined, { action: "speak", say: "नमस्ते जी।", ops: [butter, ingredient("Salt", "नमक")] });
  await wait(2000);
  await finish(call);
  expect(lines(call)[1]).toBe("पूरा करने से पहले, एक छोटा सा सवाल। मक्खन की मात्रा कितनी थी?");
});

const eggs = [said("Egg", "अंडा", 2, "piece"), step("Cook the egg in the pan", "अंडा तवे पर पकाएँ", { ingredients: ["ing_1"] })];

test("an unrelated reply is recorded and the open question is asked once more", async () => {
  const replies: Reply[] = [opened(said("Salt", "नमक", 1, "tsp")), silent()];
  const call = await capture(() => replies.shift() ?? silent(), undefined, opened(...eggs));
  await finish(call);
  await wait(3500);
  await speak(call, "oh and one teaspoon of salt");
  expect(ended(call)).toBeUndefined();
  expect(lines(call)[1]).toBe("For the Egg, how do you know when it’s done?");
  await wait(3500);
  await speak(call, "let me think");
  // Still open after its second chance: the next question, never a third time.
  expect(lines(call).filter((l) => l.includes("Egg"))).toHaveLength(2);
  await wait(20_000);
  expect(ended(call)?.ledger.ingredients[1]?.quantity).toMatchObject({ amount: 1, unit: "tsp" });
});

test("a declined question about how a step ends is not asked again", async () => {
  const call = await capture(() => opened({ op: "resolve_question", id: "q_done_step_1", status: "dismissed" }), undefined,
    opened(said("Onion", "प्याज़", 1, "piece"), step("Fry the onion", "प्याज़ भूनें", { ingredients: ["ing_1"] })));
  await finish(call);
  expect(lines(call)[0]).toContain("how do you know it’s done?");
  await wait(3500);
  await speak(call, "I could not say");
  expect(lines(call)).toHaveLength(1);
  expect(ended(call)?.ledger.openQuestions).toMatchObject([{ id: "q_done_step_1", status: "dismissed" }]);
});

test("a typed answer in progress keeps Svaad waiting", async () => {
  const call = await capture(
    (prompt) => (prompt.includes("ing_1)") ? opened({ ...butter, ref: "ing_1", provenance: "said", amount: 2, unit: "tbsp", qty_text: "two spoons" }) : silent()),
    undefined, opened(butter, ingredient("Salt", "नमक")),
  );
  await finish(call);
  await wait(3000);
  for (let i = 0; i < 10; i++) {
    await call.session.onText(JSON.stringify({ type: "client.activity" }));
    await wait(2000);
  }
  expect(lines(call)).toHaveLength(1);
  await call.session.onText(JSON.stringify({ type: "text.input", text: "two spoons" }));
  await wait(600);
  expect(lines(call)[1]).toContain("How much Salt");
  await finishNow(call);
  expect(ended(call)?.ledger.ingredients.map((i) => i.quantity.amount)).toEqual([2, null]);
});
