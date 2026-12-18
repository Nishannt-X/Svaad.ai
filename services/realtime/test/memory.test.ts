/**
 * Cook memory and measuring her katori / chammach / glass: geometry, reading
 * the vision model's answer, fact extraction and merging, both memory
 * backends (AgentCore faked), nutrition with and without her measures, the
 * prompt section, and the owner-only REST endpoints. No real model calls.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateEventCommand, DeleteEventCommand, ListEventsCommand } from "@aws-sdk/client-bedrock-agentcore";
import { emptyLedger, type CookFact } from "@svaad/contracts";
import { byKey, computeNutrition, gramsFor, measuresKey } from "@svaad/contracts/health";
import { applyOps } from "../src/brain/ledger-ops";
import { buildTurnPrompt } from "../src/brain/prompt";
import { Decision } from "../src/brain/schema";
import { restApi } from "../src/api/rest";
import { setApp } from "../src/app/context";
import { nutritionFor } from "../src/health/service";
import { extractCookFacts, quotedFromCook, validateProposal } from "../src/memory/extract";
import { measureFact, measuresOf, memoryPromptSection, mergeFacts, vesselOf } from "../src/memory/facts";
import { askToMeasure, estimateVessel, parseEstimate, volumeMl } from "../src/memory/measure";
import { SessionMemory } from "../src/memory/session";
import { actorIdFor, AgentCoreMemory, setCookMemory, StoreMemory, type AgentCoreLike } from "../src/memory/store";
import { LocalMedia } from "../src/store/media";
import { MemoryStore } from "../src/store/memory";

const ing = (o: Record<string, unknown>) => ({ op: "ingredient", ref: null, hi: null, en: null, amount: null, unit: null, qty_text: null, provenance: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o }) as any;
const ledgerWith = (...items: Record<string, unknown>[]) => applyOps(emptyLedger("r"), items.map(ing)).ledger;
const src = (words = "") => ({ sessionId: "ses_1", t: null, words, frameKey: null });
const fact = (o: Partial<CookFact> & Pick<CookFact, "kind">): CookFact => ({
  id: `mem_${Math.random().toString(36).slice(2, 8)}`,
  text: { en: "", hi: "" },
  value: null,
  source: src("x"),
  at: "2026-12-18T10:00:00.000Z",
  ...o,
});

describe("vessel volume geometry", () => {
  test("a hemisphere bowl 10 cm across holds about 262 ml", () => {
    // Spherical cap with h = r is a hemisphere: 2/3 π r³ = 261.8 ml for r = 50 mm.
    expect(volumeMl("bowl", { rim: 100, bottom: null, depth: 50 })).toBeCloseTo(261.8, 0);
  });
  test("a straight glass is a cylinder, a tapered one a truncated cone", () => {
    expect(volumeMl("cylinder", { rim: 70, bottom: null, depth: 100 })).toBeCloseTo(Math.PI * 35 * 35 * 100 / 1000, 1);
    const tapered = volumeMl("cylinder", { rim: 70, bottom: 50, depth: 100 });
    expect(tapered).toBeCloseTo((Math.PI * 100 * (35 * 35 + 35 * 25 + 25 * 25)) / 3 / 1000, 1);
    expect(tapered).toBeLessThan(volumeMl("cylinder", { rim: 70, bottom: null, depth: 100 }));
  });
  test("a spoon bowl is half an ellipsoid", () => {
    // 2/3 π · 25 · 15 · 8 mm³ = 6.28 ml.
    expect(volumeMl("spoon", { rim: 50, bottom: null, depth: 8, width: 30 })).toBeCloseTo(6.28, 1);
  });
  test("a flat-based katori is counted as a truncated cone", () => {
    expect(volumeMl("bowl", { rim: 110, bottom: 60, depth: 40 })).toBeCloseTo((Math.PI * 40 * (55 * 55 + 55 * 30 + 30 * 30)) / 3 / 1000, 1);
  });
});

describe("reading the vision model's answer", () => {
  const katori = { vessel_found: true, vessel: "steel katori", shape: "bowl", reference: "coin_10", rim: 4, bottom: null, depth: 1.6, width: null, confidence: "high" };

  test("proportions to a ₹10 coin become millimetres and a ±20% range", () => {
    const r = parseEstimate(katori, "katori");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.estimate.rimMm).toBe(108);
    expect(r.estimate.depthMm).toBe(43);
    const v = volumeMl("bowl", { rim: 108, bottom: null, depth: 43.2 });
    expect(r.estimate.ml.lo).toBeCloseTo(v * 0.8, -1);
    expect(r.estimate.ml.hi).toBeCloseTo(v * 1.2, -1);
  });
  test("low confidence widens the range", () => {
    const hi = parseEstimate(katori, "katori");
    const lo = parseEstimate({ ...katori, confidence: "low" }, "katori");
    if (!hi.ok || !lo.ok) throw new Error("expected both to measure");
    expect(lo.estimate.ml.hi - lo.estimate.ml.lo).toBeGreaterThan(hi.estimate.ml.hi - hi.estimate.ml.lo);
  });
  test("a ₹5 coin (23 or 25 mm) gives a wider range than a ₹10 coin", () => {
    const ten = parseEstimate(katori, "katori");
    const five = parseEstimate({ ...katori, reference: "coin_5", rim: 4.5, depth: 1.8 }, "katori");
    if (!ten.ok || !five.ok) throw new Error("expected both to measure");
    expect(five.estimate.ml.hi / five.estimate.ml.lo).toBeGreaterThan(ten.estimate.ml.hi / ten.estimate.ml.lo);
  });
  test("no reference object: rejected, nothing guessed", () => {
    for (const reference of ["none", "other", null, "coin_1"]) {
      const r = parseEstimate({ ...katori, reference }, "katori");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("no_reference");
    }
  });
  test("no vessel, a broken answer, or an impossible size are rejected", () => {
    const a = parseEstimate({ ...katori, vessel_found: false }, "katori");
    expect(!a.ok && a.reason).toBe("no_vessel");
    const b = parseEstimate("not json at all", "katori");
    expect(!b.ok && b.reason).toBe("failed");
    // A "katori" 40 coins across is a bathtub.
    const c = parseEstimate({ ...katori, rim: 40, depth: 20 }, "katori");
    expect(!c.ok && c.reason).toBe("implausible");
  });
  test("a chammach is always measured as a spoon bowl", () => {
    const r = parseEstimate({ vessel_found: true, shape: "bowl", reference: "coin_10", rim: 1.9, depth: 0.3, width: 1.2, confidence: "medium" }, "chammach");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.estimate.shape).toBe("spoon");
      expect(r.estimate.ml.hi).toBeLessThan(30);
    }
  });
  test("estimateVessel never throws when the model call fails", async () => {
    const r = await estimateVessel(new Uint8Array(200), "glass", async () => {
      throw new Error("ThrottlingException");
    });
    expect(r.ok).toBe(false);
  });
  test("the live ask names the vessel and the ₹10 coin, in her language", () => {
    expect(askToMeasure("katori", "hi")).toContain("अपनी कटोरी कैमरे पर दिखाइए, पास में एक ₹10 का सिक्का रख दीजिए।");
    expect(askToMeasure("glass", "en")).toContain("₹10 coin");
  });
});

describe("extracting durable facts from a session", () => {
  const history = [
    { who: "svaad" as const, text: "नमस्ते, आज क्या बनाना है?" },
    { who: "cook" as const, text: "आज दाल बनाएँगे, घर में हम चार लोग हैं" },
    { who: "cook" as const, text: "main hamesha sarson ka tel use karti hoon" },
    { who: "cook" as const, text: "meri katori 150 ml ki hai" },
    { who: "svaad" as const, text: "आप जैन खाना बनाती हैं?" },
  ];
  const cookLines = history.filter((h) => h.who === "cook").map((h) => h.text);

  test("keeps facts that quote her words; measures only with her number", () => {
    const facts = validateProposal(
      {
        facts: [
          { kind: "household", en: "Cooks for 4 people", hi: "4 लोगों के लिए बनाती हैं", words: "घर में हम चार लोग हैं" },
          { kind: "habit", en: "Always uses mustard oil", hi: "हमेशा सरसों का तेल", words: "main hamesha sarson ka tel use karti hoon" },
          { kind: "measure", en: "Her katori is 150 ml", words: "meri katori 150 ml ki hai", unit: "katori", ml: 150 },
        ],
      },
      cookLines,
      { sessionId: "ses_1" },
    );
    expect(facts.map((f) => f.kind)).toEqual(["household", "habit", "measure"]);
    expect(facts[2]!.value).toEqual({ unit: "katori", ml: { lo: 150, hi: 150 }, how: "said" });
    expect(facts.every((f) => f.source.sessionId === "ses_1" && f.source.words)).toBe(true);
  });
  test("drops guesses: words Svaad said, words never said, a number not in her words, bad shapes", () => {
    const facts = validateProposal(
      {
        facts: [
          { kind: "diet", en: "Cooks Jain food", words: "आप जैन खाना बनाती हैं" },
          { kind: "preference", en: "Likes it spicy", words: "humein teekha pasand hai" },
          { kind: "measure", en: "Katori 200 ml", words: "meri katori 150 ml ki hai", unit: "katori", ml: 200 },
          { kind: "measure", en: "Katori", words: "meri katori 150 ml ki hai" },
          { kind: "nonsense", en: "x", words: "meri katori" },
          "not an object",
        ],
      },
      cookLines,
      { sessionId: "ses_1" },
    );
    expect(facts).toEqual([]);
    expect(validateProposal({ nope: 1 }, cookLines, { sessionId: "s" })).toEqual([]);
  });
  test("quotes survive small transcription differences only", () => {
    expect(quotedFromCook("Main hamesha sarson ka tel use karti hoon!", cookLines.join(" "))).toBe(true);
    expect(quotedFromCook("main kabhi tel nahi daalti", cookLines.join(" "))).toBe(false);
  });
  test("one model call; no cook lines means no call", async () => {
    let calls = 0;
    const call = async () => {
      calls++;
      return { facts: [{ kind: "household", en: "Cooks for 4", words: "हम चार लोग हैं" }] };
    };
    expect((await extractCookFacts(history, { sessionId: "s" }, call)).length).toBe(1);
    expect(await extractCookFacts([{ who: "svaad", text: "hi" }], { sessionId: "s" }, call)).toEqual([]);
    expect(calls).toBe(1);
  });
});

describe("merging facts", () => {
  test("newer wins on the same topic and keeps the old id", () => {
    const old = fact({ kind: "household", text: { en: "Cooks for 4 people", hi: "" }, at: "2026-12-01T00:00:00Z" });
    const now = fact({ kind: "household", text: { en: "Cooks for 5 people", hi: "" }, at: "2026-12-18T00:00:00Z" });
    const { facts, changed } = mergeFacts([old], [now]);
    expect(facts).toHaveLength(1);
    expect(facts[0]!.text.en).toBe("Cooks for 5 people");
    expect(facts[0]!.id).toBe(old.id);
    expect(changed).toHaveLength(1);
  });
  test("an older proposal does not overwrite, and different facts are both kept", () => {
    const now = fact({ kind: "habit", text: { en: "Always uses mustard oil", hi: "" }, at: "2026-12-18T00:00:00Z" });
    const old = fact({ kind: "habit", text: { en: "always uses mustard oil", hi: "" }, at: "2026-11-01T00:00:00Z" });
    expect(mergeFacts([now], [old]).changed).toHaveLength(0);
    const other = fact({ kind: "habit", text: { en: "Uses a pressure cooker", hi: "" } });
    expect(mergeFacts([now], [other]).facts).toHaveLength(2);
  });
  test("one measure per vessel; a camera measure is not replaced by a spoken one", () => {
    const cam = measureFact("katori", { lo: 140, hi: 170 }, "camera", src(), "2026-12-01T00:00:00Z");
    const said = measureFact("katori", { lo: 200, hi: 200 }, "said", src("meri katori 200 ml"), "2026-12-18T00:00:00Z");
    expect(mergeFacts([cam], [said]).facts[0]!.value!.how).toBe("camera");
    const cam2 = measureFact("katori", { lo: 150, hi: 180 }, "camera", src(), "2026-12-18T00:00:00Z");
    expect(mergeFacts([cam], [cam2]).facts[0]!.value!.ml).toEqual({ lo: 150, hi: 180 });
  });
  test("measures for nutrition and units from the ledger", () => {
    const m = measuresOf([measureFact("katori", { lo: 140, hi: 170 }, "camera", src()), fact({ kind: "diet", text: { en: "Jain", hi: "" } })]);
    expect(m).toEqual({ katori: { ml: { lo: 140, hi: 170 }, how: "camera" } });
    expect(vesselOf("katori")).toBe("katori");
    expect(vesselOf("spoon")).toBe("chammach");
    expect(vesselOf("tsp")).toBeNull();
  });
});

describe("memory backends", () => {
  test("store-backed: remember, merge, list, forget", async () => {
    const m = new StoreMemory(new MemoryStore());
    await m.remember("dadi1", [fact({ kind: "household", text: { en: "Cooks for 4 people", hi: "" } })]);
    const all = await m.remember("dadi1", [fact({ kind: "household", text: { en: "Cooks for 5 people", hi: "" }, at: "2026-12-19T00:00:00Z" })]);
    expect(all).toHaveLength(1);
    expect((await m.list("dadi1"))[0]!.text.en).toBe("Cooks for 5 people");
    expect(await m.list("someone-else")).toEqual([]);
    expect(await m.forget("someone-else", all[0]!.id)).toBe(false);
    expect(await m.forget("dadi1", all[0]!.id)).toBe(true);
    expect(await m.list("dadi1")).toEqual([]);
  });

  /** A fake AgentCore Memory: events per actor/session, as the service keeps them. */
  class FakeAgentCore implements AgentCoreLike {
    events: { actorId: string; sessionId: string; eventId: string; eventTimestamp: Date; payload: unknown[] }[] = [];
    calls: string[] = [];
    private n = 0;
    async send(cmd: CreateEventCommand | ListEventsCommand | DeleteEventCommand): Promise<unknown> {
      const i = cmd.input as Record<string, any>;
      expect(i.memoryId).toBe("svaad_memory-abcdefghij");
      if (cmd instanceof CreateEventCommand) {
        this.calls.push("create");
        const eventId = `${Date.now() + this.n++}#abc${this.n}`;
        this.events.push({ actorId: i.actorId, sessionId: i.sessionId, eventId, eventTimestamp: new Date(Date.now() + this.n), payload: i.payload });
        return { event: { eventId } };
      }
      if (cmd instanceof ListEventsCommand) {
        this.calls.push("list");
        return { events: this.events.filter((e) => e.actorId === i.actorId && e.sessionId === i.sessionId) };
      }
      this.calls.push("delete");
      this.events = this.events.filter((e) => e.eventId !== i.eventId);
      return { eventId: i.eventId };
    }
  }

  test("AgentCore: one event per fact version, newest wins, forget deletes its events", async () => {
    const fake = new FakeAgentCore();
    const m = new AgentCoreMemory("svaad_memory-abcdefghij", fake);
    const first = await m.remember("usr_ab12", [fact({ kind: "household", text: { en: "Cooks for 4 people", hi: "" } })]);
    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]!.actorId).toBe("usr_ab12");
    expect(fake.events[0]!.sessionId).toBe("cook-facts");
    await m.remember("usr_ab12", [fact({ kind: "household", text: { en: "Cooks for 6 people", hi: "" }, at: "2026-12-20T00:00:00Z" })]);
    // The old version was deleted after the new one was written.
    expect(fake.events).toHaveLength(1);
    const listed = await m.list("usr_ab12");
    expect(listed).toHaveLength(1);
    expect(listed[0]!.text.en).toBe("Cooks for 6 people");
    expect(listed[0]!.id).toBe(first[0]!.id);
    expect(await m.list("another")).toEqual([]);
    expect(await m.forget("another", listed[0]!.id)).toBe(false);
    expect(await m.forget("usr_ab12", listed[0]!.id)).toBe(true);
    expect(fake.events).toHaveLength(0);
  });

  test("AgentCore: a fact older than 300 days is written again before its event expires", async () => {
    const fake = new FakeAgentCore();
    const m = new AgentCoreMemory("svaad_memory-abcdefghij", fake);
    await m.remember("usr_ab12", [fact({ kind: "diet", text: { en: "Jain: no onion or garlic", hi: "" } })]);
    fake.events[0]!.eventTimestamp = new Date(Date.now() - 320 * 24 * 3600 * 1000);
    const old = fake.events[0]!.eventId;
    expect(await m.list("usr_ab12")).toHaveLength(1);
    await Bun.sleep(10);
    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]!.eventId).not.toBe(old);
    expect((await m.list("usr_ab12"))[0]!.text.en).toBe("Jain: no onion or garlic");
  });

  test("AgentCore actor ids are made valid", () => {
    expect(actorIdFor("dadi1")).toBe("dadi1");
    expect(actorIdFor("ab12-cd34-uuid")).toBe("ab12-cd34-uuid");
    expect(actorIdFor("cook@example.com")).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9_/-]*[a-zA-Z0-9_-]$/);
    expect(actorIdFor("_x")).toMatch(/^[a-zA-Z0-9]/);
  });
});

describe("nutrition with her own measures", () => {
  const dal = ledgerWith({ en: "Toor dal", hi: "तूर दाल", amount: 1, unit: "katori", qty_text: "एक कटोरी", provenance: "said" });
  const foods = new Map([[dal.ingredients[0]!.id, "toor_dal"]]);
  const d = byKey.get("toor_dal")!.gPerMl!;

  test("without measures nothing changes (generic katori 120–200 ml)", () => {
    const g = gramsFor(dal.ingredients[0]!, byKey.get("toor_dal")!);
    expect(g.range!.lo).toBeCloseTo(120 * d, 1);
    expect(computeNutrition(dal, foods)).toEqual(computeNutrition(dal, foods, {}));
  });
  test("her calibrated katori replaces the generic range, and the why says so", () => {
    const n = computeNutrition(dal, foods, { katori: { ml: { lo: 140, hi: 160 }, how: "camera" } });
    const item = n.items[0]!;
    expect(item.grams!.lo).toBeCloseTo(140 * d, 0);
    expect(item.grams!.hi).toBeCloseTo(160 * d, 0);
    expect(item.why).toContain("her katori ≈ 140–160 ml, measured on camera");
  });
  test("her chammach is used for an unspecified spoon; tsp stays standard", () => {
    const l = ledgerWith({ en: "Ghee", amount: 2, unit: "spoon", provenance: "said" }, { en: "Salt", amount: 1, unit: "tsp", provenance: "said" });
    const g = gramsFor(l.ingredients[0]!, byKey.get("ghee")!, { chammach: { ml: { lo: 8, hi: 10 }, how: "said" } });
    expect(g.range!.lo).toBeCloseTo(16 * byKey.get("ghee")!.gPerMl!, 1);
    expect(g.why).toContain("as she said");
    const t = gramsFor(l.ingredients[1]!, byKey.get("salt")!, { chammach: { ml: { lo: 8, hi: 10 }, how: "said" } });
    expect(t.why).not.toContain("her");
  });
  test("the cached result is worked out again after a new measurement", async () => {
    const kept = new Map<string, Uint8Array>();
    const files = { get: async (k: string) => kept.get(k) ?? null, put: async (k: string, b: Uint8Array) => void kept.set(k, b) };
    const pick = async () => ({});
    const a = await nutritionFor(files, "r", dal, pick);
    const b = await nutritionFor(files, "r", dal, pick, { katori: { ml: { lo: 140, hi: 160 }, how: "camera" } });
    expect(b.items[0]!.grams).not.toEqual(a.items[0]!.grams);
    const c = await nutritionFor(files, "r", dal, pick, { katori: { ml: { lo: 140, hi: 160 }, how: "camera" } });
    expect(c.computedAt).toBe(b.computedAt);
    expect(measuresKey({ katori: { ml: { lo: 140, hi: 160 }, how: "camera" } })).toBe("katori:140-160");
    expect(measuresKey(undefined)).toBe("");
  });
});

describe("the capture prompt", () => {
  test("WHAT YOU KNOW ABOUT THIS COOK appears with its rules, and only when facts exist", () => {
    const facts = [fact({ id: "mem_1", kind: "household", text: { en: "Cooks for 4 people", hi: "" }, source: src("हम चार लोग हैं") })];
    const section = memoryPromptSection(facts);
    expect(section).toContain("WHAT YOU KNOW ABOUT THIS COOK");
    expect(section).toContain("mem_1 [household]: Cooks for 4 people");
    expect(section).toContain("NEVER fill an amount");
    expect(section).toContain("memory_used");
    expect(memoryPromptSection([])).toBe("");
    const prompt = buildTurnPrompt({ ledger: emptyLedger("r"), history: [], asked: [], utterance: "namaste", cookMemory: section });
    expect(prompt).toContain("WHAT YOU KNOW ABOUT THIS COOK");
    expect(buildTurnPrompt({ ledger: emptyLedger("r"), history: [], asked: [], utterance: "namaste" })).not.toContain("WHAT YOU KNOW");
  });
  test("the decision carries the facts it used; junk is ignored", () => {
    expect(Decision.parse({ action: "speak", say: "जी", memory_used: ["mem_1"] }).memory_used).toEqual(["mem_1"]);
    expect(Decision.parse({ action: "speak", say: "जी", memory_used: "mem_1" }).memory_used).toEqual([]);
    expect(Decision.parse({ action: "silent" }).memory_used).toEqual([]);
  });
});

describe("cook memory in a session", () => {
  beforeEach(() => {
    setApp({ store: new MemoryStore(), media: new LocalMedia(mkdtempSync(join(tmpdir(), "svaad-mem-")), "http://localhost") });
    setCookMemory(null);
  });

  test("asks to measure once, only for a vessel she used and Svaad does not know", async () => {
    const s = new SessionMemory("dadi1", "ses_1");
    await s.load();
    const l = ledgerWith({ en: "Rice", amount: 1, unit: "katori", qty_text: "एक कटोरी", provenance: "said" });
    expect(s.wantMeasure(ledgerWith({ en: "Rice", amount: 1, unit: "tsp", provenance: "said" }), true)).toBeNull();
    expect(s.wantMeasure(l, false)).toBeNull();
    expect(s.wantMeasure(l, true)).toBe("katori");
    s.measureAsked = true;
    expect(s.wantMeasure(l, true)).toBeNull();
  });

  test("a measured frame becomes a camera fact; later sessions know it and do not ask", async () => {
    const vision = async () => ({ vessel_found: true, shape: "bowl", reference: "coin_10", rim: 4, depth: 1.6, confidence: "high" });
    const s = new SessionMemory("dadi1", "ses_1", { vision });
    await s.load();
    const r = await s.measure(new Uint8Array(500), "katori", { t: 42 });
    expect(r.ok).toBe(true);
    expect(r.fact?.value?.how).toBe("camera");
    expect(r.fact?.source.frameKey).toMatch(/^cooks\/dadi1\/measures\/frm_.*\.jpg$/);
    const next = new SessionMemory("dadi1", "ses_2");
    const prompt = await next.load();
    expect(prompt).toContain("katori holds about");
    expect(next.wantMeasure(ledgerWith({ en: "Rice", amount: 1, unit: "katori", provenance: "said" }), true)).toBeNull();
    expect(next.noteUsed([next.facts[0]!.id])[0]!.en).toMatch(/^Remembered: her katori holds about/);
    expect(next.noteUsed([next.facts[0]!.id])).toEqual([]);
  });

  test("end of session: extraction failures are ignored", async () => {
    const s = new SessionMemory("dadi1", "ses_1", {
      extract: async () => {
        throw new Error("timeout");
      },
    });
    expect(await s.finish([{ who: "cook", text: "hum chaar log hain" }])).toEqual([]);
  });
});

describe("REST: what Svaad remembers (owner only)", () => {
  const h = (u: string) => ({ Authorization: `Bearer dev:${u}`, "Content-Type": "application/json" });
  beforeEach(() => {
    setApp({ store: new MemoryStore(), media: new LocalMedia(mkdtempSync(join(tmpdir(), "svaad-mem-")), "http://localhost") });
    setCookMemory(null);
  });

  test("list and delete only your own facts", async () => {
    const api = restApi();
    const m = new StoreMemory((await import("../src/app/context")).getApp().store);
    const [f] = await m.remember("dev-dadi1", [measureFact("katori", { lo: 140, hi: 170 }, "camera", { sessionId: null, t: null, words: "", frameKey: "cooks/dev-dadi1/measures/x.jpg" })]);
    expect((await api.request("/me/memory")).status).toBe(401);
    const mine = await (await api.request("/me/memory", { headers: h("dadi1") })).json();
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0].source.frameUrl).toContain("cooks/dev-dadi1/measures/x.jpg");
    expect((await (await api.request("/me/memory", { headers: h("nani2") })).json()).items).toEqual([]);
    // Another cook cannot delete it.
    expect((await api.request(`/me/memory/${f!.id}`, { method: "DELETE", headers: h("nani2") })).status).toBe(404);
    expect((await api.request(`/me/memory/${f!.id}`, { method: "DELETE", headers: h("dadi1") })).status).toBe(204);
    expect((await (await api.request("/me/memory", { headers: h("dadi1") })).json()).items).toEqual([]);
  });

  test("calibrate needs sign-in and a valid body", async () => {
    const api = restApi();
    expect((await api.request("/me/measures/calibrate", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } })).status).toBe(401);
    expect((await api.request("/me/measures/calibrate", { method: "POST", body: JSON.stringify({ unit: "bucket", image: "x" }), headers: h("dadi1") })).status).toBe(400);
  });
});
