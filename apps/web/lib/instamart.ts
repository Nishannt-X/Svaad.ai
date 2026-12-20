/**
 * Swiggy Instamart for the fridge screen: get the missing ingredients of a
 * recipe delivered. With the live service, every call goes through Svaad's
 * service (it holds the Swiggy link; the browser never sees Swiggy tokens).
 * Without a service, the demo store runs in the page. See docs/INSTAMART.md.
 */
import {
  InstamartCartView, InstamartCheckoutResult, InstamartError, InstamartPaymentState, InstamartQuote, InstamartStatus,
  checkout, finalizePayment, paymentState, quote, setCart, viewCart,
  type InstamartCartRequest, type InstamartCheckoutRequest, type InstamartErrorCode,
} from "@svaad/contracts/instamart";
import { demoInstamart } from "@svaad/contracts/instamart-demo";
import type { Bilingual } from "@svaad/contracts";
import { ApiError, request, serviceMode } from "./api";

export interface InstamartClient {
  status(): Promise<InstamartStatus>;
  /** Starts linking Swiggy. Returns the Swiggy sign-in page to open, or null when already linked (demo). */
  connect(): Promise<{ authorizeUrl: string | null }>;
  /**
   * Finishes linking with the state and code the Swiggy callback page posted
   * to this window ({type: "svaad-instamart", state, code}). Only the account
   * that started linking can finish it.
   */
  link(state: string, code: string): Promise<void>;
  disconnect(): Promise<void>;
  quote(missing: Bilingual[]): Promise<InstamartQuote>;
  cart(): Promise<InstamartCartView>;
  setCart(input: InstamartCartRequest): Promise<InstamartCartView>;
  checkout(input: InstamartCheckoutRequest): Promise<InstamartCheckoutResult>;
  /** One payment check; the service waits up to ~20 s for news. */
  payment(paasId: string, orderId: string | null, signal?: AbortSignal): Promise<InstamartPaymentState>;
  /** Call once when the payment window (maxPollMs) ends while still pending: Swiggy finishes or fails the order. */
  finalize(paasId: string, orderId: string): Promise<InstamartPaymentState>;
}

/**
 * Opens Instamart: the Instamart app when it is installed (Android and iOS
 * hand this link to the app), the website otherwise. Her cart is the same
 * Swiggy cart Svaad filled, so the items are waiting there. Not tested on
 * every phone yet: see docs/INSTAMART.md.
 */
export const INSTAMART_APP_URL = "https://www.swiggy.com/instamart";

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

const service: InstamartClient = {
  status: async () => InstamartStatus.parse(await request("/v1/instamart/status")),
  connect: async () => (await request<{ authorizeUrl: string | null }>("/v1/instamart/connect", json({}))),
  link: async (state, code) => void await request("/v1/instamart/link", json({ state, code })),
  disconnect: async () => void await request("/v1/instamart/connection", { method: "DELETE" }),
  quote: async (missing) => InstamartQuote.parse(await request("/v1/instamart/quote", json({ missing }))),
  cart: async () => InstamartCartView.parse(await request("/v1/instamart/cart")),
  setCart: async (input) => InstamartCartView.parse(await request("/v1/instamart/cart", json(input))),
  checkout: async (input) => InstamartCheckoutResult.parse(await request("/v1/instamart/checkout", json(input))),
  payment: async (paasId, orderId, signal) => InstamartPaymentState.parse(await request(
    `/v1/instamart/payment?${new URLSearchParams({ paasId, ...(orderId ? { orderId } : {}) })}`, { signal })),
  finalize: async (paasId, orderId) => InstamartPaymentState.parse(await request("/v1/instamart/payment/finalize", json({ paasId, orderId }))),
};

// One pretend store per page load.
let demoStore: ReturnType<typeof demoInstamart> | null = null;
let demoLinked = false;
const store = () => (demoStore ??= demoInstamart());

const demo: InstamartClient = {
  status: async () => ({ mode: "demo", connected: demoLinked }),
  connect: async () => {
    demoLinked = true;
    return { authorizeUrl: null };
  },
  link: async () => {
    demoLinked = true;
  },
  disconnect: async () => {
    demoLinked = false;
  },
  quote: (missing) => quote(store(), { missing }),
  cart: () => viewCart(store()),
  setCart: (input) => setCart(store(), input),
  checkout: (input) => checkout(store(), input),
  payment: async (paasId, orderId) => {
    // Let the demo "payment" take a moment, as a real one would.
    await new Promise(r => setTimeout(r, 1500));
    return paymentState(store(), paasId, orderId);
  },
  finalize: (paasId, orderId) => finalizePayment(store(), paasId, orderId),
};

export const instamart: InstamartClient = serviceMode ? service : demo;

/** The error code and message from either the service (ApiError) or the in-page demo (InstamartError). */
export function instamartProblem(e: unknown): { code: InstamartErrorCode | "network"; message: string; hi?: string } {
  if (e instanceof InstamartError) return { code: e.code, message: e.message };
  if (e instanceof ApiError) {
    if (e.status === 401) return { code: "signed_out", message: e.message, hi: e.hi };
    return { code: (e.code as InstamartErrorCode) || "upstream", message: e.message, hi: e.hi };
  }
  return { code: "network", message: "" };
}
