import { describe, expect, test } from "bun:test";
import { cameraNote, LiveTimeline, worthATurn } from "../src/session/live-timeline";
import type { Observation } from "../src/perception/timeline";

const jpeg = (n: number) => new Uint8Array(200).fill(n);
const obs = (o: Partial<Observation>): Observation => ({ useful: true, ...o });

function setup(look: (prev: Uint8Array | null, cur: Uint8Array) => Promise<Observation | null>) {
  let clock = 1_000_000;
  const stored = new Map<string, Uint8Array>();
  const seen: number[] = [];
  const tl = new LiveTimeline({
    recipeId: "rec_1",
    sessionId: "ses_1",
    media: { put: async (k, b) => void stored.set(k, b) },
    observe: look,
    onSeen: (e) => seen.push(e.t),
    now: () => clock,
  });
  return { tl, stored, seen, tick: (s: number) => (clock += s * 1000) };
}

describe("live timeline", () => {
  test("heard and watched frames get times from the start, frames are stored", async () => {
    const { tl, stored, seen, tick } = setup(async () => obs({ added: [{ item: "ghee", amount_seen: "one spoon", confidence: 0.8 }] }));
    tick(12.3);
    tl.heard("अब घी डालेंगे", "hi");
    tick(2);
    await tl.frame(jpeg(1), "watch");
    await tl.settled();
    expect(tl.sorted().map((e) => [e.kind, e.t])).toEqual([["heard", 12.3], ["seen", 14.3]]);
    expect([...stored.keys()]).toEqual(["recipes/rec_1/sessions/ses_1/frames/14.3-watch.jpg"]);
    expect(seen).toEqual([14.3]);
  });

  test("while one frame is being watched, only the newest waiting frame is described", async () => {
    const calls: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { tl, tick } = setup(async (_p, cur) => {
      calls.push(cur[0]!);
      if (calls.length === 1) await gate;
      return obs({});
    });
    await tl.frame(jpeg(1), "watch");
    tick(1);
    await tl.frame(jpeg(2), "watch");
    tick(1);
    await tl.frame(jpeg(3), "watch");
    release();
    await tl.settled();
    expect(calls).toEqual([1, 3]);
    expect(tl.frames).toHaveLength(3); // every frame is still stored
  });

  test("requested frames are stored but not watched; the next watch compares against them", async () => {
    const prevs: (number | null)[] = [];
    const { tl } = setup(async (p) => {
      prevs.push(p ? p[0]! : null);
      return obs({});
    });
    await tl.frame(jpeg(7), "requested");
    await tl.frame(jpeg(8), "watch");
    await tl.settled();
    expect(prevs).toEqual([7]);
  });

  test("save writes timeline.json only when something changed", async () => {
    const { tl, stored } = setup(async () => null);
    tl.heard("namak", "en");
    await tl.save();
    const first = stored.get("recipes/rec_1/sessions/ses_1/timeline.json");
    expect(JSON.parse(new TextDecoder().decode(first)).events).toHaveLength(1);
    stored.clear();
    await tl.save();
    expect(stored.size).toBe(0);
    await tl.save(true);
    expect(stored.size).toBe(1);
  });

  test("only a confident ingredient going in is worth a brain turn", () => {
    expect(worthATurn(obs({ added: [{ item: "butter", confidence: 0.9 }] }))).toBe(true);
    expect(worthATurn(obs({ added: [{ item: "something", confidence: 0.3 }] }))).toBe(false);
    expect(worthATurn(obs({ state: "dal thick and creamy" }))).toBe(false);
    expect(cameraNote({ kind: "seen", t: 75, frame: "k", obs: obs({ contents: ["dal"] }) })).toStartWith("CAMERA (watching by itself, 1:15):");
  });
});
