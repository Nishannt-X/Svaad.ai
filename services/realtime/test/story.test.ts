import { describe, expect, test } from "bun:test";
import { LiveTimeline } from "../src/session/live-timeline";
import { momentsOf, seenText, understanding } from "../src/review/story";

function files() {
  const m = new Map<string, Uint8Array>();
  return {
    m,
    get: async (k: string) => m.get(k) ?? null,
    put: async (k: string, b: Uint8Array) => void m.set(k, b),
    getUrl: async (k: string) => `https://signed/${k}`,
  };
}

describe("how Svaad understood it", () => {
  test("the saved timeline keeps Svaad's side next to the cook's words", async () => {
    let clock = 0;
    const f = files();
    const tl = new LiveTimeline({ recipeId: "rec_1", sessionId: "ses_1", media: f, observe: async () => null, now: () => clock });
    clock = 4000;
    tl.heard("दो चम्मच घी", "hi");
    tl.mark({ kind: "note", note: "filled", text: "Amount filled: Ghee", hi: "मात्रा भरी: घी" });
    tl.mark({ kind: "svaad", text: "जी, दो चम्मच घी।" });
    clock = 9000;
    tl.mark({ kind: "photo", text: "Picture kept: golden onions (step 2)", key: "recipes/rec_1/photos/ph_1.jpg" });
    await tl.save(true);
    const saved = JSON.parse(new TextDecoder().decode(f.m.get("recipes/rec_1/sessions/ses_1/timeline.json")!));
    expect(saved.trail).toHaveLength(3);
    expect(saved.durationSec).toBe(9);

    const u = await understanding(f, { recipeId: "rec_1", sessions: [{ sessionId: "ses_1", startedAt: "2026-12-18T10:00:00.000Z" }] });
    const s = u.sessions[0]!;
    expect(s.moments.map((m) => m.kind)).toEqual(["cook", "note", "svaad", "photo"]);
    expect(s.moments[3]!.imageUrl).toBe("https://signed/recipes/rec_1/photos/ph_1.jpg");
    expect(s.counts).toEqual({ heard: 1, said: 1, seen: 0, photos: 1, notes: 1 });
    expect(s.review).toBeNull();
    expect(JSON.stringify(u)).not.toContain("imageKey");
  });

  test("an older session with no trail still tells the cook's side and the camera", () => {
    const { moments } = momentsOf({
      events: [
        { kind: "seen", t: 20, frame: "f/20.jpg", obs: { useful: true, vessel: "kadhai", added: [{ item: "onion", amount_seen: "2 handfuls" }] } },
        { kind: "heard", t: 10, text: "pyaaz daal do", lang: "hi" },
        { kind: "seen", t: 30, frame: "f/30.jpg", obs: { useful: false } },
      ],
      frames: [],
    });
    expect(moments.map((m) => [m.kind, m.t])).toEqual([["cook", 10], ["seen", 20]]);
    expect(moments[1]!.text).toBe("kadhai: added onion (2 handfuls)");
  });

  test("camera readings in plain words", () => {
    expect(seenText({ useful: false })).toBeNull();
    expect(seenText({ useful: true, state: "golden brown", heat: "medium" })).toBe("looks golden brown; medium heat");
  });

  test("the reviewed session carries its rounds and fixes", async () => {
    const f = files();
    const enc = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
    await f.put("recipes/r/sessions/s1/timeline.json", enc({ events: [{ kind: "heard", t: 1, text: "namak", lang: "hi" }], frames: [] }));
    await f.put("recipes/r/sessions/s1/review/work.json", enc({ report: null, issues: [{ kind: "evidence", where: "Salt", problem: "no time", fix: "cite 0:01" }], extra: [], rounds: [{ round: 1, issues: 1, repairs: 1, looks: 2, passed: true, ms: 9000 }] }));
    const u = await understanding(f, {
      recipeId: "r",
      review: { status: "done", sessionId: "s1", startedAt: "2026-12-18T10:00:00.000Z", finishedAt: null, fixes: ["Added hing, heard at 4:12"], rounds: 1, passed: true },
    });
    expect(u.sessions[0]!.review).toMatchObject({ status: "done", fixes: ["Added hing, heard at 4:12"], passed: true });
    expect(u.sessions[0]!.review!.rounds[0]!.looks).toBe(2);
  });
});
