import { describe, expect, test } from "bun:test";
import { checkQuestionId, kitchenSense } from "@svaad/contracts/kitchen-sense";
import { samples } from "../lib/seeds";

describe("kitchen sense in the browser (sample and demo books)", () => {
  test("no sample book raises a doubt: the checker does not nag good recipes", () => {
    for (const b of samples) expect([b.id, kitchenSense(b.ledger, { final: true })]).toEqual([b.id, []]);
  });

  test("a slip in a sample book is caught, with a stable question id", () => {
    const b = structuredClone(samples.find((s) => s.ledger.ingredients.some((i) => /salt/i.test(i.name.en)))!);
    const salt = b.ledger.ingredients.find((i) => /salt/i.test(i.name.en))!;
    salt.quantity = { ...salt.quantity, amount: 3, unit: "kg", text: "3 kg", provenance: "said" };
    const c = kitchenSense(b.ledger, { final: true });
    expect(c.map((x) => x.id)).toContain(`amount-high:${salt.id}`);
    expect(checkQuestionId(c[0]!)).toBe(`ks_${c[0]!.id}`);
    // The amount is the cook's; the checker only asks.
    expect(salt.quantity.amount).toBe(3);
  });
});
