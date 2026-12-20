import { afterEach, expect, test } from "bun:test";
import { Hono } from "hono";
import {
  InstamartError, amount, cartItemsOf, checkout, clearRefusal, finalizePayment, paymentState, productOptions, quote,
  reviewedItemsOf, searchTerm, setCart, viewCart, type InstamartTools,
} from "@svaad/contracts/instamart";
import { demoInstamart } from "@svaad/contracts/instamart-demo";
import { registerInstamart } from "../src/api/instamart";
import type { AuthUser } from "../src/auth";
import { setApp } from "../src/app/context";
import { config } from "../src/config";
import { SwiggyAuthError, SwiggyMcp, toolData } from "../src/instamart/mcp";
import { authorizeUrl, finishAuthorization, resetInstamartLinks, seal, toolsFor, unlink, unseal } from "../src/instamart/link";
import { MemoryStore } from "../src/store/memory";
import type { MediaStore } from "../src/store/media";

const realFetch = globalThis.fetch;
const saved = { mode: config.instamartMode, key: config.instamartTokenKey };
afterEach(() => {
  globalThis.fetch = realFetch;
  config.instamartMode = saved.mode;
  config.instamartTokenKey = saved.key;
  resetInstamartLinks();
});

/** A scripted Instamart: records calls, answers from `replies`. */
function scripted(replies: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const tools: InstamartTools = {
    demo: false,
    async call(name, args) {
      calls.push({ name, args });
      const r = replies[name];
      if (!r) throw new Error(`unexpected ${name}`);
      return r(args);
    },
  };
  return { tools, calls };
}

type Line = { spinId: string; quantity: number; [k: string]: unknown };
const cartOf = (items: Line[], addressId = "a1", toPay = "₹150") => ({
  selectedAddressDetails: items.length ? { id: addressId, address: "1 Road", area: "Area" } : undefined,
  items: items.map(i => ({ skuId: "sku-" + i.spinId, itemName: i.spinId, mrp: 50, discountedFinalPrice: 40, ...i })),
  billBreakdown: { lineItems: [{ label: "Item total", value: toPay }], toPay: { label: "To pay", value: toPay } },
  cartAbsent: !items.length,
});
const payOpts = () => ({
  platforms: { mobile: { methods: [{ id: "gpay://upi/", displayName: "GPay" }, { id: "PayWithQR" }] }, desktop: { methods: [{ id: "PayWithQR", displayName: "Scan QR" }] } },
  cod: { available: true, id: "COD", displayName: "Cash" },
  swiggyMoney: { available: false, id: "SwiggyPay" },
});
const paneer = [{ spinId: "paneer", quantity: 1 }];
const cod = { kind: "cod" as const, id: "COD" };

// ---------------------------------------------------------------- flow

test("quote uses the default address and offers in-stock packs, cheapest pack first, promoted last", async () => {
  const { tools, calls } = scripted({
    get_addresses: () => ({ addresses: [{ id: "a0", addressCategory: "Work" }, { id: "a1", addressCategory: "Home", addressLine: "1 Road" }], resolution: { defaultAddressId: "a1" } }),
    search_products: (args) => args.query === "Paneer" ? {
      products: [
        { displayName: "Ad Paneer", isPromoted: true, inStock: true, variations: [{ spinId: "ad", skuId: "ad", price: { mrp: 1, offerPrice: 1 }, isInStockAndAvailable: true }] },
        { displayName: "Gone", inStock: false, variations: [{ spinId: "g", skuId: "g", isInStockAndAvailable: true }] },
        { displayName: "Paneer", brand: "B", inStock: true, variations: [
          { spinId: "big", skuId: "big", quantityDescription: "500 g", price: { mrp: 240, offerPrice: 225 }, isInStockAndAvailable: true },
          { spinId: "small", skuId: "small", quantityDescription: "200 g", price: { mrp: 100, offerPrice: 95 }, isInStockAndAvailable: true },
          { spinId: "oos", skuId: "oos", price: { mrp: 10, offerPrice: 10 }, isInStockAndAvailable: false },
        ] },
      ],
    } : { products: [] },
  });
  const q = await quote(tools, { missing: [{ en: "Paneer (cubed)", hi: "पनीर" }, { en: "Saffron", hi: "" }] });
  expect(q.address).toEqual({ id: "a1", label: "Home", line: "1 Road" });
  expect(q.lines[0]!.options.map(o => o.spinId)).toEqual(["small", "ad"]);
  expect(q.lines[0]!.options[0]).toMatchObject({ pack: "200 g", price: 95, mrp: 100, brand: "B" });
  expect(q.lines[1]!.options).toEqual([]);
  expect(calls.filter(c => c.name === "search_products").every(c => c.args.addressId === "a1")).toBe(true);
});

test("one odd product or pack (nulls, missing ids) never empties a search", () => {
  const options = productOptions({
    products: [
      { displayName: "Odd", isPromoted: null, inStock: null, variations: [{ spinId: "x", skuId: "x", imageUrl: null, price: { mrp: 10, offerPrice: 9 }, isInStockAndAvailable: null, maxQuantity: null }] },
      { displayName: "Broken" },
      "not a product",
      { displayName: "Fine", variations: [{ spinId: "y" }, { spinId: "z", skuId: "z", price: { mrp: 5, offerPrice: 5 } }] },
    ],
  });
  expect(options.map(o => o.spinId)).toEqual(["x", "z"]);
  expect(options[0]).toMatchObject({ imageUrl: null, maxQuantity: null });
});

test("quote without a saved address asks her to add one; search terms drop notes", async () => {
  const { tools } = scripted({ get_addresses: () => ({ addresses: [] }) });
  await expect(quote(tools, { missing: [{ en: "Onion", hi: "" }] })).rejects.toMatchObject({ code: "no_address" });
  expect(searchTerm({ en: "Fresh coriander (chopped), for garnish", hi: "" })).toBe("coriander");
  expect(searchTerm({ en: "", hi: "पनीर" })).toBe("पनीर");
  expect(productOptions({ products: [] })).toEqual([]);
});

test("setCart keeps what was already in her cart and never doubles a pack", async () => {
  let sent: Line[] = [];
  const { tools } = scripted({
    get_cart: () => sent.length ? cartOf(sent) : cartOf([{ spinId: "milk", quantity: 2, imageUrl: null }, { spinId: "onion", quantity: 1 }]),
    update_cart: (args) => {
      sent = args.items as Line[];
      return cartOf(sent);
    },
    get_payment_options: payOpts,
  });
  const view = await setCart(tools, { addressId: "a1", items: [{ spinId: "onion", skuId: "sku-onion", quantity: 1 }, { spinId: "paneer", skuId: "sku-paneer", quantity: 1 }] });
  expect(sent).toEqual([
    { spinId: "milk", skuId: "sku-milk", quantity: 2 },
    { spinId: "onion", skuId: "sku-onion", quantity: 1 },
    { spinId: "paneer", skuId: "sku-paneer", quantity: 1 },
  ]);
  expect(view.items).toHaveLength(3);
  expect(view.payments.mobile).toEqual([{ kind: "upi_app", id: "gpay://upi/", label: "GPay" }]);
  expect(view.payments.desktop).toEqual([{ kind: "upi_qr", id: "PayWithQR", label: "Scan QR" }]);
  expect(view.payments.other).toEqual([{ kind: "cod", id: "COD", label: "Cash" }]);
});

test("a cart Svaad cannot fully read is never overwritten, and checkout refuses it", async () => {
  const { tools, calls } = scripted({
    get_cart: () => ({ ...cartOf([{ spinId: "milk", quantity: 2 }]), items: [{ spinId: "milk", skuId: "m", quantity: 2 }, { itemName: "mystery, no ids" }] }),
    update_cart: () => { throw new Error("must not be called"); },
  });
  await expect(setCart(tools, { addressId: "a1", items: [{ spinId: "p", skuId: "p", quantity: 1 }] })).rejects.toMatchObject({ code: "cart_unreadable", status: 409 });
  await expect(checkout(tools, { addressId: "a1", payment: cod, reviewedToPay: "₹150", reviewedItems: [{ spinId: "milk", quantity: 2 }] })).rejects.toMatchObject({ code: "cart_unreadable" });
  expect(calls.map(c => c.name)).toEqual(["get_cart", "get_cart"]);
});

test("setCart never drops a cart for another address unless she agreed", async () => {
  const other = () => cartOf([{ spinId: "milk", quantity: 1 }], "elsewhere");
  const { tools, calls } = scripted({ get_cart: other, clear_cart: () => ({}), update_cart: (a) => cartOf(a.items as Line[]), get_payment_options: payOpts });
  const req = { addressId: "a1", items: [{ spinId: "paneer", skuId: "s", quantity: 1 }] };
  await expect(setCart(tools, req)).rejects.toMatchObject({ code: "cart_other_address", status: 409 });
  expect(calls.map(c => c.name)).toEqual(["get_cart"]);
  await setCart(tools, { ...req, replaceOtherAddress: true });
  expect(calls.map(c => c.name)).toEqual(["get_cart", "get_cart", "clear_cart", "update_cart", "get_cart", "get_payment_options"]);
  expect(calls[3]!.args.items).toEqual([{ spinId: "paneer", skuId: "s", quantity: 1 }]);
});

test("checkout refuses when the total, address or packs changed since she reviewed them, and maps payment methods", async () => {
  let toPay = "₹150";
  let items: Line[] = paneer;
  const { tools, calls } = scripted({
    get_cart: () => cartOf(items, "a1", toPay),
    get_payment_options: payOpts,
    checkout: (args) => args.paymentMethod === "UPI"
      ? { orderId: "o2", paasId: "p2", bridgeUrl: "https://pay.example/x", status: "PENDING_PAYMENT", pollingIntervalInMs: 3000, maxTimeToPollForInMs: 120000 }
      : { orderId: "o1", status: "PLACED", message: "Instamart order placed successfully 🎉" },
  });
  const reviewed = { addressId: "a1", payment: cod, reviewedToPay: "₹150", reviewedItems: paneer };
  toPay = "₹180";
  const changed = await checkout(tools, reviewed).catch(e => e);
  expect(changed).toBeInstanceOf(InstamartError);
  expect(changed.code).toBe("cart_changed");
  expect(changed.cart.toPay.value).toBe("₹180");
  await expect(checkout(tools, { ...reviewed, addressId: "other", reviewedToPay: "₹180" })).rejects.toMatchObject({ code: "cart_changed" });
  // Same total, different packs: still changed.
  items = [{ spinId: "paneer-other", quantity: 1 }];
  await expect(checkout(tools, { ...reviewed, reviewedToPay: "₹180" })).rejects.toMatchObject({ code: "cart_changed" });
  items = paneer;
  expect(calls.some(c => c.name === "checkout")).toBe(false);

  const placed = await checkout(tools, { ...reviewed, reviewedToPay: "₹ 180.00" });
  expect(placed).toEqual({ status: "placed", orderIds: ["o1"], message: "Instamart order placed successfully 🎉", partial: false, demo: false });
  expect(calls.find(c => c.name === "checkout")!.args).toEqual({ addressId: "a1", paymentMethod: "COD" });

  const upi = await checkout(tools, { ...reviewed, reviewedToPay: "₹180", payment: { kind: "upi_app", id: "gpay://upi/" } });
  expect(upi).toMatchObject({ status: "pending_payment", orderId: "o2", paasId: "p2", payUrl: "https://pay.example/x", pollMs: 3000 });
  expect(calls.filter(c => c.name === "checkout")[1]!.args).toEqual({ addressId: "a1", paymentMethod: "UPI", intentApp: "gpay://upi/" });
  await checkout(tools, { ...reviewed, reviewedToPay: "₹180", payment: { kind: "upi_qr", id: "PayWithQR" } });
  expect(calls.filter(c => c.name === "checkout")[2]!.args).toEqual({ addressId: "a1", paymentMethod: "UPI", generateUPIQR: true });
});

test("amounts read the first number, so Rs. 244 and Rs. 245 differ", () => {
  expect(amount("Rs. 244")).toBe("244.00");
  expect(amount("Rs. 244")).not.toBe(amount("Rs. 245"));
  expect(amount("₹1,245.50")).toBe("1245.50");
  expect(amount("₹ 180")).toBe(amount("₹180.00"));
  expect(amount("")).toBeNull();
});

test("an unclear checkout failure is never retried; only a clear refusal keeps the pay buttons", async () => {
  let fail: unknown = new InstamartError("upstream", "Instamart had a problem.", 502);
  const { tools, calls } = scripted({ get_cart: () => cartOf(paneer), checkout: () => { throw fail; } });
  const req = { addressId: "a1", payment: cod, reviewedToPay: "₹150", reviewedItems: paneer };
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "checkout_unknown" });
  fail = new Error("socket hang up");
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "checkout_unknown" });
  fail = new InstamartError("upstream", "Order placement timed out, please check your orders", 400);
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "checkout_unknown", message: expect.stringContaining("timed out") });
  fail = new InstamartError("upstream", "Probable duplicate order; payment still processing", 400);
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "checkout_unknown" });
  fail = new InstamartError("upstream", "Minimum order value is ₹99", 400);
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "upstream", message: "Minimum order value is ₹99" });
  expect(calls.filter(c => c.name === "checkout")).toHaveLength(5);
  expect(clearRefusal("Address not serviceable")).toBe(true);
  expect(clearRefusal("Something went wrong")).toBe(false);
});

test("whatever checkout returns, a surprise reads as 'maybe placed', and a UPI order is never shown as placed", async () => {
  let reply: unknown;
  const { tools } = scripted({ get_cart: () => cartOf(paneer), checkout: () => reply });
  const req = { addressId: "a1", payment: { kind: "upi_qr" as const, id: "PayWithQR" }, reviewedToPay: "₹150", reviewedItems: paneer };
  reply = { orderId: "o1", paasId: "p1", bridgeUrl: null, status: "PENDING", pollingIntervalInMs: 2500, maxTimeToPollForInMs: 60000 };
  expect(await checkout(tools, req)).toMatchObject({ status: "pending_payment", paasId: "p1", payUrl: null, pollMs: 2500 });
  for (const odd of [null, "ok", { status: "PLACED" }, { orders: [{ error: "Request timed out" }], successCount: 0, failureCount: 1 }]) {
    reply = odd;
    await expect(checkout(tools, req)).rejects.toMatchObject({ code: "checkout_unknown" });
  }
  reply = { orders: [{ error: "Item out of stock" }], successCount: 0, failureCount: 1 };
  await expect(checkout(tools, req)).rejects.toMatchObject({ code: "upstream", message: "Item out of stock" });
  reply = { orders: [{ orderId: "a" }, { error: "Store closed" }], successCount: 1, failureCount: 1 };
  expect(await checkout(tools, req)).toMatchObject({ status: "placed", orderIds: ["a"], partial: true });
});

test("payment state confirms a paid order once, only when Swiggy has not", async () => {
  let status: Record<string, unknown> = { status: "pending", terminal: false };
  const { tools, calls } = scripted({ check_payment_status: () => status, confirm_order: () => ({}) });
  expect((await paymentState(tools, "p", "o")).state).toBe("pending");
  status = { status: "success", terminal: true, isTerminalSuccess: true, confirmed: true };
  expect((await paymentState(tools, "p", "o")).state).toBe("paid");
  expect(calls.some(c => c.name === "confirm_order")).toBe(false);
  status = { status: "success", terminal: true, isTerminalSuccess: true };
  expect(await paymentState(tools, "p", "o")).toEqual({ state: "paid", message: "Instamart order placed successfully", orderId: "o" });
  expect(calls.filter(c => c.name === "confirm_order").map(c => c.args)).toEqual([{ orderId: "o", paasId: "p" }]);
  for (const [s, want] of [["failed", "failed"], ["cart_changed", "cart_changed"], ["cancelled", "cancelled"], ["refund-initiated", "refund"]] as const) {
    status = { status: s, terminal: true, isTerminalFailure: s === "failed" };
    expect((await paymentState(tools, "p", "o")).state).toBe(want);
  }
});

test("a paid order whose confirmation fails still reads as paid, never as a reason to pay again", async () => {
  const { tools } = scripted({
    check_payment_status: () => ({ status: "success", terminal: true, isTerminalSuccess: true }),
    confirm_order: () => { throw new InstamartError("upstream", "Instamart had a problem.", 502); },
  });
  expect(await paymentState(tools, "p", "o")).toEqual({ state: "paid", message: "Payment received. Check the order status in the Swiggy app.", orderId: "o" });
});

test("at the end of the payment window, confirm_order is called once and its outcome reported", async () => {
  let reply: unknown = { status: "FAILED" };
  const { tools, calls } = scripted({ confirm_order: () => reply });
  expect((await finalizePayment(tools, "p", "o")).state).toBe("failed");
  reply = { orderStatus: "PLACED" };
  expect((await finalizePayment(tools, "p", "o")).state).toBe("paid");
  reply = {};
  expect((await finalizePayment(tools, "p", "o")).state).toBe("unknown");
  expect(calls.map(c => c.args)).toEqual([{ orderId: "o", paasId: "p" }, { orderId: "o", paasId: "p" }, { orderId: "o", paasId: "p" }]);
});

test("the demo store runs the whole journey and marks everything as simulated", async () => {
  const tools = demoInstamart();
  const q = await quote(tools, { missing: [{ en: "Paneer", hi: "" }, { en: "Fresh cream", hi: "" }, { en: "Mushrooms", hi: "" }, { en: "Dragon fruit", hi: "" }, { en: "Raw peanuts", hi: "" }] });
  expect(q.demo).toBe(true);
  expect(q.lines.map(l => l.options.length > 0)).toEqual([true, true, false, false, true]);
  const items = cartItemsOf(q.lines, q.lines.map(l => (l.options.length ? 0 : null))).slice(0, 2);
  const small = await setCart(tools, { addressId: q.address.id, items: items.slice(1) });
  expect(small.warnings.join(" ")).toContain("minimum");
  await expect(checkout(tools, { addressId: q.address.id, payment: cod, reviewedToPay: small.toPay.value, reviewedItems: reviewedItemsOf(small) })).rejects.toMatchObject({ code: "upstream" });
  const cart = await setCart(tools, { addressId: q.address.id, items });
  expect(cart.items.map(i => i.name)).toEqual(["Fresh Cream", "Fresh Paneer"]);
  expect(cart.warnings).toEqual([]);
  const placed = await checkout(tools, { addressId: q.address.id, payment: cod, reviewedToPay: cart.toPay.value, reviewedItems: reviewedItemsOf(cart) });
  expect(placed).toMatchObject({ status: "placed", demo: true });
  expect(placed.status === "placed" && placed.message).toContain("Nothing was ordered from Swiggy");

  const again = await setCart(tools, { addressId: q.address.id, items });
  const upi = await checkout(tools, { addressId: q.address.id, payment: { kind: "upi_qr", id: "PayWithQR" }, reviewedToPay: again.toPay.value, reviewedItems: reviewedItemsOf(again) });
  expect(upi).toMatchObject({ status: "pending_payment", payUrl: null, demo: true });
  if (upi.status !== "pending_payment") throw new Error("expected pending");
  expect((await paymentState(tools, upi.paasId, upi.orderId)).state).toBe("pending");
  expect((await paymentState(tools, upi.paasId, upi.orderId)).state).toBe("paid");
  expect((await viewCart(tools)).items).toEqual([]);
});

// ---------------------------------------------------------------- MCP client

test("tool results: structuredContent first, envelope fallback, failures throw Swiggy's message", () => {
  expect(toolData({ structuredContent: { a: 1 }, content: [{ type: "text", text: "Found 1" }] })).toEqual({ a: 1, message: "Found 1" });
  expect(toolData({ content: [{ type: "text", text: JSON.stringify({ success: true, data: { b: 2 }, message: "ok", lat: 1 }) }] })).toEqual({ lat: 1, b: 2, message: "ok" });
  expect(() => toolData({ isError: true, content: [{ type: "text", text: "Address not serviceable" }] })).toThrow("Address not serviceable");
  expect(() => toolData({ structuredContent: { success: false, error: { message: "Out of stock" } } })).toThrow("Out of stock");
});

function rpcServer(handler: (body: { id?: number; method: string; params?: { name: string; arguments: unknown } }, headers: Headers) => Response) {
  const seen: { method: string; tool?: string; session: string | null; auth: string | null }[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const headers = new Headers(init.headers);
    seen.push({ method: body.method, tool: body.params?.name, session: headers.get("mcp-session-id"), auth: headers.get("authorization") });
    return handler(body, headers);
  }) as unknown as typeof fetch;
  return { fetcher, seen };
}
const initReply = (body: { id?: number; method: string }, session?: string) => body.method === "initialize"
  ? Response.json({ jsonrpc: "2.0", id: body.id, result: {} }, { headers: session ? { "Mcp-Session-Id": session } : {} })
  : body.method === "notifications/initialized" ? new Response(null, { status: 202 }) : null;

test("MCP client initializes once, reads SSE replies, and re-initializes after an expired session, except for checkout", async () => {
  let session = "s1";
  const { fetcher, seen } = rpcServer((body, headers) => {
    const i = initReply(body, session);
    if (i) return i;
    if (headers.get("mcp-session-id") !== session) return new Response("gone", { status: 404 });
    const msg = JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { called: body.params!.name } } });
    return new Response(`event: message\ndata: ${msg}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  const mcp = new SwiggyMcp("https://mcp.test/im", "tok-a", fetcher);
  expect(await mcp.call("get_cart", {})).toEqual({ called: "get_cart" });
  expect(await mcp.call("get_addresses", {})).toEqual({ called: "get_addresses" });
  expect(seen.filter(s => s.method === "initialize")).toHaveLength(1);
  expect(seen.every(s => s.auth === "Bearer tok-a")).toBe(true);
  session = "s2";
  expect(await mcp.call("get_cart", {})).toEqual({ called: "get_cart" });
  expect(seen.filter(s => s.method === "initialize")).toHaveLength(2);
  session = "s3";
  await expect(mcp.call("checkout", {})).rejects.toMatchObject({ code: "upstream", status: 502 });
  expect(seen.filter(s => s.tool === "checkout")).toHaveLength(1);
});

test("MCP client maps auth, rate limit and server errors; -32001 on checkout is not proof it never ran", async () => {
  const reply = { current: (_b: { id?: number }) => new Response(null, { status: 401 }) };
  const { fetcher } = rpcServer((body) => initReply(body) ?? reply.current(body));
  const mcp = (t: string) => new SwiggyMcp("https://mcp.test/im", t, fetcher);
  await expect(mcp("t1").call("get_cart", {})).rejects.toBeInstanceOf(SwiggyAuthError);
  reply.current = (b) => Response.json({ jsonrpc: "2.0", id: b.id, error: { code: -32001, message: "expired" } });
  await expect(mcp("t2").call("get_cart", {})).rejects.toBeInstanceOf(SwiggyAuthError);
  await expect(mcp("t2").call("checkout", {})).rejects.toMatchObject({ code: "upstream", status: 502 });
  reply.current = () => new Response(null, { status: 429, headers: { "Retry-After": "7" } });
  await expect(mcp("t3").call("get_cart", {})).rejects.toMatchObject({ code: "rate_limited", message: expect.stringContaining("7 seconds") });
  reply.current = () => new Response("oops", { status: 503 });
  await expect(mcp("t4").call("checkout", {})).rejects.toMatchObject({ code: "upstream", status: 502 });
});

// ---------------------------------------------------------------- OAuth link

function useStore() {
  const store = new MemoryStore();
  setApp({ store, media: {} as MediaStore });
  return store;
}

function liveMode() {
  config.instamartMode = "live";
  config.instamartTokenKey = "test-sealing-key-0123456789";
}

/** A fake Swiggy auth server. */
function swiggyAuth(tokenReply: (body: Record<string, string>, n: number) => Response) {
  const posts: { url: string; body: Record<string, string> }[] = [];
  let n = 0;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/.well-known/oauth-authorization-server")) return Response.json({ authorization_endpoint: "https://mcp.swiggy.com/auth/authorize", token_endpoint: "https://mcp.swiggy.com/auth/token", registration_endpoint: "https://mcp.swiggy.com/auth/register" });
    const body = JSON.parse(String(init?.body ?? "{}"));
    posts.push({ url, body });
    if (url.endsWith("/auth/register")) return Response.json({ client_id: "cid-1" });
    if (url.endsWith("/auth/token")) return tokenReply(body, ++n);
    if (url.endsWith("/auth/logout")) return new Response(null, { status: 200 });
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  return posts;
}
const tokens = (n: number, expiresIn = 432000) => Response.json({ access_token: `acc-${n}`, refresh_token: `ref-${n}`, expires_in: expiresIn });

test("tokens are sealed at rest, bound to the account, and tampering is detected", () => {
  liveMode();
  const sealed = seal({ access: "acc", refresh: "ref", expiresAt: 1 }, "u1");
  expect(sealed).not.toContain("acc");
  expect(unseal(sealed, "u1")).toEqual({ access: "acc", refresh: "ref", expiresAt: 1 });
  expect(unseal(sealed, "u2")).toBeNull();
  const bytes = Buffer.from(sealed, "base64url");
  bytes[bytes.length - 1]! ^= 1;
  expect(unseal(bytes.toString("base64url"), "u1")).toBeNull();
});

test("live mode refuses to seal real tokens with the dev secret", () => {
  config.instamartMode = "live";
  config.instamartTokenKey = "dev-only-insecure-secret";
  expect(() => seal({ access: "a", refresh: null, expiresAt: 0 }, "u1")).toThrow(InstamartError);
  config.instamartMode = "demo";
  expect(() => seal({ access: "a", refresh: null, expiresAt: 0 }, "u1")).not.toThrow();
});

test("linking registers once (remembered across restarts), uses PKCE, and only the starting account can finish", async () => {
  liveMode();
  const store = useStore();
  const posts = swiggyAuth((_b, n) => tokens(n, n === 1 ? 30 : 432000));
  const first = new URL(await authorizeUrl("u1"));
  const second = new URL(await authorizeUrl("u2"));
  expect(posts.filter(p => p.url.endsWith("/auth/register"))).toHaveLength(1);
  expect(posts[0]!.body.redirect_uris as unknown).toEqual([`${config.publicBaseUrl}/v1/instamart/callback`]);
  expect(first.searchParams.get("code_challenge_method")).toBe("S256");
  expect(first.searchParams.get("client_id")).toBe("cid-1");
  expect(first.searchParams.get("state")).not.toBe(second.searchParams.get("state"));
  const state = first.searchParams.get("state")!;
  expect(await finishAuthorization("forged", "code", "u1")).toBe(false);
  // The attacker's link completed in someone else's account does nothing, and the state survives for its owner.
  expect(await finishAuthorization(state, "code-1", "victim")).toBe(false);
  expect(await store.getInstamartLink("victim")).toBeNull();
  expect(await finishAuthorization(state, "code-1", "u1")).toBe(true);
  expect(await finishAuthorization(state, "code-1", "u1")).toBe(false);
  const exchange = posts.find(p => p.body.grant_type === "authorization_code")!.body;
  const challenge = new Bun.CryptoHasher("sha256").update(exchange.code_verifier!).digest("base64url");
  expect(challenge).toBe(first.searchParams.get("code_challenge")!);
  expect(JSON.stringify(await store.getInstamartLink("u1"))).not.toContain("acc-1");

  // The first token expires within the refresh margin: the next use refreshes it and keeps the rotated refresh token.
  await toolsFor("u1");
  expect(posts.filter(p => p.body.grant_type === "refresh_token").map(p => p.body.refresh_token)).toEqual(["ref-1"]);
  expect(unseal((await store.getInstamartLink("u1"))!.sealed, "u1")).toMatchObject({ access: "acc-2", refresh: "ref-2" });
  await expect(toolsFor("u2")).rejects.toMatchObject({ code: "not_connected", status: 409 });

  // A restart forgets the in-memory id but finds the stored registration.
  resetInstamartLinks();
  await authorizeUrl("u3");
  expect(posts.filter(p => p.url.endsWith("/auth/register"))).toHaveLength(1);
});

test("a new connect replaces the account's earlier pending sign-in", async () => {
  liveMode();
  useStore();
  swiggyAuth((_b, n) => tokens(n));
  const old = new URL(await authorizeUrl("u1")).searchParams.get("state")!;
  const fresh = new URL(await authorizeUrl("u1")).searchParams.get("state")!;
  expect(await finishAuthorization(old, "c", "u1")).toBe(false);
  expect(await finishAuthorization(fresh, "c", "u1")).toBe(true);
});

test("refresh: concurrent uses refresh once; only a refused grant unlinks; outages and 429s do not", async () => {
  liveMode();
  const store = useStore();
  const put = (refresh = "r") => store.putInstamartLink("u1", { sealed: seal({ access: "old", refresh, expiresAt: 0 }, "u1"), connectedAt: "x" });
  await put();
  let reply = (n: number) => tokens(n);
  const posts = swiggyAuth((_b, n) => reply(n));
  await Promise.all([toolsFor("u1"), toolsFor("u1"), toolsFor("u1")]);
  expect(posts.filter(p => p.body.grant_type === "refresh_token")).toHaveLength(1);

  for (const outage of [new Response("{}", { status: 503 }), Response.json({ error: "slow_down" }, { status: 429 }), new Response("<html>", { status: 403 })]) {
    await put();
    reply = () => outage;
    await expect(toolsFor("u1")).rejects.toMatchObject({ code: "upstream" });
    expect(await store.getInstamartLink("u1")).not.toBeNull();
  }
  reply = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  await expect(toolsFor("u1")).rejects.toMatchObject({ code: "not_connected" });
  expect(await store.getInstamartLink("u1")).toBeNull();
});

test("disconnect revokes on Swiggy's side and a refresh in flight cannot bring the link back", async () => {
  liveMode();
  const store = useStore();
  await store.putInstamartLink("u1", { sealed: seal({ access: "old", refresh: "r", expiresAt: 0 }, "u1"), connectedAt: "x" });
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  const posts = swiggyAuth((_b, n) => tokens(n));
  const slow = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    if (String(input).endsWith("/auth/token")) await gate;
    return slow(input, init);
  }) as typeof fetch;
  const using = toolsFor("u1").catch(() => null);
  await new Promise(r => setTimeout(r, 10));
  const leaving = unlink("u1");
  release();
  await Promise.all([using, leaving]);
  expect(await store.getInstamartLink("u1")).toBeNull();
  expect(posts.some(p => p.url.endsWith("/auth/logout"))).toBe(true);
});

test("a token refused on checkout is refreshed but checkout is not sent again", async () => {
  liveMode();
  const store = useStore();
  await store.putInstamartLink("u1", { sealed: seal({ access: "acc-0", refresh: "r", expiresAt: Date.now() + 3_600_000 }, "u1"), connectedAt: "x" });
  const sent: string[] = [];
  swiggyAuth((_b, n) => tokens(n));
  const authServer = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/im")) return authServer(input, init);
    const body = JSON.parse(String(init?.body));
    const i = initReply(body, "s");
    if (i) return i;
    sent.push(body.params.name);
    return new Response(null, { status: 401 });
  }) as typeof fetch;
  const tools = await toolsFor("u1");
  await expect(tools.call("checkout", { addressId: "a1" })).rejects.toMatchObject({ code: "reconnect", status: 409 });
  expect(sent).toEqual(["checkout"]);
  await expect(tools.call("get_cart", {})).rejects.toMatchObject({ code: "reconnect" });
  expect(sent).toEqual(["checkout", "get_cart", "get_cart"]);
});

// ---------------------------------------------------------------- routes

function api() {
  const app = new Hono<{ Variables: { user: AuthUser | null } }>();
  app.use("*", async (c, next) => {
    const id = c.req.header("Authorization");
    c.set("user", id ? { userId: id } : null);
    await next();
  });
  registerInstamart(app);
  const call = (path: string, init: RequestInit & { user?: string } = {}) => app.request(path, {
    ...init, headers: { ...(init.user ? { Authorization: init.user } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  return call;
}
const post = (body: unknown, user = "cook") => ({ method: "POST", user, body: JSON.stringify(body) });

test("routes: Svaad sign-in is 401, Swiggy problems 409, full demo order, one checkout at a time", async () => {
  config.instamartMode = "demo";
  useStore();
  const call = api();
  expect(await (await call("/instamart/status")).json()).toEqual({ mode: "demo", connected: false });
  const anon = await call("/instamart/quote", { method: "POST", body: JSON.stringify({ missing: [{ en: "Paneer" }] }) });
  expect(anon.status).toBe(401);
  expect((await anon.json()).error.code).toBe("signed_out");
  const early = await call("/instamart/quote", post({ missing: [{ en: "Paneer" }] }));
  expect(early.status).toBe(409);
  expect((await early.json()).error.code).toBe("not_connected");
  expect(await (await call("/instamart/connect", post({}))).json()).toEqual({ authorizeUrl: null });
  expect((await call("/instamart/quote", post({ missing: [] }))).status).toBe(400);

  const q = await (await call("/instamart/quote", post({ missing: [{ en: "Paneer" }, { en: "Butter" }] }))).json();
  const items = cartItemsOf(q.lines, [0, 0]);
  const cart = await (await call("/instamart/cart", post({ addressId: q.address.id, items }))).json();
  expect(cart.items).toHaveLength(2);
  const order = { addressId: q.address.id, payment: cod, reviewedToPay: cart.toPay.value, reviewedItems: reviewedItemsOf(cart) };
  const [a, b] = await Promise.all([call("/instamart/checkout", post(order)), call("/instamart/checkout", post(order))]);
  const statuses = [a.status, b.status].sort();
  expect(statuses).toEqual([200, 409]);
  const busy = a.status === 409 ? a : b;
  expect((await busy.json()).error.code).toBe("checkout_busy");
  const ok = a.status === 200 ? a : b;
  expect(ok.headers.get("Cache-Control")).toBe("no-store");
  expect((await ok.json()).status).toBe("placed");
  // Right after an order, a second one waits out the cool-down.
  expect((await (await call("/instamart/checkout", post(order))).json()).error.code).toBe("checkout_busy");
  // Another account has its own pretend store and link.
  expect((await call("/instamart/cart", { user: "other" })).status).toBe(409);
  // Linking requests from a signed-in page are accepted in demo mode.
  expect((await call("/instamart/link", post({ state: "s".repeat(20), code: "c" }))).status).toBe(204);
});

test("finalize calls confirm_order once per payment, however often it is asked", async () => {
  config.instamartMode = "demo";
  useStore();
  const call = api();
  await call("/instamart/connect", post({}));
  const body = { paasId: "demo-paas-x", orderId: "DEMO-1" };
  const results = await Promise.all([1, 2, 3].map(() => Promise.resolve(call("/instamart/payment/finalize", post(body))).then(r => r.json() as Promise<{ state: string }>)));
  expect(results.every(r => r.state === results[0].state)).toBe(true);
  expect((await call("/instamart/payment/finalize", post({ paasId: "" }))).status).toBe(400);
});

test("callback page hands state and code only to Svaad's origins, and never finishes linking itself", async () => {
  liveMode();
  const store = useStore();
  swiggyAuth((_b, n) => tokens(n));
  const call = api();
  const state = new URL(await authorizeUrl("u1")).searchParams.get("state")!;
  const res = await call(`/instamart/callback?state=${state}&code=abc123`);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain(JSON.stringify({ type: "svaad-instamart", state, code: "abc123" }));
  expect(html).toContain(JSON.stringify(config.webOrigins[0]));
  expect(html).not.toContain(`"*"`);
  // Without an opener (a detached tab), the page passes them in the fragment to the web app's linked page.
  expect(html).toContain(`${config.webOrigins[0]}/instamart/linked#state=${state}&code=abc123`);
  expect(await store.getInstamartLink("u1")).toBeNull();
  expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");

  // Script injection through the code is refused.
  const evil = await call(`/instamart/callback?state=${state}&code=${encodeURIComponent("</script><script>alert(1)</script>")}`);
  expect(evil.status).toBe(400);
  expect(await evil.text()).not.toContain("alert(1)");

  // Another account cannot finish this link; the owner can.
  expect((await call("/instamart/link", post({ state, code: "abc123" }, "attacker"))).status).toBe(409);
  expect((await call("/instamart/link", post({ state, code: "abc123" }, "u1"))).status).toBe(204);
  expect(await store.getInstamartLink("u1")).not.toBeNull();

  // Swiggy's error drops the pending attempt.
  const other = new URL(await authorizeUrl("u2")).searchParams.get("state")!;
  expect((await call(`/instamart/callback?error=access_denied&state=${other}`)).status).toBe(400);
  expect((await call("/instamart/link", post({ state: other, code: "abc" }, "u2"))).status).toBe(409);
});
