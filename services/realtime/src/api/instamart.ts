/**
 * /v1/instamart/*: order a fridge match's missing ingredients on Swiggy
 * Instamart (docs/INSTAMART.md). Everything but the OAuth callback needs a
 * Svaad sign-in. Swiggy tokens stay on the server.
 */
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  InstamartCartRequest, InstamartCheckoutRequest, InstamartError, InstamartFinalizeRequest, InstamartLinkRequest, InstamartQuoteRequest,
  checkout, finalizePayment, paymentState, quote, setCart, viewCart, type InstamartPaymentState,
} from "@svaad/contracts/instamart";
import type { AuthUser } from "../auth";
import { config } from "../config";
import { dropPending, finishAuthorization, linkStatus, startLink, toolsFor, unlink } from "../instamart/link";

type Env = { Variables: { user: AuthUser | null } };

const limit = bodyLimit({ maxSize: 20_000, onError: c => c.json({ error: { code: "too_large", message: "Request too large." } }, 413) });

/** Per process: at most `max` calls per account per `windowMs`. */
function rateLimit(max: number, windowMs: number) {
  const seen = new Map<string, number[]>();
  return (userId: string) => {
    const now = Date.now();
    const recent = (seen.get(userId) ?? []).filter(t => now - t < windowMs);
    if (recent.length >= max) return false;
    seen.set(userId, [...recent, now]);
    if (seen.size > 5000) seen.delete(seen.keys().next().value!);
    return true;
  };
}
// Keeps one account from hammering Swiggy's search, or its sign-in page.
const allowQuote = rateLimit(40, 3_600_000);
const allowConnect = rateLimit(10, 600_000);

/**
 * One checkout at a time per account, and a short pause after one (two tabs
 * or a double tap must not place two orders; Swiggy's duplicate check is not
 * a guarantee). Single process, like the OAuth state.
 */
const checkouts = new Map<string, number>();
const CHECKOUT_COOLDOWN = 8_000;
function claimCheckout(userId: string) {
  const until = checkouts.get(userId);
  if (until !== undefined && (until === Infinity || until > Date.now())) return false;
  checkouts.set(userId, Infinity);
  if (checkouts.size > 5000) for (const [k, v] of checkouts) if (v !== Infinity && v < Date.now()) checkouts.delete(k);
  return true;
}

/** confirm_order at the end of the payment window, once per payment. */
const finalized = new Map<string, Promise<InstamartPaymentState>>();

function fail(c: Context<Env>, e: unknown) {
  if (e instanceof InstamartError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
  // Provider errors can carry payloads: keep them out of logs and responses.
  console.error("instamart_error", e instanceof Error ? e.name : typeof e);
  return c.json({ error: { code: "upstream", message: "Instamart is not responding. Try again shortly." } }, 502);
}

function signedIn(c: Context<Env>) {
  const user = c.get("user");
  // 401 lets the browser renew its Svaad sign-in; Swiggy problems are never 401.
  if (!user) throw new InstamartError("signed_out", "Sign in to Svaad first.", 401);
  return user.userId;
}

async function body(c: Context<Env>) {
  return c.req.json().catch(() => null);
}

/** Origins allowed to receive the sign-in code: the web app, and this service (one domain serving both). */
function codeOrigins() {
  const out = new Set(config.webOrigins);
  try { out.add(new URL(config.publicBaseUrl).origin); } catch { /* not a URL */ }
  return [...out].filter(o => /^https?:\/\/[^/]+$/.test(o));
}

// A code or state outside this alphabet is refused, so nothing from the URL can break out of the script.
const SAFE = /^[A-Za-z0-9._~-]{1,2000}$/;

/**
 * Swiggy's sign-in page returns here. This page does not finish the link: it
 * hands state and code to the Svaad window that opened it (only on Svaad's own
 * origins), and that window, signed in, sends them to POST /instamart/link.
 * When nothing opened it (a detached tab, some phones and in-app browsers), it
 * passes them in the URL fragment to the web app's /instamart/linked page,
 * which does the same and tells the Svaad tab. Either way only the account
 * that started linking can finish it.
 */
const page = (handoff: { state: string; code: string } | null) => {
  const ok = !!handoff;
  const msg = JSON.stringify(handoff ? { type: "svaad-instamart", ...handoff } : { type: "svaad-instamart", ok: false }).replace(/</g, "\\u003c");
  const origins = JSON.stringify(codeOrigins()).replace(/</g, "\\u003c");
  const web = config.webOrigins.find(o => /^https?:\/\/[^/]+$/.test(o));
  const linked = JSON.stringify(handoff && web ? `${web}/instamart/linked#${new URLSearchParams(handoff)}` : null).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Svaad · Swiggy</title>
<style>body{font:17px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fbf7f0;color:#2b1d12;padding:16px;box-sizing:border-box;text-align:center}</style></head>
<body><main><h1 id="t">${ok ? "Finishing in Svaad…" : "Swiggy is not connected"}</h1>
<p id="p">${ok ? "Go back to Svaad. This window closes by itself." : "Go back to Svaad and try again."}</p>
<p lang="hi">${ok ? "Svaad पर लौटें। यह विंडो अपने आप बंद हो जाएगी।" : "Svaad पर लौटकर फिर कोशिश करें।"}</p></main>
<script>(function(){var m=${msg},o=${origins},sent=false;
try{if(window.opener){for(var i=0;i<o.length;i++){window.opener.postMessage(m,o[i]);}sent=true;}}catch(e){}
if(${ok}&&!sent){var to=${linked};if(to){location.replace(to);return;}document.getElementById("t").textContent="Open Svaad and connect again";document.getElementById("p").textContent="This page lost its link to Svaad, so the sign-in could not finish.";return;}
setTimeout(function(){try{window.close()}catch(e){}},${ok ? 1200 : 4000});})();</script>
</body></html>`;
};

export function registerInstamart(api: Hono<Env>) {
  api.get("/instamart/status", async c => {
    c.header("Cache-Control", "no-store");
    try {
      return c.json(await linkStatus(c.get("user")?.userId ?? null));
    } catch (e) {
      return fail(c, e);
    }
  });

  api.post("/instamart/connect", limit, async c => {
    try {
      const userId = signedIn(c);
      if (!allowConnect(userId)) throw new InstamartError("rate_limited", "Too many tries. Wait a few minutes and connect again.", 429);
      return c.json({ authorizeUrl: await startLink(userId) });
    } catch (e) {
      return fail(c, e);
    }
  });

  api.delete("/instamart/connection", async c => {
    try {
      await unlink(signedIn(c));
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });

  // Swiggy's sign-in page sends the browser here, with no Svaad token. It
  // only hands the code to the opener; linking finishes at POST /instamart/link.
  api.get("/instamart/callback", c => {
    const state = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? "";
    const ok = SAFE.test(state) && SAFE.test(code) && !c.req.query("error");
    // Swiggy reported a failed or cancelled sign-in: forget that attempt.
    if (c.req.query("error") && SAFE.test(state)) dropPending(state);
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
    return c.html(page(ok ? { state, code } : null), ok ? 200 : 400);
  });

  api.post("/instamart/link", limit, async c => {
    try {
      const userId = signedIn(c);
      const input = InstamartLinkRequest.safeParse(await body(c));
      if (!input.success) throw new InstamartError("bad_request", "Swiggy sign-in did not finish. Try again.", 400);
      if (config.instamartMode === "demo") return c.body(null, 204);
      if (!(await finishAuthorization(input.data.state, input.data.code, userId)))
        throw new InstamartError("not_connected", "Swiggy sign-in expired or was started elsewhere. Connect again.", 409);
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });

  api.post("/instamart/quote", limit, async c => {
    try {
      const userId = signedIn(c);
      const input = InstamartQuoteRequest.safeParse(await body(c));
      if (!input.success) throw new InstamartError("bad_request", "Send 1 to 12 ingredients.", 400);
      if (!allowQuote(userId)) throw new InstamartError("rate_limited", "Too many searches. Try again in a while.", 429);
      c.header("Cache-Control", "no-store");
      return c.json(await quote(await toolsFor(userId), input.data));
    } catch (e) {
      return fail(c, e);
    }
  });

  api.get("/instamart/cart", async c => {
    try {
      c.header("Cache-Control", "no-store");
      return c.json(await viewCart(await toolsFor(signedIn(c))));
    } catch (e) {
      return fail(c, e);
    }
  });

  api.post("/instamart/cart", limit, async c => {
    try {
      const userId = signedIn(c);
      const input = InstamartCartRequest.safeParse(await body(c));
      if (!input.success) throw new InstamartError("bad_request", "Send the items to add.", 400);
      c.header("Cache-Control", "no-store");
      return c.json(await setCart(await toolsFor(userId), input.data));
    } catch (e) {
      return fail(c, e);
    }
  });

  api.post("/instamart/checkout", limit, async c => {
    try {
      const userId = signedIn(c);
      const input = InstamartCheckoutRequest.safeParse(await body(c));
      if (!input.success) throw new InstamartError("bad_request", "Choose how to pay.", 400);
      c.header("Cache-Control", "no-store");
      if (!claimCheckout(userId)) throw new InstamartError("checkout_busy", "An order is already being placed. Check the Swiggy app before trying again.", 409);
      try {
        return c.json(await checkout(await toolsFor(userId), input.data));
      } finally {
        checkouts.set(userId, Date.now() + CHECKOUT_COOLDOWN);
      }
    } catch (e) {
      return fail(c, e);
    }
  });

  api.post("/instamart/payment/finalize", limit, async c => {
    try {
      const userId = signedIn(c);
      const input = InstamartFinalizeRequest.safeParse(await body(c));
      if (!input.success) throw new InstamartError("bad_request", "Missing payment id.", 400);
      const key = JSON.stringify([userId, input.data.paasId, input.data.orderId]);
      let job = finalized.get(key);
      if (!job) {
        job = toolsFor(userId).then(tools => finalizePayment(tools, input.data.paasId, input.data.orderId));
        finalized.set(key, job);
        job.then(result => { if (result.state === "pending") finalized.delete(key); }, () => finalized.delete(key));
        if (finalized.size > 5000) finalized.delete(finalized.keys().next().value!);
      }
      c.header("Cache-Control", "no-store");
      return c.json(await job);
    } catch (e) {
      return fail(c, e);
    }
  });

  api.get("/instamart/payment", async c => {
    try {
      const userId = signedIn(c);
      const paasId = c.req.query("paasId") ?? "";
      const orderId = c.req.query("orderId") ?? null;
      if (!paasId || paasId.length > 200 || (orderId && orderId.length > 200)) throw new InstamartError("bad_request", "Missing payment id.", 400);
      c.header("Cache-Control", "no-store");
      return c.json(await paymentState(await toolsFor(userId), paasId, orderId));
    } catch (e) {
      return fail(c, e);
    }
  });
}
