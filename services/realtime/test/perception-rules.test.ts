import { describe, expect, test } from "bun:test";
import { clashes, isVague, parseTime, repair, ruleErrors, type ReportLike } from "../src/perception/rules";
import type { TimelineEvent } from "../src/perception/timeline";

const seen = (t: number, extra: Record<string, unknown> = {}): TimelineEvent =>
  ({ kind: "seen", t, frame: `f${t}.jpg`, obs: { useful: true, contents: ["dal"], added: [], ...extra } }) as unknown as TimelineEvent;
const heard = (t: number, text: string): TimelineEvent => ({ kind: "heard", t, end: t + 2, text, lang: "hi" }) as TimelineEvent;
const looked = (t: number, answer: string): TimelineEvent => ({ kind: "looked", t, frame: "x.jpg", question: "q", answer }) as TimelineEvent;

const base = (): ReportLike => ({ ingredients: [], steps: [], mismatches: [], doubts: [] });
const salt = (provenance: "said" | "estimated", quantity: string, sources: ("heard" | "seen")[] = ["heard"]) => ({
  hi: "नमक", en: "salt", quantity, provenance, evidence: sources.map((s) => ({ t: 90, source: s, detail: "" })),
});

describe("time parsing", () => {
  test("m:ss and seconds", () => {
    expect(parseTime("4:23")).toBe(263);
    expect(parseTime("387.5")).toBe(387.5);
    expect(() => parseTime("four")).toThrow();
  });
});

describe("provenance rules", () => {
  test("vague amount cannot be said", () => {
    expect(isVague("taste के according")).toBe(true);
    const r = { ...base(), ingredients: [salt("said", "to taste (स्वाद के अनुसार)")] };
    expect(ruleErrors(r, [])[0]).toContain("cannot be \"said\"");
  });
  test("a stated amount with heard evidence passes, even with a vague tail", () => {
    const r = { ...base(), ingredients: [salt("said", "1/2 spoon + a little at the end")] };
    expect(ruleErrors(r, [])).toEqual([]);
  });
  test("said needs heard evidence", () => {
    const r = { ...base(), ingredients: [salt("said", "1 spoon", ["seen"])] };
    expect(ruleErrors(r, [])[0]).toContain("heard evidence");
  });
});

describe("identity mismatches", () => {
  const mm = (settled_by: { how: "look" | "doubt" | "speech" | "context"; t?: number }) => ({
    ...base(),
    mismatches: [{ t: 32, kind: "identity" as const, heard: "उड़द", seen: "moong", resolution: "", settled_by }],
  });
  test("speech alone does not settle what an ingredient is", () => {
    expect(ruleErrors(mm({ how: "speech" }), [])).toHaveLength(1);
  });
  test("a confident look settles it; a weak one does not", () => {
    expect(ruleErrors(mm({ how: "look", t: 40 }), [looked(40, "black urad (confidence 0.9)")])).toEqual([]);
    expect(ruleErrors(mm({ how: "look", t: 40 }), [looked(40, "hard to say (confidence 0.4)")])).toHaveLength(1);
  });
  test("a doubt near the mismatch settles it", () => {
    const r = mm({ how: "doubt" });
    expect(ruleErrors(r, [])).toHaveLength(1);
    r.doubts.push({ t: 40, question_hi: "उड़द या मूंग?", question_en: "Urad or moong?", why: "" });
    expect(ruleErrors(r, [])).toEqual([]);
  });
});

describe("clashes", () => {
  const tl = [seen(94, { added: [{ item: "salt", amount_seen: "one spoon", confidence: 0.8 }] })];
  test("a seen amount behind 'to taste' is flagged whatever the label", () => {
    expect(clashes({ ...base(), ingredients: [salt("said", "to taste")] }, tl)).toHaveLength(1);
  });
  test("not flagged once the seen evidence is on record", () => {
    expect(clashes({ ...base(), ingredients: [salt("estimated", "to taste; approx. 1 spoon seen", ["heard", "seen"])] }, tl)).toEqual([]);
  });
  test("generic words do not match (coriander leaves vs bay leaves)", () => {
    const r = { ...base(), ingredients: [{ hi: "धनिया पत्ती", en: "coriander leaves", quantity: "a little", provenance: "estimated" as const, evidence: [] }] };
    expect(clashes(r, [seen(170, { added: [{ item: "bay leaves", amount_seen: "two", confidence: 0.9 }] })])).toEqual([]);
  });
});

describe("repairs", () => {
  test("evidence time snaps to the real event; photo moves onto a useful frame in the step", () => {
    const tl = [heard(93, "नमक डाल देंगे"), seen(100), seen(130, { useful: false, contents: [] }), seen(140, { added: [{ item: "salt", amount_seen: "1 spoon" }] })];
    const r = { ...base(), ingredients: [salt("estimated", "to taste")], steps: [{ t: 95, photo_t: 130, cues: [] }, { t: 200, photo_t: null, cues: [] }] };
    r.ingredients[0]!.evidence[0]!.t = 80;
    const { report, repairs } = repair(r, tl);
    expect(report.ingredients[0]!.evidence[0]!.t).toBe(93);
    expect(report.steps[0]!.photo_t).toBe(140);
    expect(repairs).toHaveLength(2);
    expect(r.ingredients[0]!.evidence[0]!.t).toBe(80); // input untouched
  });
});
