import { describe, expect, test } from "bun:test";
import { demoClient } from "../lib/api/demo";
import { healthOf } from "../lib/health";
import { samples } from "../lib/seeds";

describe("market health filters (demo archive)", () => {
  test("every filter returns only recipes that earned that tag, per serving", async () => {
    for (const tag of ["high_protein", "light", "low_salt", "high_fibre"]) {
      const got = await demoClient.listings({ health: tag });
      for (const b of got) {
        const h = healthOf(b)!;
        expect(h.perServing).toBe(true);
        expect(h.tags).toContain(tag as never);
      }
    }
    const all = await demoClient.listings({});
    expect(all.length).toBeGreaterThan((await demoClient.listings({ health: "high_protein" })).length);
  });

  test("the archive has something for each filter, so none of them shows an empty market", async () => {
    for (const tag of ["high_protein", "light", "low_salt", "high_fibre"]) {
      expect((await demoClient.listings({ health: tag })).length).toBeGreaterThan(0);
    }
  });

  test("every sample carries a card line, and a locked preview never computes one from an empty recipe", () => {
    // Every sample but the dosa, whose batter (the main ingredient) cannot be counted from raw foods.
    for (const b of samples) expect(healthOf(b) === null).toBe(b.id === "padma-paper-dosa");
    const locked = { ...samples.find((b) => b.price > 0)!, health: undefined, unlocked: false, ledger: { ...samples[0]!.ledger, ingredients: [] } };
    expect(healthOf(locked)).toBeNull();
  });
});
