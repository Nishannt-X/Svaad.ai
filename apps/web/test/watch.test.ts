import { describe, expect, test } from "bun:test";
import { DEFAULT_WATCH, frameDiff, shouldSend } from "../lib/session/watch";

describe("camera watching by itself", () => {
  test("frame difference is 0 for the same picture and 1 for the opposite", () => {
    const a = new Uint8Array(768).fill(100);
    expect(frameDiff(a, a)).toBe(0);
    expect(frameDiff(new Uint8Array(4).fill(0), new Uint8Array(4).fill(255))).toBe(1);
    expect(frameDiff(a, new Uint8Array(10))).toBe(1);
  });
  test("sends on a real change, waits out the minimum gap, and keeps a heartbeat", () => {
    expect(shouldSend(0.2, 5000)).toBe(true);
    expect(shouldSend(0.2, 1000)).toBe(false);
    expect(shouldSend(0.01, 10000)).toBe(false);
    expect(shouldSend(0.01, DEFAULT_WATCH.heartbeatMs)).toBe(true);
    expect(shouldSend(1, Infinity)).toBe(true);
  });
});
