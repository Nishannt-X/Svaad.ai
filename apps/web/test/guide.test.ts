import { GuideFlow, ignoreGuideTranscript, guideLangCommand, guideLangSwitched } from "@svaad/contracts/guide";
import { describe, expect, test } from "bun:test";
import { answer, cameraAnswer, findIngredients, quantityAnswer } from "../lib/guide/answer";
import { guideGap } from "../lib/guide/feedback";
import { sampleById } from "../lib/seeds";

const dal = sampleById("leela-dal-tadka")!.ledger;

describe("cook-along answers", () => {
  test("finds ingredients by Hinglish, English and Hindi names", () => {
    expect(findIngredients("kitna ghee dalna hai", dal.ingredients).map((i) => i.name.en)).toEqual(["Ghee"]);
    expect(findIngredients("how much cumin?", dal.ingredients).map((i) => i.name.en)).toEqual(["Cumin"]);
    expect(findIngredients("हल्दी कितनी?", dal.ingredients).map((i) => i.name.en)).toEqual(["Turmeric"]);
  });

  test("quotes her words and provenance, never a new number", () => {
    const a = answer("kitna ghee?", dal, 2);
    expect(a.kind).toBe("quantity");
    expect(a.text.en).toContain("do bade chammach");
    expect(a.text.en).toContain("camera");
    const salt = answer("namak kitna?", dal, 0);
    expect(salt.text.en).toContain("andaaz");
    expect(salt.text.en).not.toMatch(/\d/);
  });

  test("missing amounts say so", () => {
    const ing = { ...dal.ingredients[0], quantity: { ...dal.ingredients[0].quantity, provenance: "missing" as const, text: "", amount: null, unit: null } };
    expect(quantityAnswer(ing).en).toContain("didn't say");
  });

  test("time and heat questions use the step's cues", () => {
    expect(answer("kab tak?", dal, 2).text.en).toContain("cumin crackles");
    expect(answer("aanch kitni rakhu?", dal, 2).text.en).toContain("medium");
    expect(answer("aanch kitni?", dal, 1).text.en).toContain("didn't say");
  });

  test("unrelated questions fall back to her tips without inventing", () => {
    const a = answer("can I use butter instead?", dal, 3);
    expect(a.text.en).toContain("didn't talk about that");
  });

  test("camera answer compares with the cook's cue", () => {
    expect(cameraAnswer(dal.steps[2]).en).toContain("Compare with the cook's cue");
  });
});

describe("cook-along feedback", () => {
  test("asks about vague amounts and missing cues, skips known answers and unrelated speech", () => {
    const gap = (text: string, step = 0) => guideGap(text, answer(text, dal, step), dal, step);
    expect(gap("नमक कितना?")).toMatchObject({ ingredientId: dal.ingredients[3].id });
    expect(gap("How much water?")).toBeNull();
    expect(gap("aanch kitni?", 1)).toMatchObject({ stepId: dal.steps[1].id });
    expect(gap("Can I substitute butter for ghee?", 2)).toMatchObject({ stepId: dal.steps[2].id });
    expect(gap("What's the weather today?")).toBeNull();
  });
});

test("the dal lesson waits for rinsing before discussing the cooker or starting a timer", () => {
  for (const lang of ["en","hi"] as const) {
    const guide = new GuideFlow(dal,lang);
    const first = guide.begin("Rina");
    expect(first.say).toContain(lang==="en" ? "Rinse" : "धो");
    expect(first.say).not.toMatch(/salt|नमक|15|katori/);
    expect(guide.respond("no").seconds).toBeUndefined();
    const cooking=guide.respond("yes");
    expect(cooking.say).toContain(lang==="en"?"turmeric":"हल्दी");
    expect(cooking.seconds).toBeUndefined();
    expect(guide.progress.confirmedActions[guide.step.id]).toHaveLength(1);
    expect(guide.respond("repeat").say).toEqual(cooking.say);
    expect(guide.respond("yes").seconds).toBe(900);
    expect(guide.respond("yes").seconds).toBeUndefined();
    expect(guide.index).toBe(0);
  }
});

test("guide filters speaker fragments and noise but keeps questions and commands", () => {
  const line = "Rinse the dal. Your timer is running, wait and cancel. अब दाल डाल दीजिए।";
  for (const fragment of ["[noise]", "<silence>", "...", "TIMER is running!", "अब दाल डाल"]) {
    expect(ignoreGuideTranscript(fragment, line)).toBe(true);
  }
  for (const turn of ["wait", "yes", "I rinsed the dal", "how much water?", "हाँ", "switch to English"]) {
    expect(ignoreGuideTranscript(turn, line + " switch to English")).toBe(false);
  }
  expect(ignoreGuideTranscript("timer is running")).toBe(false);
});

test("cook-along defaults to Hinglish and parses English, Hindi and Hinglish switch requests", () => {
  const guide = new GuideFlow(dal);
  expect(guide.lang).toBe("hinglish");
  const start = guide.begin("Rina");
  expect(start.say).toContain("aapse milkar accha laga");
  expect(start.say).toContain("Ho jaaye toh bataiye");

  expect(guideLangCommand("Hindi mein batao")).toBe("hi");
  expect(guideLangCommand("हिन्दी में समझाइए")).toBe("hi");
  expect(guideLangCommand("Switch to English please")).toBe("en");
  expect(guideLangCommand("English mein bolo")).toBe("en");
  expect(guideLangCommand("Hinglish mein baat karo")).toBe("hinglish");
  expect(guideLangCommand("hinglish")).toBe("hinglish");
  expect(guideLangCommand("hing daal do")).toBeUndefined();
  expect(guideLangCommand("How much water?")).toBeUndefined();
  expect(guideLangSwitched("hinglish")).toContain("Hinglish");
});
