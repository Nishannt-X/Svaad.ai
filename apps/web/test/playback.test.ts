import { describe, expect, test } from "bun:test";
import { nextStart, PLAYBACK_LEAD } from "../lib/session/media";

describe("nextStart", () => {
  const rate = 24000;

  test("a new utterance waits for the lead", () => {
    expect(nextStart(0, 10, rate)).toBeCloseTo(10 + PLAYBACK_LEAD, 6);
  });

  test("contiguous chunks play back to back", () => {
    const start = nextStart(0, 1, rate);
    const tail = start + 2048 / rate;
    expect(nextStart(tail, 1.05, rate)).toBeCloseTo(tail, 9);
  });

  test("after playback runs dry it re-buffers instead of starting each late chunk at once", () => {
    expect(nextStart(5, 5.2, rate)).toBeCloseTo(5.2 + PLAYBACK_LEAD, 6);
  });

  test("start times land on whole output frames", () => {
    const t = nextStart(0, 1.23456789, rate);
    expect(Math.abs(t * rate - Math.round(t * rate))).toBeLessThan(1e-6);
  });
});
