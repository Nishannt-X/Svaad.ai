import { beforeEach, describe, expect, test } from "bun:test";
import { RecipeLedger, emptyLedger } from "@svaad/contracts";

// The demo adapter keeps its state in localStorage; give Bun one.
const mem = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});

const { demoClient: c } = await import("../lib/api/demo");
const { samples } = await import("../lib/seeds");
import type { Book } from "../lib/model";

function draft(id: string, ownerId: string): Book {
  const ledger = emptyLedger(id);
  ledger.dish.name = { en: "Masala Maggi", hi: "मसाला मैगी" };
  return {
    id,
    ledger,
    ownerId,
    cookId: ownerId,
    cookName: { en: "Cook", hi: "Cook" },
    region: { en: "", hi: "" },
    category: { en: "", hi: "" },
    visibility: "private",
    price: 0,
    art: "plate:snack",
    cookedCount: 0,
    salesCount: 0,
    collections: [],
    access: "owner",
    unlocked: true,
  };
}

beforeEach(() => mem.clear());

describe("sample archive", () => {
  test("every sample ledger matches contract v1", () => {
    for (const s of samples) expect(() => RecipeLedger.parse(s.ledger)).not.toThrow();
  });
  test("no sample invents a quantity: amounts only with said or seen, missing has none", () => {
    for (const s of samples)
      for (const i of s.ledger.ingredients) {
        if (i.quantity.provenance === "missing") expect(i.quantity.amount).toBeNull();
        expect(i.quantity.text.length).toBeGreaterThan(0);
      }
  });
  test("variations point at a real parent", () => {
    const ids = new Set(samples.map((s) => s.id));
    for (const s of samples) if (s.parentId) expect(ids.has(s.parentId)).toBe(true);
  });
});

describe("demo accounts and sales", () => {
  test("wrong password is rejected and duplicate sign-up fails", async () => {
    await c.signUp({ email: "a@x.in", password: "secret123", name: "Asha", lang: "hi", role: "cook" });
    await expect(c.signIn("a@x.in", "nope")).rejects.toThrow();
    await expect(
      c.signUp({ email: "A@x.in", password: "secret123", name: "Asha", lang: "hi", role: "cook" }),
    ).rejects.toThrow();
  });

  test("a guest draft moves to the account that signs in", async () => {
    await c.saveDraft(draft("local-1", "guest"));
    const u = await c.signUp({ email: "g@x.in", password: "secret123", name: "Gita", lang: "en", role: "cook" });
    const mine = await c.myBooks();
    expect(mine.map((b) => b.id)).toContain("local-1");
    expect(mine[0].ownerId).toBe(u.id);
  });

  test("publish, buy from a second account, earnings pay 80%", async () => {
    const cook = await c.signUp({ email: "cook@x.in", password: "secret123", name: "Kamla", lang: "hi", role: "cook" });
    await c.saveDraft(draft("local-2", cook.id));
    await c.publish("local-2", { visibility: "public", price: 50 });
    expect((await c.listings()).some((b) => b.id === "local-2")).toBe(true);

    c.signOut();
    await c.signUp({ email: "buyer@x.in", password: "secret123", name: "Ravi", lang: "en", role: "learner" });
    const locked = await c.book("local-2");
    expect(locked?.unlocked).toBe(false);
    const p1 = await c.buy("local-2");
    const p2 = await c.buy("local-2");
    expect(p2.id).toBe(p1.id); // idempotent
    expect((await c.book("local-2"))?.unlocked).toBe(true);

    c.signOut();
    await c.signIn("cook@x.in", "secret123");
    const e = await c.earnings();
    expect(e.totalInr).toBe(50);
    expect(e.payoutInr).toBe(40);
    expect(e.salesCount).toBe(1);
    expect(e.daily).toHaveLength(30);
  });

  test("a sample cook has sales history", async () => {
    await c.signInAsCook("padma");
    const e = await c.earnings();
    expect(e.salesCount).toBeGreaterThan(0);
    expect(e.payoutInr).toBe(Math.round(e.totalInr * 0.8));
  });
});

describe("cook memory in demo mode", () => {
  test("there is no service, so nothing is remembered and measuring explains why", async () => {
    expect(await c.memory()).toEqual([]);
    await c.forgetMemory("mem_x");
    const r = await c.calibrate("katori", "abc");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.en).toContain("Svaad service");
  });
});
