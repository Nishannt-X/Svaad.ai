import { afterEach, expect, jest, test } from "bun:test";
import { CaptureVoice } from "../src/session/capture-voice";

afterEach(() => jest.useRealTimers());

test("capture waits for a newer speech endpoint even when an older final arrives", () => {
  jest.useFakeTimers();
  let now = 0;
  let quiet = 0;
  const voice = new CaptureVoice(() => quiet++, () => now);
  const advance = (ms: number) => {
    now += ms;
    jest.advanceTimersByTime(ms);
  };

  voice.start();
  voice.end(350);
  advance(200);
  voice.start();
  voice.final(true);
  advance(3000);
  expect(voice.busy).toBe(true);
  expect(quiet).toBe(0);

  voice.end(500);
  advance(150);
  voice.final(true);
  advance(149);
  expect(voice.busy).toBe(true);
  advance(1);
  expect(voice.busy).toBe(false);
  expect(quiet).toBe(1);
});

test("capture remains gated for a slow final, then recovers after an endpoint with no final", () => {
  jest.useFakeTimers();
  let now = 0;
  const voice = new CaptureVoice(() => {}, () => now);
  const advance = (ms: number) => {
    now += ms;
    jest.advanceTimersByTime(ms);
  };

  voice.start();
  voice.end(350);
  advance(900);
  expect(voice.busy).toBe(true);
  voice.final();
  expect(voice.busy).toBe(false);

  voice.start();
  voice.end(350);
  advance(1799);
  expect(voice.busy).toBe(true);
  advance(1);
  expect(voice.busy).toBe(false);
});

test("an expired earlier endpoint cannot swallow the next turn's final", () => {
  jest.useFakeTimers();
  let now = 0;
  let quiet = 0;
  const voice = new CaptureVoice(() => quiet++, () => now);
  voice.start();
  voice.end(350);
  voice.start();
  now += 3000;
  jest.advanceTimersByTime(3000);
  expect(voice.busy).toBe(true);
  voice.final(true);
  now += 800;
  jest.advanceTimersByTime(800);
  expect(quiet).toBe(1);
});
