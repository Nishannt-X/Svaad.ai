import { beforeEach, expect, test } from "bun:test";
import { mock, write } from "../lib/api";
import { openSession } from "../lib/api/session";
import { seeds } from "../lib/recipes";
import { emptyLedger } from "@svaad/contracts";

beforeEach(() => {
  const data = new Map();
  globalThis.localStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
});
test("purchases stay idempotent and accounts distinguish two cooks", async () => {
  const user = await mock.authenticate(
    true,
    "leela@example.invalid",
    "demo-test-password",
    "Leela",
  );
  await expect(
    mock.authenticate(false, user.id, "different-password", ""),
  ).rejects.toThrow();
  await mock.buy(seeds[1], user);
  await mock.buy(seeds[1], user);
  expect((await mock.shelf()).purchases).toHaveLength(1);
});
test("a spoken clarification changes only the missing quantity", () => {
  const ledger = emptyLedger("draft");
  ledger.ingredients.push({
    id: "oil",
    name: { hi: "तेल", en: "Oil" },
    prep: null,
    optional: false,
    quantity: {
      amount: null,
      unit: null,
      text: "",
      note: null,
      provenance: "missing",
    },
  });
  let latest;
  const link = openSession(
    "hi",
    "capture",
    { ...seeds[0], ledger },
    (e) => {
      if (e.type === "ledger.update") latest = e.ledger;
    },
    () => {
      throw Error("Unexpected disconnect");
    },
  );
  link.send({ type: "text.input", text: "आधा चम्मच" });
  expect(latest.ingredients[0].quantity).toMatchObject({
    text: "आधा चम्मच",
    provenance: "said",
    amount: null,
  });
  link.close();
});
test("a guest cookbook follows its creator into their demo account", async () => {
  write("books", [{ ...seeds[0], id: "new-draft", owner: "guest" }]);
  const user = await mock.authenticate(
    true,
    "padma@example.invalid",
    "demo-test-password",
    "Padma",
  );
  expect(
    (await mock.shelf()).recipes.find((r) => r.id === "new-draft").owner,
  ).toBe(user.id);
});
