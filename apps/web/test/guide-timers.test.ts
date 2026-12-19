import { describe, expect, test } from "bun:test";
import { remaining, type KitchenTimer } from "../lib/guide/timers";

const timer: KitchenTimer = { id: "step-1", label: { en: "Simmer", hi: "पकाएँ" }, total: 60, endAt: 100_000, left: 60, done: false };

describe("resumed kitchen timers", () => {
  test("uses the saved end time after a reload", () => {
    const restored = JSON.parse(JSON.stringify(timer)) as KitchenTimer;
    expect(remaining(restored, 70_000)).toBe(30);
    expect(remaining(restored, 110_000)).toBe(0);
  });
  test("keeps a paused timer paused", () => {
    expect(remaining({ ...timer, endAt: null, left: 18 }, 200_000)).toBe(18);
  });
});
