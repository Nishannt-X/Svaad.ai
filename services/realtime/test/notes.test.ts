import { describe, expect, test } from "bun:test";
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { stampEvidence, turnNotes } from "../src/brain/notes";

const ing = (o: Record<string, unknown>) => ({ op: "ingredient", ref: null, hi: null, en: null, amount: null, unit: null, qty_text: null, provenance: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o }) as any;
const step = (o: Record<string, unknown>) => ({ op: "step", ref: null, order: null, hi: null, en: null, vessel: null, heat: null, duration_sec: null, duration_text: null, duration_provenance: null, cues: null, tip_hi: null, tip_en: null, timing: null, ...o }) as any;
const ev = { sessionId: "ses_1", t: 252, words: "दो चम्मच घी डालो", frameKey: null, via: "live" as const, at: "2026-12-18T10:00:00.000Z" };

describe("turn notes", () => {
  test("a held question, then the late answer that fills it", () => {
    const a = applyOps(emptyLedger("r"), [ing({ hi: "दूध", en: "Milk" })]).ledger;
    const w = { question: "दूध कितना?", about: "quantity", ref: "ing_1", askedTurn: 1, reminded: false };
    const asked = turnNotes(a, a, [], [w], { cookTurns: 1 });
    expect(asked.map((n) => n.kind)).toEqual(["asked"]);
    expect(asked[0]!.text.en).toContain("Milk");
    const b = applyOps(a, [ing({ ref: "ing_1", amount: 1, unit: "l", qty_text: "एक लीटर", provenance: "said" })]).ledger;
    const later = turnNotes(a, b, [w], [], { cookTurns: 4 });
    expect(later.map((n) => n.kind)).toEqual(["answered", "filled"]);
  });

  test("step clock start and finish", () => {
    const a = applyOps(emptyLedger("r"), [step({ en: "Fry onions", cues: [{ en: "golden", hi: "सुनहरा" }], timing: "now" })], "2026-12-18T10:00:00.000Z").ledger;
    expect(turnNotes(emptyLedger("r"), a, [], [], { cookTurns: 1 }).map((n) => n.text.en)).toEqual(["Clock started: Fry onions"]);
    const b = applyOps(a, [step({ ref: "step_1", timing: "done" })], "2026-12-18T10:06:20.000Z").ledger;
    expect(turnNotes(a, b, [], [], { cookTurns: 2 }).map((n) => n.text.en)).toEqual(["Clock: Fry onions took 6 min 20 s"]);
  });
});

describe("evidence", () => {
  test("only values that changed get this moment", () => {
    const a = applyOps(emptyLedger("r"), [ing({ hi: "नमक", en: "Salt", qty_text: "स्वाद अनुसार", provenance: "estimated" })]).ledger;
    const stamped = stampEvidence(emptyLedger("r"), a, { ...ev, t: 30, words: "नमक स्वाद अनुसार" });
    const b = applyOps(stamped, [ing({ hi: "घी", en: "Ghee", amount: 2, unit: "tbsp", qty_text: "दो चम्मच", provenance: "said" })]).ledger;
    const c = stampEvidence(stamped, b, ev);
    expect(c.ingredients[0]!.quantity.evidence?.t).toBe(30);
    expect(c.ingredients[1]!.quantity.evidence).toMatchObject({ t: 252, words: "दो चम्मच घी डालो" });
  });

  test("a turn with no words or picture stamps nothing", () => {
    const a = applyOps(emptyLedger("r"), [ing({ hi: "घी", en: "Ghee", amount: 2, unit: "tbsp", qty_text: "दो चम्मच", provenance: "said" })]).ledger;
    expect(stampEvidence(emptyLedger("r"), a, { ...ev, words: "" }).ingredients[0]!.quantity.evidence).toBeUndefined();
  });
});
