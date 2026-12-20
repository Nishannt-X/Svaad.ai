/**
 * Order the missing ingredients of a fridge match on Swiggy Instamart.
 *
 * Swiggy exposes Instamart to third parties as an MCP server
 * (https://mcp.swiggy.com/im, OAuth 2.1 + PKCE, Streamable HTTP). This module
 * holds the API shapes Svaad's browser and service share, and the flow that
 * runs on top of any `InstamartTools` (the real MCP server on the service, or
 * the demo store in instamart-demo.ts):
 *
 *   quote     get_addresses → search_products per missing ingredient
 *   setCart   get_cart → update_cart (keeps what was already in her cart) → get_cart + get_payment_options
 *   checkout  get_cart (the packs, bill and address she reviewed must still hold) → checkout
 *   payment   check_payment_status → confirm_order when Swiggy has not confirmed yet,
 *             or once when the payment window ends while still pending
 *
 * Swiggy's rules this follows: update_cart replaces the whole cart, so the
 * existing items are sent back with ours; an order is placed only after the
 * items, total and address were shown and she chose a payment method; if the
 * total or address changed since, she sees the new bill and chooses again;
 * a failed or unclear checkout is never retried automatically.
 *
 * Import as "@svaad/contracts/instamart".
 */
import { z } from "zod";
import { Bilingual } from "./ledger";

// ---------------------------------------------------------------- API shapes

export const InstamartMode = z.enum(["live", "staging", "demo", "off"]);
export type InstamartMode = z.infer<typeof InstamartMode>;

/** GET /v1/instamart/status */
export const InstamartStatus = z.object({
  mode: InstamartMode,
  /** She has linked her Swiggy account (always true in demo mode once she continues). */
  connected: z.boolean(),
});
export type InstamartStatus = z.infer<typeof InstamartStatus>;

export const InstamartAddress = z.object({ id: z.string(), label: z.string(), line: z.string() });
export type InstamartAddress = z.infer<typeof InstamartAddress>;

/** One pack she could buy: a single variation of an Instamart product. */
export const InstamartProduct = z.object({
  spinId: z.string(),
  skuId: z.string(),
  name: z.string(),
  brand: z.string(),
  /** Pack size as Swiggy writes it ("500 g", "1 pc"). */
  pack: z.string(),
  /** Offer price in rupees. */
  price: z.number(),
  mrp: z.number(),
  imageUrl: z.string().nullable(),
  maxQuantity: z.number().int().nullable(),
});
export type InstamartProduct = z.infer<typeof InstamartProduct>;

/** A missing ingredient and up to three packs that could stand in for it (best first, empty when none is in stock). */
export const InstamartLine = z.object({ ingredient: Bilingual, options: z.array(InstamartProduct) });
export type InstamartLine = z.infer<typeof InstamartLine>;

export const MAX_MISSING = 12;

/** POST /v1/instamart/quote */
export const InstamartQuoteRequest = z.object({ missing: z.array(Bilingual).min(1).max(MAX_MISSING) });
export type InstamartQuoteRequest = z.input<typeof InstamartQuoteRequest>;

export const InstamartQuote = z.object({ address: InstamartAddress, lines: z.array(InstamartLine), demo: z.boolean() });
export type InstamartQuote = z.infer<typeof InstamartQuote>;

export const InstamartCartItemInput = z.object({ spinId: z.string().min(1).max(100), skuId: z.string().min(1).max(100), quantity: z.number().int().min(1).max(10) });
export type InstamartCartItemInput = z.infer<typeof InstamartCartItemInput>;

/** POST /v1/instamart/cart: add these packs to her Instamart cart. */
export const InstamartCartRequest = z.object({
  addressId: z.string().min(1).max(100),
  items: z.array(InstamartCartItemInput).min(1).max(24),
  /** Her cart holds items for another address: drop them (only after she agreed). */
  replaceOtherAddress: z.boolean().default(false),
});
export type InstamartCartRequest = z.input<typeof InstamartCartRequest>;

export const InstamartPayment = z.object({
  /** upi_app opens a UPI app (phones), upi_qr shows a QR to scan (computers). Both pay through Swiggy's payment page. */
  kind: z.enum(["upi_app", "upi_qr", "cod", "swiggy_money"]),
  /** Swiggy's method id, passed back exactly. */
  id: z.string().min(1).max(200),
  label: z.string().max(100),
});
export type InstamartPayment = z.infer<typeof InstamartPayment>;

export const InstamartCartView = z.object({
  address: InstamartAddress.nullable(),
  items: z.array(z.object({
    spinId: z.string(),
    skuId: z.string(),
    name: z.string(),
    pack: z.string(),
    quantity: z.number(),
    /** Line price after discounts, rupees. */
    price: z.number(),
    mrp: z.number(),
    imageUrl: z.string().nullable(),
    inStock: z.boolean(),
  })),
  bill: z.array(z.object({ label: z.string(), value: z.string() })),
  toPay: z.object({ label: z.string(), value: z.string() }),
  /** Swiggy's own warnings (minimum order, address, stock), shown as they come. */
  warnings: z.array(z.string()),
  /** Names of packs Swiggy removed or could not deliver. */
  unavailable: z.array(z.string()),
  payments: z.object({ mobile: z.array(InstamartPayment), desktop: z.array(InstamartPayment), other: z.array(InstamartPayment) }),
  demo: z.boolean(),
});
export type InstamartCartView = z.infer<typeof InstamartCartView>;

/** One pack as she saw it on the bill. */
export const InstamartReviewedItem = z.object({ spinId: z.string().min(1).max(100), quantity: z.number().int().min(0).max(100) });

/** POST /v1/instamart/checkout */
export const InstamartCheckoutRequest = z.object({
  addressId: z.string().min(1).max(100),
  payment: InstamartPayment.pick({ kind: true, id: true }),
  /** The "to pay" value she saw. If the cart now costs something else, nothing is ordered. */
  reviewedToPay: z.string().min(1).max(40),
  /** Every pack on the bill she saw. If the cart now holds anything else, nothing is ordered. */
  reviewedItems: z.array(InstamartReviewedItem).min(1).max(60),
});
export type InstamartCheckoutRequest = z.infer<typeof InstamartCheckoutRequest>;

/** What to send as reviewedItems for a cart view. */
export const reviewedItemsOf = (cart: Pick<InstamartCartView, "items">) => cart.items.map(i => ({ spinId: i.spinId, quantity: i.quantity }));

/**
 * POST /v1/instamart/link: finishes linking Swiggy. Swiggy's sign-in page
 * returns to the service's callback, which hands state and code to the Svaad
 * page that opened it; that page, signed in, sends them here. The server only
 * accepts them from the account that started linking.
 */
export const InstamartLinkRequest = z.object({ state: z.string().min(16).max(200), code: z.string().min(1).max(2000) });
export type InstamartLinkRequest = z.infer<typeof InstamartLinkRequest>;

/** POST /v1/instamart/payment/finalize: the payment window ended while still pending; ask Swiggy to finish once. */
export const InstamartFinalizeRequest = z.object({ paasId: z.string().min(1).max(200), orderId: z.string().min(1).max(200) });
export type InstamartFinalizeRequest = z.infer<typeof InstamartFinalizeRequest>;

export const InstamartCheckoutResult = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("placed"),
    orderIds: z.array(z.string()),
    /** Swiggy's confirmation, shown as is. */
    message: z.string(),
    /** A multi-store cart where some orders failed. */
    partial: z.boolean(),
    demo: z.boolean(),
  }),
  z.object({
    status: z.literal("pending_payment"),
    orderId: z.string(),
    paasId: z.string(),
    /**
     * Swiggy's payment page: a QR on a computer, "open your UPI app" on a
     * phone. Null in demo mode, and in the rare live case where Swiggy sent no
     * link: then she finishes paying in the Swiggy app.
     */
    payUrl: z.string().nullable(),
    pollMs: z.number(),
    maxPollMs: z.number(),
    message: z.string(),
    demo: z.boolean(),
  }),
]);
export type InstamartCheckoutResult = z.infer<typeof InstamartCheckoutResult>;

/** GET /v1/instamart/payment?paasId=&orderId= (and the finalize result). */
export const InstamartPaymentState = z.object({
  /** unknown: Swiggy was asked to finish the order and did not say how it went; she checks the Swiggy app. */
  state: z.enum(["pending", "paid", "failed", "cancelled", "cart_changed", "refund", "unknown"]),
  message: z.string(),
  orderId: z.string().nullable(),
});
export type InstamartPaymentState = z.infer<typeof InstamartPaymentState>;

export const InstamartErrorCode = z.enum([
  "off", "signed_out", "not_connected", "reconnect", "no_address", "cart_other_address", "cart_changed",
  "cart_unreadable", "checkout_unknown", "checkout_busy", "rate_limited", "upstream", "bad_request",
]);
export type InstamartErrorCode = z.infer<typeof InstamartErrorCode>;

/**
 * A failure the screen explains. `cart` carries the fresh bill for
 * cart_changed. Only a missing Svaad sign-in is HTTP 401 (signed_out): the
 * browser treats a 401 as its own sign-in expiring and renews it, so a lapsed
 * Swiggy link is 409 "reconnect", never 401.
 */
export class InstamartError extends Error {
  constructor(
    public code: InstamartErrorCode,
    message: string,
    public status: 400 | 401 | 403 | 409 | 429 | 502 | 503 = 400,
    public cart?: InstamartCartView,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- tools

/**
 * Calls one Instamart MCP tool and returns its data payload (structuredContent,
 * or the `data` of the JSON envelope). Throws InstamartError on failure, with
 * Swiggy's message.
 */
export interface InstamartTools {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
  readonly demo: boolean;
}

// Upstream payloads, parsed loosely: Swiggy marks many fields optional, and
// any optional field may arrive as null. Lists are read item by item, so one
// odd item never empties a cart or a search.
const str = z.coerce.string();
const optStr = z.coerce.string().nullish();
const optBool = z.boolean().nullish().catch(null);
const num = z.coerce.number().catch(0);

/** Each element parsed on its own; the ones that fail are left out. */
function each<T extends z.ZodType>(schema: T) {
  return z.array(z.unknown()).nullish().catch([]).transform(list => (list ?? []).flatMap(x => {
    const r = schema.safeParse(x);
    return r.success ? [r.data as z.infer<T>] : [];
  }));
}

const Variation = z.looseObject({
  spinId: str, skuId: str,
  quantityDescription: optStr, displayName: optStr, brandName: optStr,
  price: z.looseObject({ mrp: num, offerPrice: num }).nullish().catch(null),
  isInStockAndAvailable: optBool,
  imageUrl: optStr.catch(null),
  maxQuantity: z.coerce.number().nullish().catch(null),
});
const Product = z.looseObject({
  displayName: optStr, brand: optStr,
  inStock: optBool, isAvail: optBool, isPromoted: optBool,
  variations: each(Variation),
});
const Search = z.looseObject({ products: each(Product) });
const Addresses = z.looseObject({
  addresses: each(z.looseObject({ id: str, addressLine: optStr, addressCategory: optStr, addressTag: optStr })),
  resolution: z.looseObject({ defaultAddressId: optStr }).nullish().catch(null),
});
const CartItem = z.looseObject({
  spinId: str, skuId: str, itemName: optStr, itemVariant: optStr,
  quantity: num, isInStockAndAvailable: optBool,
  mrp: num, discountedFinalPrice: num, imageUrl: optStr.catch(null),
});
const Cart = z.looseObject({
  selectedAddressDetails: z.looseObject({ id: str, address: optStr, area: optStr, annotation: optStr, category: optStr }).nullish().catch(null),
  cartTotalAmount: optStr,
  items: each(CartItem),
  billBreakdown: z.looseObject({
    lineItems: each(z.looseObject({ label: str, value: str })),
    toPay: z.looseObject({ label: str, value: str }).nullish().catch(null),
  }).nullish().catch(null),
  addressWarning: optStr.catch(null),
  unserviceableItems: each(CartItem),
  removedOutOfStockItems: each(CartItem),
  reducedQuantityItems: each(z.looseObject({ itemName: optStr, reason: optStr })),
  cartAbsent: optBool,
  cartWarning: z.looseObject({ message: str }).nullish().catch(null),
});
type Cart = z.infer<typeof Cart>;
const Method = z.looseObject({ id: str, displayName: optStr, enabled: optBool, kind: optStr });
const PaymentOptions = z.looseObject({
  platforms: z.looseObject({
    mobile: z.looseObject({ methods: each(Method) }).nullish().catch(null),
    desktop: z.looseObject({ methods: each(Method) }).nullish().catch(null),
  }).nullish().catch(null),
  cod: z.looseObject({ available: z.boolean(), id: str, displayName: optStr }).nullish().catch(null),
  swiggyMoney: z.looseObject({ available: z.boolean(), id: str, displayName: optStr }).nullish().catch(null),
});
const Placed = z.looseObject({ orderId: str, status: optStr });
const Group = z.looseObject({
  orders: z.array(z.looseObject({ orderId: optStr, status: optStr, error: optStr })),
  successCount: num, failureCount: num,
});
const Pending = z.looseObject({
  orderId: str, paasId: str, bridgeUrl: optStr.catch(null), upiIntentUrl: optStr.catch(null),
  pollingIntervalInMs: num, maxTimeToPollForInMs: num,
});
const PayStatus = z.looseObject({
  status: optStr, terminal: optBool, isTerminalSuccess: optBool,
  isTerminalFailure: optBool, confirmed: optBool, orderId: optStr,
});

function parse<T extends z.ZodType>(schema: T, data: unknown, what: string): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new InstamartError("upstream", `Instamart sent an unexpected ${what}.`, 502);
  return r.data;
}

// ---------------------------------------------------------------- flow

/** The address she orders to: Swiggy's suggested default, else Home, else the first. */
export async function defaultAddress(tools: InstamartTools): Promise<InstamartAddress> {
  const { addresses, resolution } = parse(Addresses, await tools.call("get_addresses", {}), "address list");
  const pick = addresses.find(a => a.id === resolution?.defaultAddressId)
    ?? addresses.find(a => /home/i.test(a.addressCategory ?? ""))
    ?? addresses[0];
  if (!pick) throw new InstamartError("no_address", "Add a delivery address in the Swiggy app first.", 409);
  return { id: pick.id, label: pick.addressTag || pick.addressCategory || "", line: pick.addressLine ?? "" };
}

/** What to search for: the English name without amounts or notes ("Paneer (cubed)" → "Paneer"). */
export function searchTerm(name: Bilingual): string {
  const raw = (name.en || name.hi).replace(/\(.*?\)/g, " ").split(/[,;]/)[0] ?? "";
  return raw.replace(/\b(fresh|chopped|finely|sliced|diced|grated|to taste|optional|a few|some)\b/gi, " ").replace(/\s+/g, " ").trim().slice(0, 60) || (name.en || name.hi).slice(0, 60);
}

/**
 * Up to three packs for one search: in-stock products in Swiggy's order,
 * promoted listings after the others, each as its cheapest in-stock pack
 * (usually the smallest, enough for one recipe).
 */
export function productOptions(data: unknown, max = 3): InstamartProduct[] {
  const { products } = parse(Search, data, "search result");
  const ranked = [...products].sort((a, b) => Number(!!a.isPromoted) - Number(!!b.isPromoted));
  const out: InstamartProduct[] = [];
  for (const p of ranked) {
    if (p.inStock === false || p.isAvail === false) continue;
    const packs = p.variations.filter(v => v.isInStockAndAvailable !== false && v.spinId && v.skuId);
    const v = packs.sort((a, b) => (a.price?.offerPrice ?? 0) - (b.price?.offerPrice ?? 0))[0];
    if (!v || out.some(o => o.spinId === v.spinId)) continue;
    out.push({
      spinId: v.spinId, skuId: v.skuId,
      name: v.displayName || p.displayName || "",
      brand: v.brandName || p.brand || "",
      pack: v.quantityDescription ?? "",
      price: v.price?.offerPrice ?? 0,
      mrp: v.price?.mrp || v.price?.offerPrice || 0,
      imageUrl: v.imageUrl ?? null,
      maxQuantity: v.maxQuantity ? Math.floor(v.maxQuantity) : null,
    });
    if (out.length >= max) break;
  }
  return out;
}

/** Runs `fn` over `items`, at most `limit` at a time, keeping order. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

export async function quote(tools: InstamartTools, input: InstamartQuoteRequest): Promise<InstamartQuote> {
  const { missing } = InstamartQuoteRequest.parse(input);
  const address = await defaultAddress(tools);
  // A few searches at a time: Swiggy rate-limits per user.
  const lines = await pool(missing, 3, async (ingredient) => {
    try {
      return { ingredient, options: productOptions(await tools.call("search_products", { query: searchTerm(ingredient), addressId: address.id })) };
    } catch (e) {
      if (e instanceof InstamartError && e.code !== "upstream") throw e;
      return { ingredient, options: [] };
    }
  });
  return { address, lines, demo: tools.demo };
}

const NO_PAYMENTS: InstamartCartView["payments"] = { mobile: [], desktop: [], other: [] };

function paymentsOf(data: unknown): InstamartCartView["payments"] {
  const o = parse(PaymentOptions, data, "payment list");
  const on = (m: z.infer<typeof Method>) => m.enabled !== false;
  const qr = (m: z.infer<typeof Method>) => /^(paywithqr|pay_with_qr|qr)$/i.test(m.id);
  const other: InstamartPayment[] = [];
  if (o.swiggyMoney?.available) other.push({ kind: "swiggy_money", id: "SwiggyPay", label: o.swiggyMoney.displayName || "Swiggy Money" });
  if (o.cod?.available) other.push({ kind: "cod", id: "COD", label: o.cod.displayName || "Cash on delivery" });
  return {
    mobile: (o.platforms?.mobile?.methods ?? []).filter(m => on(m) && !qr(m)).map(m => ({ kind: "upi_app", id: m.id, label: m.displayName || m.id })),
    desktop: (o.platforms?.desktop?.methods ?? []).filter(m => on(m) && qr(m)).map(m => ({ kind: "upi_qr", id: m.id, label: m.displayName || "Scan a UPI QR" })),
    other,
  };
}

function cartView(cart: Cart, payments: InstamartCartView["payments"], demo: boolean): InstamartCartView {
  const a = cart.selectedAddressDetails;
  const gone = [...cart.unserviceableItems, ...cart.removedOutOfStockItems].map(i => i.itemName ?? "").filter(Boolean);
  const warnings = [cart.cartWarning?.message, cart.addressWarning].filter((w): w is string => !!w);
  for (const r of cart.reducedQuantityItems) if (r.itemName) warnings.push(r.reason ? `${r.itemName}: ${r.reason}` : r.itemName);
  return {
    address: a ? { id: a.id, label: a.annotation || a.category || "", line: [a.address, a.area].filter(Boolean).join(", ") } : null,
    items: cart.items.map(i => ({
      spinId: i.spinId, skuId: i.skuId, name: i.itemName ?? "", pack: i.itemVariant ?? "", quantity: i.quantity,
      price: i.discountedFinalPrice, mrp: i.mrp, imageUrl: i.imageUrl ?? null, inStock: i.isInStockAndAvailable !== false,
    })),
    bill: cart.billBreakdown?.lineItems ?? [],
    toPay: cart.billBreakdown?.toPay ?? { label: "To pay", value: cart.cartTotalAmount ?? "" },
    warnings,
    unavailable: gone,
    payments,
    demo,
  };
}

/** The cart, and whether every item in it could be read. */
async function readCart(tools: InstamartTools): Promise<{ cart: Cart; complete: boolean }> {
  const data = await tools.call("get_cart", {});
  const cart = parse(Cart, data, "cart");
  const raw = (data as { items?: unknown } | null)?.items;
  return { cart, complete: (Array.isArray(raw) ? raw.length : 0) === cart.items.length };
}

const UNREADABLE = "Svaad could not read every item in your Instamart cart, so it left the cart as it is. Finish in the Instamart app.";

/** The current cart with live payment choices. */
export async function viewCart(tools: InstamartTools): Promise<InstamartCartView> {
  const { cart } = await readCart(tools);
  const payments = cart.items.length ? paymentsOf(await tools.call("get_payment_options", {})) : NO_PAYMENTS;
  return cartView(cart, payments, tools.demo);
}

/**
 * Adds packs to her Instamart cart. update_cart replaces the whole cart, so
 * what was already there (for this address) goes back in too; a pack in both
 * keeps the larger quantity, never the sum, so she does not buy two by
 * accident. A cart for another address is never dropped unless she agreed,
 * and a cart Svaad cannot fully read is never overwritten.
 */
export async function setCart(tools: InstamartTools, input: InstamartCartRequest): Promise<InstamartCartView> {
  const req = InstamartCartRequest.parse(input);
  const { cart: current, complete } = await readCart(tools);
  const existing = current.cartAbsent ? [] : current.items;
  const sameAddress = !current.selectedAddressDetails || current.selectedAddressDetails.id === req.addressId;
  if ((existing.length || !complete) && !sameAddress) {
    if (!req.replaceOtherAddress) throw new InstamartError("cart_other_address", "Your Instamart cart has items for another address.", 409);
    await tools.call("clear_cart", {});
  } else if (!complete && !current.cartAbsent) {
    throw new InstamartError("cart_unreadable", UNREADABLE, 409);
  }
  const merged = new Map<string, InstamartCartItemInput>();
  if (sameAddress) for (const i of existing) if (i.quantity > 0) merged.set(i.spinId, { spinId: i.spinId, skuId: i.skuId, quantity: i.quantity });
  for (const i of req.items) {
    const prior = merged.get(i.spinId);
    merged.set(i.spinId, { ...i, quantity: Math.max(prior?.quantity ?? 0, i.quantity) });
  }
  const updated = parse(Cart, await tools.call("update_cart", { selectedAddressId: req.addressId, items: [...merged.values()] }), "cart");
  // Read it back: update_cart can be unconfirmed, and get_cart has the bill.
  const { cart: fresh } = await readCart(tools);
  const view = cartView({ ...fresh, removedOutOfStockItems: updated.removedOutOfStockItems, reducedQuantityItems: updated.reducedQuantityItems }, NO_PAYMENTS, tools.demo);
  if (fresh.items.length) view.payments = paymentsOf(await tools.call("get_payment_options", {}));
  return view;
}

/** The first number in a price ("₹1,245.00" → "1245.00", "Rs. 244" → "244.00"); null when there is none. */
export function amount(v: string): string | null {
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(v);
  return m ? Number(m[1]!.replace(/,/g, "")).toFixed(2) : null;
}

const packsKey = (items: { spinId: string; quantity: number }[]) =>
  items.filter(i => i.quantity > 0).map(i => `${i.spinId}:${i.quantity}`).sort().join(",");

/** Swiggy refusals that clearly mean "not placed". Anything else after a checkout call may have placed an order. */
const CLEAR_REFUSAL = /minimum|min\.? order|order value|cart value|maximum|unservic|not serviceable|not deliver|out of stock|unavailable|not available|insufficient|balance|cart is empty|empty cart|add items/i;
const UNCLEAR = /time ?out|timed out|processing|in progress|duplicate|unknown|later|check (your )?orders|pending|already/i;
export const clearRefusal = (message: string) => CLEAR_REFUSAL.test(message) && !UNCLEAR.test(message);

function unknownOrder(swiggySaid?: string) {
  const advice = "Check your orders in the Swiggy app before trying again.";
  return new InstamartError("checkout_unknown", swiggySaid ? `${swiggySaid.replace(/\s*$/, "")} ${advice}` : `We could not confirm the order. ${advice}`, 502);
}

/** Reads what checkout returned. Any surprise here means "maybe placed". */
function checkoutResult(data: unknown, demo: boolean): InstamartCheckoutResult {
  if (!data || typeof data !== "object") throw unknownOrder();
  const d = data as Record<string, unknown>;
  const message = typeof d.message === "string" ? d.message : "";
  if (d.paasId) {
    const p = Pending.safeParse(d);
    if (!p.success) throw unknownOrder();
    const payUrl = [p.data.bridgeUrl, p.data.upiIntentUrl].find(u => typeof u === "string" && /^(https:|upi:)/i.test(u)) ?? null;
    return {
      status: "pending_payment", orderId: p.data.orderId, paasId: p.data.paasId, payUrl,
      pollMs: Math.max(p.data.pollingIntervalInMs || 3000, 2000), maxPollMs: Math.min(p.data.maxTimeToPollForInMs || 300_000, 900_000),
      message, demo,
    };
  }
  const group = Group.safeParse(d);
  if (group.success) {
    const ids = group.data.orders.map(o => o.orderId).filter((id): id is string => !!id);
    if (!group.data.successCount) {
      const said = group.data.orders.map(o => o.error).filter((e): e is string => !!e).join(" ");
      if (said && clearRefusal(said)) throw new InstamartError("upstream", said.slice(0, 300), 400);
      throw unknownOrder(said || undefined);
    }
    return { status: "placed", orderIds: ids, message: message || "Instamart order placed successfully", partial: group.data.failureCount > 0, demo };
  }
  const placed = Placed.safeParse(d);
  if (!placed.success || !placed.data.orderId) throw unknownOrder();
  return { status: "placed", orderIds: [placed.data.orderId], message: message || "Instamart order placed successfully", partial: false, demo };
}

/**
 * Places the order she chose to pay for. Checks first that the packs, bill
 * and address are what she reviewed; otherwise nothing is ordered and the new
 * bill comes back (cart_changed). Never retried: after anything but a clear
 * refusal she checks her orders in the Swiggy app (checkout_unknown).
 */
export async function checkout(tools: InstamartTools, input: InstamartCheckoutRequest): Promise<InstamartCheckoutResult> {
  const req = InstamartCheckoutRequest.parse(input);
  const { cart, complete } = await readCart(tools);
  const view = cartView(cart, NO_PAYMENTS, tools.demo);
  if (!complete) throw new InstamartError("cart_unreadable", UNREADABLE, 409);
  if (!cart.items.length) throw new InstamartError("cart_changed", "Your Instamart cart is empty now.", 409, view);
  const total = amount(view.toPay.value);
  if (total === null || total !== amount(req.reviewedToPay) || !view.address || view.address.id !== req.addressId ||
      packsKey(view.items) !== packsKey(req.reviewedItems)) {
    view.payments = paymentsOf(await tools.call("get_payment_options", {}));
    throw new InstamartError("cart_changed", "Your cart changed. Check the new bill before paying.", 409, view);
  }
  const args: Record<string, unknown> = { addressId: req.addressId };
  if (req.payment.kind === "cod") args.paymentMethod = "COD";
  else if (req.payment.kind === "swiggy_money") args.paymentMethod = "SwiggyPay";
  else if (req.payment.kind === "upi_qr") Object.assign(args, { paymentMethod: "UPI", generateUPIQR: true });
  else Object.assign(args, { paymentMethod: "UPI", intentApp: req.payment.id });

  let data: unknown;
  try {
    data = await tools.call("checkout", args);
  } catch (e) {
    if (e instanceof InstamartError) {
      // Swiggy said plainly why it did not place the order: show its words.
      if (e.code === "upstream" && e.status === 400 && clearRefusal(e.message)) throw e;
      // Refused at the door, before the call ran.
      if (e.code === "reconnect" || e.code === "rate_limited" || e.code === "off" || e.code === "not_connected") throw e;
      if (e.code === "upstream" && e.status === 400) throw unknownOrder(e.message);
    }
    throw unknownOrder();
  }
  return checkoutResult(data, tools.demo);
}

/**
 * One payment check (Swiggy long-polls for up to ~19 s). After a successful
 * payment that Swiggy did not finish on its own, confirms the order once.
 */
export async function paymentState(tools: InstamartTools, paasId: string, orderId: string | null): Promise<InstamartPaymentState> {
  const s = parse(PayStatus, await tools.call("check_payment_status", { paasId, ...(orderId ? { orderId } : {}) }), "payment status");
  const id = s.orderId ?? orderId;
  const status = (s.status ?? "").toLowerCase();
  if (s.isTerminalSuccess) {
    if (!s.confirmed && id) {
      try {
        await tools.call("confirm_order", { orderId: id, paasId });
      } catch (e) {
        if (e instanceof InstamartError && (e.code === "reconnect" || e.code === "rate_limited")) throw e;
        // She has paid; Swiggy reconciles a late confirmation itself. Never suggest paying again.
        return { state: "paid", message: "Payment received. Check the order status in the Swiggy app.", orderId: id };
      }
    }
    return { state: "paid", message: "Instamart order placed successfully", orderId: id };
  }
  if (status === "cart_changed") return { state: "cart_changed", message: "Your cart changed, so the order was not placed.", orderId: id };
  if (status === "cancelled") return { state: "cancelled", message: "The order was cancelled.", orderId: id };
  if (status.startsWith("refund")) return { state: "refund", message: "A refund is already on its way.", orderId: id };
  if (s.isTerminalFailure || status === "failed") return { state: "failed", message: "The payment did not go through.", orderId: id };
  return { state: "pending", message: "", orderId: id };
}

/**
 * The payment window ended while still pending. Swiggy asks headless clients
 * to call confirm_order once here: it marks the order failed if payment is
 * still not settled, and a late payment is reconciled on Swiggy's side.
 */
export async function finalizePayment(tools: InstamartTools, paasId: string, orderId: string): Promise<InstamartPaymentState> {
  const check = "Check the Swiggy app to see whether the order went through before paying again.";
  let data: unknown;
  try {
    data = await tools.call("confirm_order", { orderId, paasId });
  } catch (e) {
    if (e instanceof InstamartError && (e.code === "reconnect" || e.code === "rate_limited")) throw e;
    return { state: "unknown", message: check, orderId };
  }
  const status = String((data as { status?: unknown; orderStatus?: unknown } | null)?.orderStatus ?? (data as { status?: unknown } | null)?.status ?? "").toLowerCase();
  if (/placed|confirmed|success|paid/.test(status)) return { state: "paid", message: "Instamart order placed successfully", orderId };
  if (/fail|cancel/.test(status)) return { state: "failed", message: "The payment did not go through, so the order was not placed.", orderId };
  return { state: "unknown", message: check, orderId };
}

/** Packs for a confirmed quote: the chosen option of each line, one of each. */
export function cartItemsOf(lines: InstamartLine[], chosen: (number | null)[], quantities: number[] = []): InstamartCartItemInput[] {
  return lines.flatMap((line, i) => {
    const pick = chosen[i];
    const p = pick == null ? undefined : line.options[pick];
    return p ? [{ spinId: p.spinId, skuId: p.skuId, quantity: Math.max(1, Math.min(quantities[i] ?? 1, p.maxQuantity ?? 10, 10)) }] : [];
  });
}
