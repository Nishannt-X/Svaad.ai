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
