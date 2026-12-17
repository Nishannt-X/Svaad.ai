import { expect, test } from "bun:test";
import { ClientMessage, ServerMessage, emptyLedger, RecipeLedger } from "../src";

test("empty ledger parses and has defaults", () => {
  const l = emptyLedger("rec_1", "2026-12-17T00:00:00.000Z");
  expect(l.cook.mode).toBe("unknown");
  expect(l.ingredients).toEqual([]);
  expect(RecipeLedger.parse(l)).toEqual(l);
});

test("client messages parse with defaults", () => {
  const m = ClientMessage.parse({ type: "session.start" });
  expect(m).toMatchObject({ type: "session.start", lang: "auto", mode: "capture", tts: true });
  expect(() => ClientMessage.parse({ type: "nope" })).toThrow();
});

test("server ledger.update round-trips", () => {
  const msg = { type: "ledger.update", ledger: emptyLedger("r"), changes: ["Dish: Maggi"] };
  expect(ServerMessage.parse(msg)).toEqual(msg as any);
});
