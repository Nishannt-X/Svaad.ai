import { describe, expect, test } from "bun:test";
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { Decision, parseOps } from "../src/brain/schema";
import { extractJsonObject } from "../src/llm/bedrock";
import { similarity } from "../src/session/session";
import { Framer } from "../src/voice/types";
import { wavToPcm } from "../src/voice/sarvam";
import { renderBookHtml } from "../src/book/template";

const ing = (o: Record<string, unknown>) => ({ op: "ingredient", ref: null, hi: null, en: null, amount: null, unit: null, qty_text: null, provenance: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o }) as any;

describe("ledger ops", () => {
  test("adds, updates by name and never duplicates", () => {
    let l = emptyLedger("r");
    l = applyOps(l, [ing({ hi: "तेल", en: "Oil", amount: 2, unit: "tbsp", qty_text: "दो चम्मच" })]).ledger;
    l = applyOps(l, [ing({ en: "oil", amount: 3, qty_text: "तीन चम्मच" })]).ledger;
    expect(l.ingredients).toHaveLength(1);
    expect(l.ingredients[0]!.quantity).toMatchObject({ amount: 3, provenance: "said" });
    expect(l.version).toBe(2);
  });
  test("missing quantity opens a question that closes when answered", () => {
    let l = applyOps(emptyLedger("r"), [ing({ hi: "नमक", en: "Salt" })]).ledger;
    expect(l.ingredients[0]!.quantity.provenance).toBe("missing");
    expect(l.openQuestions.filter((q) => q.status === "open")).toHaveLength(1);
    l = applyOps(l, [ing({ ref: "ing_1", qty_text: "थोड़ा सा", provenance: "estimated" })]).ledger;
    expect(l.ingredients[0]!.quantity).toMatchObject({ provenance: "estimated", amount: null, text: "थोड़ा सा" });
    expect(l.openQuestions[0]!.status).toBe("answered");
  });
  test("a vague phrase marked 'said' is stored as an estimate", () => {
    const l = applyOps(emptyLedger("r"), [
      ing({ hi: "ठंडा पानी", en: "Cold water", qty_text: "थोड़ा सा", provenance: "said" }),
      ing({ en: "Sugar", qty_text: "आधा चम्मच", provenance: "said" }),
      { op: "servings", count: null, text: "थोड़ा सा", provenance: "said" } as any,
    ]).ledger;
    expect(l.ingredients[0]!.quantity.provenance).toBe("estimated");
    expect(l.ingredients[1]!.quantity.provenance).toBe("said");
    expect(l.servings.provenance).toBe("estimated");
  });
  test("Svaad's clock times a step from when it is done to when the next begins", () => {
    const step = (o: Record<string, unknown>) => ({ op: "step", ref: null, hi: null, en: null, ...o }) as any;
    let l = applyOps(emptyLedger("r"), [step({ en: "Fry the onions", cues: [{ en: "until golden brown", hi: "सुनहरा होने तक" }], timing: "now" })], "2026-12-17T10:00:00.000Z").ledger;
    expect(l.steps[0]!.startedAt).toBe("2026-12-17T10:00:00.000Z");
    l = applyOps(l, [step({ en: "Add the tomato puree", timing: "now" })], "2026-12-17T10:06:20.000Z").ledger;
    expect(l.steps[0]!.timedSec).toBe(380);
    expect(l.steps[0]!.durationSec).toBeNull(); // the cook's own words stay separate
    l = applyOps(l, [step({ ref: "step_2", timing: "done" })], "2026-12-17T10:10:00.000Z").ledger;
    expect(l.steps[1]!.timedSec).toBe(220);
    // Two steps reported in one breath: the first stops, with no made-up time.
    l = applyOps(l, [step({ en: "Heat oil", timing: "now" }), step({ en: "Add cumin", timing: "now" })], "2026-12-17T10:10:30.000Z").ledger;
    expect(l.steps[2]!.cueAt).toBe("2026-12-17T10:10:30.000Z");
    expect(l.steps[2]!.timedSec).toBeNull();
    l.steps = l.steps.slice(0, 2);
    // A step only described, never timed, stays untimed.
    l = applyOps(l, [step({ en: "Garnish with coriander" })], "2026-12-17T10:11:00.000Z").ledger;
    expect(l.steps[2]!.startedAt).toBeNull();
  });
  test("keeps the clearest cue and drops tips that repeat the step", () => {
    const step = (o: Record<string, unknown>) => ({ op: "step", ref: null, hi: null, en: null, ...o }) as any;
    let l = applyOps(emptyLedger("r"), [step({ en: "Fry onion in oil", cues: [{ en: "Onion changes colour", hi: "" }] })]).ledger;
    l = applyOps(l, [step({ ref: "step_1", cues: [{ en: "Onion should become (change colour)", hi: "" }, { en: "Onion turns goldenish brown", hi: "" }] })]).ledger;
    l = applyOps(l, [step({ ref: "step_1", cues: [{ en: "turns goldenish brown", hi: "" }] })]).ledger;
    expect(l.steps[0]!.sensoryCues.map((c) => c.en)).toEqual(["Onion turns goldenish brown"]);
    l = applyOps(l, [step({ en: "Puree three tomatoes in the grinder", tip: { en: "Puree tomatoes in the grinder", hi: "" } })]).ledger;
    expect(l.steps[1]!.tips).toHaveLength(0);
  });
  test("a new amount clears an old 'still unknown' note", () => {
    let l = applyOps(emptyLedger("r"), [ing({ en: "Onion", qty_note: "quantity still unknown" })]).ledger;
    l = applyOps(l, [ing({ ref: "ing_1", amount: 2, unit: "piece", qty_text: "दो प्याज़" })]).ledger;
    expect(l.ingredients[0]!.quantity.note).toBeNull();
  });
  test("refuses a measured provenance with no amount or words", () => {
    const l = applyOps(emptyLedger("r"), [ing({ en: "Sugar", provenance: "said" })]).ledger;
    expect(l.ingredients[0]!.quantity.provenance).toBe("missing");
  });
  test("steps link ingredients by name and keep order", () => {
    let l = applyOps(emptyLedger("r"), [ing({ hi: "पानी", en: "Water", amount: 1.5, unit: "cup", qty_text: "डेढ़ कप" })]).ledger;
    l = applyOps(l, [{ op: "step", ref: null, hi: "पानी उबालें", en: "Boil water", ingredients: ["Water"], heat: "high", duration_sec: 120, cues: [{ hi: "बुलबुले", en: "bubbles" }] } as any]).ledger;
    expect(l.steps[0]).toMatchObject({ order: 1, ingredientIds: ["ing_1"], heat: "high", durationSec: 120, durationProvenance: "said" });
    l = applyOps(l, [{ op: "remove_step", ref: "step_1" } as any]).ledger;
    expect(l.steps).toHaveLength(0);
  });
  test("cook anonymous and named", () => {
    let l = applyOps(emptyLedger("r"), [{ op: "cook", mode: "anonymous", name: null, address_as: null }]).ledger;
    expect(l.cook).toMatchObject({ mode: "anonymous", name: null, addressAs: "aap" });
    l = applyOps(l, [{ op: "cook", mode: "named", name: "Sharda", address_as: null }]).ledger;
    expect(l.cook).toMatchObject({ mode: "named", name: "Sharda", addressAs: "Sharda ji" });
  });
});

describe("decision parsing", () => {
  test("invalid ops are dropped individually", () => {
    const d = Decision.parse({ action: "speak", say: "जी", ops: [{ op: "dish", hi: "पोहा", en: "Poha" }, { op: "nonsense" }] });
    const { ops, errors } = parseOps(d.ops);
    expect(ops).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });
  test("extracts JSON from fenced output with trailing comma", () => {
    expect(extractJsonObject('```json\n{"a":1,"b":[1,2,],}\n```')).toEqual({ a: 1, b: [1, 2] });
  });
  test("lenient on numbers given as strings", () => {
    const { ops } = parseOps([ing({ en: "Milk", amount: "1.5" })]);
    expect((ops[0] as any).amount).toBe(1.5);
  });
});

describe("voice helpers", () => {
  test("framer emits exact frames and keeps the remainder", () => {
    const f = new Framer(4);
    expect(f.push(new Uint8Array(6))).toHaveLength(1);
    expect(f.push(new Uint8Array(2))).toHaveLength(1);
    expect(f.push(new Uint8Array(1))).toHaveLength(0);
  });
  test("echo similarity", () => {
    expect(similarity("जी, दो चम्मच तेल", "जी दो चम्मच तेल डाल दिया")).toBeGreaterThanOrEqual(0.6);
    expect(similarity("अब नमक डालो", "जी, दो चम्मच तेल")).toBeLessThan(0.6);
  });
  test("wav parsing finds the data chunk", () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    const h = new Uint8Array(44);
    const dv = new DataView(h.buffer);
    h.set([82, 73, 70, 70], 0); h.set([87, 65, 86, 69], 8); h.set([102, 109, 116, 32], 12);
    dv.setUint32(16, 16, true); dv.setUint32(24, 24000, true); h.set([100, 97, 116, 97], 36); dv.setUint32(40, 4, true);
    const wav = new Uint8Array(48); wav.set(h); wav.set(pcm, 44);
    expect(wavToPcm(wav)).toEqual({ pcm, sampleRate: 24000 });
  });
});

describe("book template", () => {
  test("renders bilingual content with provenance marks and escapes HTML", () => {
    let l = emptyLedger("r");
    l = applyOps(l, [
      { op: "dish", hi: "पोहा", en: "Poha <script>", region: null, category: null, diet: null } as any,
      ing({ hi: "नमक", en: "Salt", qty_text: "थोड़ा सा", provenance: "estimated" }),
    ]).ledger;
    const html = renderBookHtml(l);
    expect(html).toContain("पोहा");
    expect(html).toContain("अंदाज़ से");
    expect(html).not.toContain("<script>");
  });
});

describe("questions while the cook talks", () => {
  test("a waiting question is reminded once, in its original words, after the cook has moved on", async () => {
    const { CaptureBrain } = await import("../src/brain/capture");
    const l = applyOps(emptyLedger("r"), [ing({ hi: "दूध", en: "Milk" })]).ledger;
    const brain = new CaptureBrain(l) as any;
    brain.recordSvaad("जी, दूध भगोने में। कितना दूध डालना है?", { about: "quantity", ref: null });
    expect(brain.waiting[0].ref).toBe("ing_1"); // read from the question when the model leaves ref empty
    expect(brain.reminderFor("hi")).toBeNull(); // too soon: the cook is finishing their thought
    brain.cookTurns = 3;
    expect(brain.reminderFor("hi").text).toBe("और, कितना दूध डालना है?");
    brain.recordSvaad("जी। और, कितना दूध डालना है?", { about: "quantity", ref: "ing_1" });
    expect(brain.reminderFor("hi")).toBeNull(); // only one reminder
    brain.ledger = applyOps(brain.ledger, [ing({ ref: "ing_1", amount: 1, unit: "l", qty_text: "एक लीटर" })]).ledger;
    brain.settleWaiting();
    expect(brain.waiting).toHaveLength(0); // a late answer settles it
  });
});
