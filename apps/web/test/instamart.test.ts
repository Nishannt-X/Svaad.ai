import { expect, test } from "bun:test";
import { cartItemsOf, type InstamartLine } from "@svaad/contracts/instamart";
import { chosenOf, initialPicks, maxQty, payChoices } from "../components/fridge/instamart";

const pack = (id: string, maxQuantity: number | null = 5) => ({
  spinId: id, skuId: "sku-" + id, name: id, brand: "B", pack: "1 pc", price: 10, mrp: 12, imageUrl: null, maxQuantity,
});
const lines: InstamartLine[] = [
  { ingredient: { en: "Paneer", hi: "पनीर" }, options: [pack("p0"), pack("p1", 2)] },
  { ingredient: { en: "Mushroom", hi: "मशरूम" }, options: [] },
  { ingredient: { en: "Cream", hi: "क्रीम" }, options: [pack("c0", null)] },
];

test("in-stock lines start ticked with the first pack, empty lines stay off", () => {
  expect(initialPicks(lines)).toEqual([{ on: true, option: 0, qty: 1 }, { on: false, option: 0, qty: 1 }, { on: true, option: 0, qty: 1 }]);
});

test("skipped and unavailable lines never reach the cart; quantities respect Swiggy's limit", () => {
  const picks = [{ on: true, option: 1, qty: 9 }, { on: true, option: 0, qty: 1 }, { on: false, option: 0, qty: 3 }];
  const chosen = chosenOf(lines, picks);
  expect(chosen).toEqual([1, null, null]);
  expect(cartItemsOf(lines, chosen, picks.map(p => p.qty))).toEqual([{ spinId: "p1", skuId: "sku-p1", quantity: 2 }]);
  expect(maxQty(lines[0]!, 1)).toBe(2);
  expect(maxQty(lines[2]!, 0)).toBe(10);
});

test("phones get UPI apps, computers get the QR, both keep cash and Swiggy Money", () => {
  const payments = {
    mobile: [{ kind: "upi_app" as const, id: "gpay", label: "GPay" }],
    desktop: [{ kind: "upi_qr" as const, id: "PayWithQR", label: "Scan QR" }],
    other: [{ kind: "cod" as const, id: "COD", label: "Cash on delivery" }],
  };
  expect(payChoices(payments, true).map(p => p.id)).toEqual(["gpay", "COD"]);
  expect(payChoices(payments, false).map(p => p.id)).toEqual(["PayWithQR", "COD"]);
});
