import { describe, expect, test } from "bun:test";
import { ServerMessage, type RecipeLedger } from "@svaad/contracts";
import { startReplay } from "../lib/session/replay";

type Msg = ReturnType<typeof ServerMessage.parse>;

function run(onMessage: (m: Msg, link: ReturnType<typeof startReplay>) => void, base?: RecipeLedger) {
  return new Promise<Msg[]>((done) => {
    const seen: Msg[] = [];
    const link = startReplay({ lang: "hinglish", speed: 0.004, base }, (m) => {
      // Every message must match contract v1 exactly.
      const parsed = ServerMessage.parse(JSON.parse(JSON.stringify(m)));
      seen.push(parsed);
      onMessage(parsed, link);
      if (parsed.type === "session.ended") {
        link.close();
        done(seen);
      }
      if (parsed.type === "agent.say" && parsed.intent === "wrap_up") link.send({ type: "session.end" });
    });
  });
}

describe("demo capture replay", () => {
  test("emits valid messages and handles a declined camera", async () => {
    const seen = await run((m, link) => {
      if (m.type === "agent.request_camera") link.send({ type: "camera.unavailable", requestId: m.requestId });
    });
    const types = new Set(seen.map((m) => m.type));
    for (const t of ["session.ready", "stt.partial", "stt.final", "agent.state", "agent.say", "ledger.update", "agent.request_camera", "timer.set", "turn.metrics", "session.ended"])
      expect(types.has(t as Msg["type"])).toBe(true);
    const end = seen.at(-1);
    if (end?.type !== "session.ended") throw Error("no end");
    expect(end.ledger.cook.mode).toBe("anonymous");
    expect(end.ledger.dish.name.en).toBe("Masala Maggi");
    // The name decline never becomes a greeting name.
    expect(end.ledger.cook.name).toBeNull();
    expect(seen.filter((m) => m.type === "photo.saved").length).toBe(0);
  }, 30000);

  test("never invents a quantity: 'itna' stays missing until she answers", async () => {
    let missingSeen = false;
    const seen = await run((m, link) => {
      if (m.type === "agent.request_camera") link.send({ type: "camera.frame", requestId: m.requestId, jpeg: "AAAA", reason: "requested", stepId: m.stepId ?? undefined });
      if (m.type === "agent.capture_photo") link.send({ type: "camera.frame", requestId: m.requestId, jpeg: "AAAA", reason: "photo" });
      if (m.type === "ledger.update") {
        const water = m.ledger.ingredients.find((i) => i.id === "water");
        if (water?.quantity.provenance === "missing") {
          missingSeen = true;
          expect(water.quantity.amount).toBeNull();
        }
        // Estimated quantities keep her words and carry no number.
        for (const i of m.ledger.ingredients)
          if (i.quantity.provenance === "estimated") {
            expect(i.quantity.amount).toBeNull();
            expect(i.quantity.text.length).toBeGreaterThan(0);
          }
      }
    });
    expect(missingSeen).toBe(true);
    const end = seen.at(-1);
    if (end?.type !== "session.ended") throw Error("no end");
    const water = end.ledger.ingredients.find((i) => i.id === "water")!;
    expect(water.quantity.provenance).toBe("said");
    expect(water.quantity.amount).toBe(1.5);
    expect(end.ledger.steps.find((s) => s.id === "s2")!.photos.length).toBe(1);
    expect(seen.some((m) => m.type === "photo.saved")).toBe(true);
    expect(end.ledger.status).toBe("complete");
  }, 30000);

  test("resuming a draft fills a missing quantity only from what she says", async () => {
    const first = await run((m, link) => {
      if (m.type === "agent.request_camera") link.send({ type: "camera.unavailable", requestId: m.requestId });
    });
    const end = first.at(-1);
    if (end?.type !== "session.ended") throw Error("no end");
    const base = structuredClone(end.ledger);
    const salt = base.ingredients.find((i) => i.id === "oil")!;
    salt.quantity = { ...salt.quantity, provenance: "missing", text: "", amount: null };
    const seen = await new Promise<Msg[]>((done) => {
      const out: Msg[] = [];
      const link = startReplay({ lang: "hi", speed: 0.004, base }, (m) => {
        out.push(ServerMessage.parse(JSON.parse(JSON.stringify(m))));
        if (m.type === "agent.say" && m.intent === "ask") setTimeout(() => link.send({ type: "text.input", text: "दो चम्मच" }), 5);
        if (m.type === "agent.say" && m.intent === "acknowledge") link.send({ type: "session.end" });
        if (m.type === "session.ended") {
          link.close();
          done(out);
        }
      });
    });
    const done = seen.at(-1);
    if (done?.type !== "session.ended") throw Error("no end");
    const oil = done.ledger.ingredients.find((i) => i.id === "oil")!;
    expect(oil.quantity.provenance).toBe("said");
    expect(oil.quantity.text).toBe("दो चम्मच");
    expect(oil.quantity.amount).toBeNull();
  }, 30000);
});

describe("demo session story", () => {
  test("a demo recording keeps its moments for 'How Svaad understood it'", async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    try {
      const seen = await run((m, link) => {
        if (m.type === "agent.request_camera" || m.type === "agent.capture_photo") link.send({ type: "camera.unavailable", requestId: m.requestId });
      });
      const end = seen.find((m) => m.type === "session.ended");
      if (end?.type !== "session.ended") throw Error("no end");
      const { load } = await import("../lib/api/store");
      const { demoStoryKey } = await import("../lib/session/replay");
      const story = load<{ sessions: { moments: { kind: string }[]; counts: { heard: number; said: number } }[] } | null>(demoStoryKey(end.recipeId), null);
      expect(story?.sessions).toHaveLength(1);
      const kinds = new Set(story!.sessions[0]!.moments.map((m) => m.kind));
      expect(kinds.has("cook") && kinds.has("svaad") && kinds.has("note")).toBe(true);
      expect(story!.sessions[0]!.counts.heard).toBe(seen.filter((m) => m.type === "stt.final").length);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }, 30000);
});
