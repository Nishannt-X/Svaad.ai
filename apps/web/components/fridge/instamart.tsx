"use client";
/**
 * The "Get missing on Instamart" sheet on the fridge screen. One sheet walks
 * through: connect Swiggy → pick packs for the missing ingredients → add them
 * to her Instamart cart → review the bill and address → tap a payment method
 * (that tap is the order) → for UPI, pay on Swiggy's page while we poll.
 * Once her items are in the cart she can also finish in the Instamart app
 * instead (live mode only: the demo cart is not her real cart).
 *
 * Swiggy's checkout rules shape this screen: the items, the amount to pay and
 * the delivery address are on screen before any payment button can be tapped;
 * a changed cart is shown again before she pays; a failed or unclear checkout
 * is never retried for her.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, ExternalLink, Loader2, MapPin, Minus, Plus, ShoppingBasket, X } from "lucide-react";
import {
  MAX_MISSING, cartItemsOf, reviewedItemsOf,
  type InstamartCartView, type InstamartCheckoutResult, type InstamartLine, type InstamartPayment, type InstamartPaymentState, type InstamartQuote,
} from "@svaad/contracts/instamart";
import type { Bilingual } from "@svaad/contracts";
import { apiUrl, serviceMode } from "@/lib/api";
import { useApp } from "@/lib/app";
import { INSTAMART_APP_URL, instamart, instamartProblem } from "@/lib/instamart";
import { useModal } from "@/lib/use-modal";
import { Button } from "@/components/ui/button";

// ---------------------------------------------------------------- pure helpers (tested)

/** Her choice for one missing ingredient: whether to buy it, which pack, how many. */
export type Pick = { on: boolean; option: number; qty: number };

/** Every in-stock ingredient starts ticked with Swiggy's first pack, one of it. */
export function initialPicks(lines: InstamartLine[]): Pick[] {
  return lines.map(line => ({ on: line.options.length > 0, option: 0, qty: 1 }));
}

/** The most of one pack she can add: Swiggy's limit, never above 10. */
export function maxQty(line: InstamartLine, option: number): number {
  return Math.max(1, Math.min(line.options[option]?.maxQuantity ?? 10, 10));
}

/** The chosen option per line, null for lines she skipped or that have nothing in stock. */
export function chosenOf(lines: InstamartLine[], picks: Pick[]): (number | null)[] {
  return lines.map((line, i) => (picks[i]?.on && line.options[picks[i]!.option] ? picks[i]!.option : null));
}

/** Payment buttons to show: UPI apps on a phone, a UPI QR on a computer, then cash and Swiggy Money. */
export function payChoices(payments: InstamartCartView["payments"], phone: boolean): InstamartPayment[] {
  return [...(phone ? payments.mobile : payments.desktop), ...payments.other];
}

// ---------------------------------------------------------------- device

const PHONE_QUERY = "(pointer: coarse), (max-width: 640px)";
function subscribePhone(onChange: () => void) {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const usePhone = () => useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false);

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** How often to check whether she closed the Swiggy sign-in window, and how long to wait at most. */
const POPUP_CHECK_MS = 1000;
const CONNECT_WAIT_MS = 5 * 60_000;
const SWIGGY_CARE = "080-67466729";
/** How the /instamart/linked tab tells this sheet that Swiggy is connected. */
const LINK_CHANNEL = "svaad-instamart";
const LINKED_KEY = "svaad-instamart-linked";

// ---------------------------------------------------------------- sheet

type Step =
  | { name: "loading" }
  | { name: "signed_out" }
  | { name: "off"; message: string }
  | { name: "connect"; reconnect: boolean; waiting: boolean; link: string | null; failed: boolean; closed?: boolean }
  | { name: "linking" }
  | { name: "quoting" }
  | { name: "review" }
  | { name: "adding" }
  | { name: "other_address" }
  | { name: "bill"; notice: string }
  | { name: "placing"; label: string }
  | { name: "pending"; result: Extract<InstamartCheckoutResult, { status: "pending_payment" }>; label: string; finalizing?: boolean }
  | { name: "done"; message: string; orderIds: string[]; partial: boolean }
  | Stopped;

/**
 * A step that ends the flow with a message. advice adds "check your orders in
 * the Swiggy app"; openApp offers the Instamart app (live only); retry looks up
 * packs again (only safe before anything was ordered).
 */
type Stopped = { name: "stopped"; message: string; advice: boolean; backTo: "bill" | "review" | null; openApp?: boolean; retry?: boolean };

export function InstamartSheet({ dish, missing, onClose }: { dish: Bilingual; missing: Bilingual[]; onClose: () => void }) {
  const { b, lang, t, user } = useApp();
  const phone = usePhone();
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [problem, setProblem] = useState("");
  const [modeDemo, setModeDemo] = useState(!serviceMode);
  const [quote, setQuote] = useState<InstamartQuote | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [cart, setCart] = useState<InstamartCartView | null>(null);
  const alive = useRef(true);
  /** Aborts whatever is waiting: the Swiggy sign-in watch or the payment poll. */
  const waiting = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const firstStep = useRef(true);

  const asked = missing.slice(0, MAX_MISSING);
  const placing = step.name === "placing";
  const close = useCallback(() => { if (!placing) onClose(); }, [placing, onClose]);
  const dialog = useModal(true, close);
  const demo = modeDemo || !!quote?.demo || !!cart?.demo;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      waiting.current?.abort();
    };
  }, []);

  // Move focus to the new step so a screen reader hears it and Tab starts inside.
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    body.current?.focus({ preventScroll: true });
    body.current?.scrollTo?.({ top: 0 });
  }, [step.name]);

  /** The server's own words for a failure, in Hindi when it sent Hindi. */
  const said = useCallback((p: { message: string; hi?: string }) => (lang === "hi" && p.hi ? p.hi : p.message), [lang]);

  /** Turns a failure into the right step, or returns the message to show ("" when the step changed). */
  const explain = useCallback((e: unknown): string => {
    const p = instamartProblem(e);
    if (p.code === "signed_out") { setStep({ name: "signed_out" }); return ""; }
    if (p.code === "not_connected" || p.code === "reconnect") {
      setStep({ name: "connect", reconnect: p.code === "reconnect", waiting: false, link: null, failed: false });
      return "";
    }
    if (p.code === "off") { setStep({ name: "off", message: p.message }); return ""; }
    if (p.code === "rate_limited") return t("Swiggy is getting too many requests. Wait a minute and try again.", "Swiggy पर अभी बहुत अनुरोध हैं। एक मिनट रुककर फिर कोशिश करें।");
    if (p.code === "network") return t("Couldn’t reach Instamart. Check your internet and try again.", "Instamart से जुड़ नहीं पाए। इंटरनेट जाँचकर फिर कोशिश करें।");
    if (p.code === "no_address") return said(p) || t("Add a delivery address in the Swiggy app first.", "पहले Swiggy ऐप में डिलीवरी का पता जोड़ें।");
    return said(p) || t("Something went wrong with Instamart. Try again.", "Instamart में कुछ गड़बड़ हुई। फिर कोशिश करें।");
  }, [t, said]);

  const loadQuote = useCallback(async () => {
    setProblem("");
    setStep({ name: "quoting" });
    try {
      const q = await instamart.quote(missing.slice(0, MAX_MISSING));
      if (!alive.current) return;
      setQuote(q);
      setPicks(initialPicks(q.lines));
      setStep({ name: "review" });
    } catch (e) {
      if (!alive.current) return;
      const message = explain(e);
      if (message) { setProblem(message); setStep({ name: "stopped", message, advice: false, backTo: null, retry: true }); }
    }
  }, [explain, missing]);

  // Opening the sheet: check the Swiggy link, then look up packs.
  useEffect(() => {
    if (serviceMode && !user?.token) {
      const id = setTimeout(() => setStep({ name: "signed_out" }), 0);
      return () => clearTimeout(id);
    }
    let cancelled = false;
    (async () => {
      try {
        const s = await instamart.status();
        if (cancelled || !alive.current) return;
        setModeDemo(s.mode === "demo");
        if (s.mode === "off") setStep({ name: "off", message: "" });
        else if (!s.connected) setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: false });
        else void loadQuote();
      } catch (e) {
        if (cancelled || !alive.current) return;
        const message = explain(e);
        if (message) setStep({ name: "stopped", message, advice: false, backTo: null, retry: true });
      }
    })();
    return () => { cancelled = true; };
    // Runs once per opening; loadQuote and explain only change with the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------ connect

  /**
   * Waits for Swiggy sign-in to come back, by either route:
   * - the callback page posts {type: "svaad-instamart", state, code} to this
   *   window, and the sheet finishes linking on the service; or
   * - with no window to post to (phones, in-app browsers), the callback page
   *   opens /instamart/linked in a new tab, which links and then announces it
   *   on BroadcastChannel("svaad-instamart") or the "svaad-instamart-linked"
   *   storage key; the sheet then checks status and carries on.
   * The status endpoint alone never links her account. If she closes the
   * Swiggy window without finishing, the sheet offers to try again.
   */
  function watchSignIn(popup: Window | null) {
    waiting.current?.abort();
    const ctl = new AbortController();
    waiting.current = ctl;
    const allowed = new Set([window.location.origin]);
    try { if (apiUrl) allowed.add(new URL(apiUrl).origin); } catch { /* relative or empty API URL */ }
    let heard = false;
    let channel: BroadcastChannel | null = null;
    const stop = () => {
      if (!ctl.signal.aborted) ctl.abort();
    };
    const giveUp = (closed: boolean) => {
      if (ctl.signal.aborted || !alive.current) return;
      stop();
      setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: !closed, closed });
    };
    /** Another tab linked her account: confirm with the service, then go on to the packs. */
    const checkLinked = async () => {
      try {
        const s = await instamart.status();
        if (ctl.signal.aborted || !alive.current) return false;
        if (s.connected) {
          stop();
          void loadQuote();
          return true;
        }
      } catch { /* keep waiting */ }
      return false;
    };

    const onMessage = (event: MessageEvent) => {
      if (!allowed.has(event.origin) || ctl.signal.aborted) return;
      const data = event.data as { type?: unknown; ok?: unknown; state?: unknown; code?: unknown } | null;
      if (!data || data.type !== "svaad-instamart") return;
      heard = true;
      if (typeof data.state === "string" && typeof data.code === "string" && data.state && data.code) {
        stop();
        void finishLink(data.state, data.code);
      } else if (data.ok === false) {
        giveUp(false);
      }
    };
    const onLinkedTab = () => {
      if (ctl.signal.aborted) return;
      heard = true;
      void checkLinked();
    };
    const onStorage = (event: StorageEvent) => { if (event.key === LINKED_KEY) onLinkedTab(); };
    const onChannel = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === "svaad-instamart-linked") onLinkedTab();
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("storage", onStorage);
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(LINK_CHANNEL);
        channel.addEventListener("message", onChannel);
      }
    } catch { channel = null; }

    let ticks = 0;
    const watch = setInterval(() => {
      if (ctl.signal.aborted) return;
      if (++ticks * POPUP_CHECK_MS > CONNECT_WAIT_MS) { giveUp(false); return; }
      // The callback page may post and close at once: give its message a moment to arrive,
      // and ask the service once in case the sign-in finished in that window's own tab.
      if (popup?.closed && !heard) {
        heard = true;
        setTimeout(() => {
          if (ctl.signal.aborted) return;
          void checkLinked().then(linked => { if (!linked) giveUp(true); });
        }, 600);
      }
    }, POPUP_CHECK_MS);
    ctl.signal.addEventListener("abort", () => {
      clearInterval(watch);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("storage", onStorage);
      channel?.removeEventListener("message", onChannel);
      channel?.close();
    }, { once: true });
  }

  async function finishLink(state: string, code: string) {
    setProblem("");
    setStep({ name: "linking" });
    try {
      await instamart.link(state, code);
      const s = await instamart.status();
      if (!alive.current) return;
      if (s.connected) void loadQuote();
      else setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: true });
    } catch (e) {
      if (!alive.current) return;
      const p = instamartProblem(e);
      if (p.code === "not_connected" || p.code === "bad_request") {
        setProblem(t("Swiggy sign-in expired. Try again.", "Swiggy साइन-इन की समय-सीमा खत्म हो गई। फिर कोशिश करें।"));
        setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: false });
        return;
      }
      const message = explain(e);
      if (message) {
        setProblem(message);
        setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: false });
      }
    }
  }

  function connect() {
    // Open the popup inside the tap, before any await, or the browser blocks it.
    // Not in demo mode: there is no Swiggy page to show.
    const popup = modeDemo ? null : window.open("", "svaad-swiggy", "popup,width=480,height=720");
    setProblem("");
    setStep(s => (s.name === "connect" ? { ...s, waiting: true, failed: false } : s));
    (async () => {
      try {
        const { authorizeUrl } = await instamart.connect();
        if (!alive.current) { popup?.close(); return; }
        if (!authorizeUrl) {
          popup?.close();
          void loadQuote();
          return;
        }
        if (popup && !popup.closed) popup.location.href = authorizeUrl;
        const shown = popup && !popup.closed ? popup : null;
        setStep({ name: "connect", reconnect: false, waiting: true, link: shown ? null : authorizeUrl, failed: false });
        watchSignIn(shown);
      } catch (e) {
        popup?.close();
        if (!alive.current) return;
        const message = explain(e);
        if (message) {
          setProblem(message);
          setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: false });
        }
      }
    })();
  }

  function stopWaiting() {
    waiting.current?.abort();
    setStep({ name: "connect", reconnect: false, waiting: false, link: null, failed: false });
  }

  // ------------------------------------------------------------ cart

  async function addToCart() {
    if (!quote) return;
    const items = cartItemsOf(quote.lines, chosenOf(quote.lines, picks), picks.map(p => p.qty));
    if (!items.length) return;
    setProblem("");
    setStep({ name: "adding" });
    try {
      const view = await instamart.setCart({ addressId: quote.address.id, items });
      if (!alive.current) return;
      setCart(view);
      setStep({ name: "bill", notice: "" });
    } catch (e) {
      if (!alive.current) return;
      const code = instamartProblem(e).code;
      if (code === "cart_other_address") { setStep({ name: "other_address" }); return; }
      const message = explain(e);
      if (!message) return;
      if (code === "cart_unreadable") { setStep({ name: "stopped", message, advice: false, backTo: null, openApp: true }); return; }
      setProblem(message);
      setStep({ name: "review" });
    }
  }

  /** Reads her cart again (after a change) and shows the new bill. */
  async function reloadCart(notice: string) {
    setProblem("");
    setStep({ name: "adding" });
    try {
      const view = await instamart.cart();
      if (!alive.current) return;
      setCart(view);
      setStep({ name: "bill", notice });
    } catch (e) {
      if (!alive.current) return;
      const message = explain(e);
      if (message) setStep({ name: "stopped", message, advice: false, backTo: null, openApp: instamartProblem(e).code === "cart_unreadable" });
    }
  }

  // ------------------------------------------------------------ pay

  async function pay(method: InstamartPayment) {
    if (!cart || !quote || placing) return;
    const addressId = cart.address?.id ?? quote.address.id;
    const label = method.label;
    setProblem("");
    setStep({ name: "placing", label });
    try {
      // The exact bill and items on screen: if Swiggy's cart differs, nothing is ordered.
      const result = await instamart.checkout({
        addressId, payment: { kind: method.kind, id: method.id }, reviewedToPay: cart.toPay.value, reviewedItems: reviewedItemsOf(cart),
      });
      if (!alive.current) return;
      if (result.status === "placed") {
        setStep({ name: "done", message: result.message, orderIds: result.orderIds, partial: result.partial });
        return;
      }
      setStep({ name: "pending", result, label });
      void watchPayment(result, label);
    } catch (e) {
      if (!alive.current) return;
      const p = instamartProblem(e);
      if (p.code === "cart_changed") {
        void reloadCart(t("Your cart changed. Check the new total.", "आपकी कार्ट बदल गई है। नया कुल जाँच लें।"));
        return;
      }
      if (p.code === "signed_out" || p.code === "reconnect" || p.code === "not_connected" || p.code === "off") {
        explain(e);
        return;
      }
      // Never retried for her. An unclear failure may still have placed the order.
      if (p.code === "cart_unreadable") {
        setStep({ name: "stopped", message: said(p) || t("Finish this order in the Instamart app.", "यह ऑर्डर Instamart ऐप में पूरा करें।"), advice: false, backTo: null, openApp: true });
        return;
      }
      if (p.code === "checkout_busy") {
        setStep({ name: "stopped", message: said(p) || t("An order is already being placed. Check the Swiggy app.", "एक ऑर्डर पहले से हो रहा है। Swiggy ऐप देख लें।"), advice: false, backTo: null });
        return;
      }
      if (p.code === "checkout_unknown") {
        // The service already ends its message with "check your orders"; Swiggy's own words come first.
        const message = said(p);
        setStep({ name: "stopped", message: message || t("We could not confirm the order.", "ऑर्डर की पुष्टि नहीं हो पाई।"), advice: !message, backTo: null });
        return;
      }
      const unclear = p.code === "network" || p.code === "upstream" && !p.message;
      const message = unclear
        ? t("We could not confirm the order.", "ऑर्डर की पुष्टि नहीं हो पाई।")
        : said(p) || t("Instamart could not place the order.", "Instamart ऑर्डर नहीं कर पाया।");
      setStep({ name: "stopped", message, advice: unclear, backTo: unclear ? null : "review" });
    }
  }

  /** Shows a settled payment: success, or why it stopped. */
  function settle(state: InstamartPaymentState, orderId: string) {
    if (state.state === "paid") {
      setStep({ name: "done", message: state.message, orderIds: [state.orderId ?? orderId], partial: false });
    } else if (state.state === "unknown" || state.state === "pending") {
      setStep({ name: "stopped", message: state.message || t("Check the Swiggy app to see whether the order went through before paying again.", "दोबारा भुगतान करने से पहले Swiggy ऐप में देख लें कि ऑर्डर हुआ या नहीं।"), advice: false, backTo: null });
    } else {
      setStep({ name: "stopped", message: state.message, advice: state.state === "failed", backTo: state.state === "cart_changed" ? "bill" : null });
    }
  }

  /**
   * Polls Swiggy until the UPI payment settles or the sheet closes. When the
   * payment window (maxPollMs) ends still pending, asks Swiggy once to finish
   * after a fresh status check. Never confirm a pending or failed payment.
   */
  async function watchPayment(r: Extract<InstamartCheckoutResult, { status: "pending_payment" }>, label: string) {
    waiting.current?.abort();
    const ctl = new AbortController();
    waiting.current = ctl;
    const started = Date.now();
    let failures = 0;
    let shouldFinalize = false;
    while (!ctl.signal.aborted) {
      await sleep(r.pollMs, ctl.signal);
      if (ctl.signal.aborted || !alive.current) return;
      if (Date.now() - started >= r.maxPollMs) { shouldFinalize = true; break; }
      try {
        const s = await instamart.payment(r.paasId, r.orderId, ctl.signal);
        if (ctl.signal.aborted || !alive.current) return;
        failures = 0;
        if (s.state === "pending") continue;
        if (s.state === "needs_confirmation") { shouldFinalize = true; break; }
        ctl.abort();
        settle(s, r.orderId);
        return;
      } catch {
        if (ctl.signal.aborted || !alive.current) return;
        if (++failures >= 3) break;
      }
    }
    if (!alive.current || waiting.current !== ctl || ctl.signal.aborted) return;
    ctl.abort();
    if (shouldFinalize) {
      setStep({ name: "pending", result: r, label, finalizing: true });
      try {
        const s = await instamart.finalize(r.paasId, r.orderId);
        if (alive.current) settle(s, r.orderId);
        return;
      } catch {
        if (!alive.current) return;
      }
    }
    setStep({ name: "stopped", message: t("Still waiting. Check the Swiggy app before paying again.", "अभी भी इंतज़ार है। दोबारा भुगतान करने से पहले Swiggy ऐप देख लें।"), advice: false, backTo: null });
  }

  // ------------------------------------------------------------ render

  const statusText =
    step.name === "loading" ? t("Checking your Swiggy link…", "Swiggy कनेक्शन जाँच रहे हैं…")
    : step.name === "quoting" ? t("Finding packs on Instamart…", "Instamart पर पैकेट ढूँढ रहे हैं…")
    : step.name === "adding" ? t("Updating your Instamart cart…", "Instamart कार्ट अपडेट हो रही है…")
    : step.name === "placing" ? t("Placing your order…", "ऑर्डर हो रहा है…")
    : step.name === "pending" && step.finalizing ? t("Asking Swiggy to finish the order…", "Swiggy से ऑर्डर पूरा करने को कह रहे हैं…")
    : step.name === "pending" ? t("Waiting for your payment…", "भुगतान का इंतज़ार है…")
    : step.name === "linking" ? t("Finishing Swiggy sign-in…", "Swiggy साइन-इन पूरा हो रहा है…")
    : step.name === "connect" && step.waiting ? t("Waiting for Swiggy sign-in…", "Swiggy साइन-इन का इंतज़ार है…")
    : "";

  return (
    <div className="im-backdrop" onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={dialog} tabIndex={-1} className="im-sheet" role="dialog" aria-modal="true" aria-labelledby="im-title" aria-describedby="im-dish">
        <header className="im-head">
          <div>
            <h2 id="im-title" className="display h3"><ShoppingBasket aria-hidden />{t("Get missing items on Instamart", "कम पड़ी चीज़ें Instamart से मँगाएँ")}</h2>
            <p id="im-dish" className="muted">{t(`For ${b(dish)}`, `${b(dish)} के लिए`)}</p>
          </div>
          <Button variant="quiet" size="icon" aria-label={t("Close", "बंद करें")} onClick={close} disabled={placing}><X aria-hidden /></Button>
        </header>
        {demo && <p className="im-demo">{t("Demo store: simulated, no real order or payment", "डेमो स्टोर: यह सिर्फ़ नमूना है, कोई असली ऑर्डर या भुगतान नहीं होगा")}</p>}
        <p className="im-status" role="status" aria-live="polite">
          {statusText && <><Loader2 className="im-spin" aria-hidden />{statusText}</>}
        </p>

        <div ref={body} tabIndex={-1} className="im-body">
          {step.name === "signed_out" && (
            <>
              <p>{t("Sign in to Svaad to order on Instamart.", "Instamart पर ऑर्डर करने के लिए Svaad में लॉग इन करें।")}</p>
              <Link className="btn primary big block" href="/auth?next=/fridge">{t("Sign in", "लॉग इन करें")}</Link>
            </>
          )}

          {step.name === "off" && (
            <p>{step.message || t("Instamart ordering is not available right now.", "Instamart से ऑर्डर अभी उपलब्ध नहीं है।")}</p>
          )}

          {step.name === "connect" && (
            <>
              {step.reconnect && <p className="im-warn">{t("Your Swiggy link has expired. Connect again to continue.", "आपका Swiggy कनेक्शन खत्म हो गया है। आगे बढ़ने के लिए फिर से जोड़ें।")}</p>}
              <p>{t(
                "Svaad adds the missing items to your Swiggy Instamart cart. You sign in on Swiggy’s page; Svaad never sees your phone number or OTP.",
                "Svaad कम पड़ी चीज़ें आपकी Swiggy Instamart कार्ट में डालता है। आप Swiggy के पेज पर साइन इन करते हैं; Svaad आपका फ़ोन नंबर या OTP कभी नहीं देखता।",
              )}</p>
              {step.failed && <p className="im-warn" role="alert">{t("Swiggy sign-in didn’t finish. Try again.", "Swiggy साइन-इन पूरा नहीं हुआ। फिर कोशिश करें।")}</p>}
              {step.closed && <p className="im-warn" role="alert">{t("The Swiggy window closed before sign-in finished.", "साइन-इन पूरा होने से पहले Swiggy की विंडो बंद हो गई।")}</p>}
              {problem && <p className="im-warn" role="alert">{problem}</p>}
              {step.waiting ? (
                <>
                  {step.link ? (
                    // rel="opener": Swiggy's callback page posts the sign-in code back to this window.
                    <a className="btn primary big block" href={step.link} target="_blank" rel="opener">
                      <ExternalLink aria-hidden />{t("Open Swiggy sign-in", "Swiggy साइन-इन खोलें")}
                    </a>
                  ) : (
                    <p className="muted">{t("Finish signing in on the Swiggy window. This sheet continues by itself.", "Swiggy वाली विंडो में साइन इन पूरा करें। यह पन्ना अपने आप आगे बढ़ेगा।")}</p>
                  )}
                  <Button variant="secondary" block onClick={stopWaiting}>{t("Cancel", "रद्द करें")}</Button>
                </>
              ) : (
                <Button size="big" block onClick={connect}>
                  {step.failed || step.closed || problem ? t("Try again", "फिर कोशिश करें") : t("Connect Swiggy", "Swiggy जोड़ें")}
                </Button>
              )}
            </>
          )}

          {step.name === "review" && quote && (
            <Review quote={quote} picks={picks} setPicks={setPicks} asked={asked.length} total={missing.length}
              problem={problem} onAdd={() => void addToCart()} />
          )}

          {step.name === "other_address" && (
            <>
              <p className="im-warn">{t("Your cart uses another address. Review it in Instamart first. Your items are unchanged.", "कार्ट में दूसरा पता है। पहले Instamart में जाँच लें। सामान नहीं हटाया गया है।")}</p>
              <a className="btn primary big block" href={INSTAMART_APP_URL} target="_blank" rel="noopener">{t("Open Instamart", "Instamart खोलें")}</a>
              <Button variant="secondary" block onClick={() => setStep({ name: "review" })}>{t("Go back", "वापस जाएँ")}</Button>
            </>
          )}

          {(step.name === "bill" || step.name === "placing") && cart && quote && (
            <Bill cart={cart} quote={quote} phone={phone} demo={demo} notice={step.name === "bill" ? step.notice : ""}
              placing={step.name === "placing" ? step.label : null} onPay={m => void pay(m)} onBack={() => setStep({ name: "review" })} />
          )}

          {step.name === "pending" && (
            <>
              <p>{t(`Order ${step.result.orderId} is waiting for your ${step.label} payment.`, `ऑर्डर ${step.result.orderId} आपके ${step.label} भुगतान का इंतज़ार कर रहा है।`)}</p>
              {step.result.payUrl ? (
                <>
                  {/* On a phone this can be a upi: link that opens her UPI app. */}
                  <a className="btn primary big block" href={step.result.payUrl} target="_blank" rel="noopener">
                    <ExternalLink aria-hidden />
                    {/^upi:/i.test(step.result.payUrl) ? t("Open your UPI app to pay", "भुगतान के लिए UPI ऐप खोलें") : t("Open Swiggy payment page", "Swiggy का भुगतान पेज खोलें")}
                  </a>
                  <p className="muted">{t("Pay there, then come back. This sheet updates by itself.", "वहाँ भुगतान करें, फिर लौट आएँ। यह पन्ना अपने आप अपडेट होगा।")}</p>
                </>
              ) : demo || step.result.demo ? (
                <p className="im-demo-line">{t("Demo payment: no money moves", "डेमो भुगतान: कोई पैसा नहीं कटेगा")}</p>
              ) : (
                <>
                  <p>{t("Finish paying in the Swiggy app.", "भुगतान Swiggy ऐप में पूरा करें।")}</p>
                  <AppLink label={t("Open Instamart", "Instamart खोलें")} primary />
                  <p className="muted">{t("This sheet updates by itself once you have paid.", "भुगतान होते ही यह पन्ना अपने आप अपडेट होगा।")}</p>
                </>
              )}
            </>
          )}

          {step.name === "done" && (
            <div className="im-done">
              <p className="im-ok"><Check aria-hidden />{step.message}</p>
              {!!step.orderIds.length && <p>{t("Order", "ऑर्डर")} {step.orderIds.join(", ")}</p>}
              {step.partial && <p className="im-warn">{t("Some items could not be ordered. Check the Swiggy app.", "कुछ सामान ऑर्डर नहीं हो पाया। Swiggy ऐप देख लें।")}</p>}
              <p className="muted">{t("To cancel, call Swiggy customer care at", "रद्द करने के लिए Swiggy कस्टमर केयर को कॉल करें:")} <a href={`tel:${SWIGGY_CARE.replace(/\D/g, "")}`}>{SWIGGY_CARE}</a>{t(".", "")}</p>
              {!demo && <AppLink label={t("Track in Instamart app", "Instamart ऐप में ट्रैक करें")} />}
              <Button variant="leaf" size="big" block onClick={onClose}>{t("Done", "हो गया")}</Button>
            </div>
          )}

          {step.name === "stopped" && (
            <>
              <p className="im-warn" role="alert">{step.message}</p>
              {step.advice && <p>{t("Check your orders in the Swiggy app before trying again.", "दोबारा कोशिश करने से पहले Swiggy ऐप में अपने ऑर्डर देख लें।")}</p>}
              {step.openApp && !demo && <AppLink label={t("Open Instamart", "Instamart खोलें")} primary />}
              {step.backTo === "bill" && <Button block onClick={() => void reloadCart("")}>{t("Back to your cart", "कार्ट पर वापस जाएँ")}</Button>}
              {step.backTo === "review" && <Button variant="secondary" block onClick={() => setStep({ name: "review" })}>{t("Change items", "सामान बदलें")}</Button>}
              {step.retry && <Button variant="secondary" block onClick={() => void loadQuote()}>{t("Try again", "फिर कोशिश करें")}</Button>}
              <Button variant="quiet" block onClick={onClose}>{t("Close", "बंद करें")}</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- review

function Review({ quote, picks, setPicks, asked, total, problem, onAdd }: {
  quote: InstamartQuote; picks: Pick[]; setPicks: (p: Pick[]) => void; asked: number; total: number; problem: string; onAdd: () => void;
}) {
  const { b, t } = useApp();
  const count = chosenOf(quote.lines, picks).filter(c => c != null).length;
  const set = (i: number, next: Partial<Pick>) => setPicks(picks.map((p, j) => (j === i ? { ...p, ...next } : p)));
  return (
    <>
      <Address label={quote.address.label} line={quote.address.line} />
      {total > asked && <p className="muted">{t(`Showing the first ${asked} of ${total} missing items.`, `कम पड़ी ${total} चीज़ों में से पहली ${asked} दिखा रहे हैं।`)}</p>}
      <ul className="im-lines">
        {quote.lines.map((line, i) => {
          const pick = picks[i] ?? { on: false, option: 0, qty: 1 };
          const name = b(line.ingredient) || line.ingredient.en;
          if (!line.options.length) {
            return (
              <li key={i} className="im-line off">
                <span className="im-ing">{name}</span>
                <span className="faint">{t("Not available nearby", "आस-पास उपलब्ध नहीं")}</span>
              </li>
            );
          }
          const p = line.options[pick.option] ?? line.options[0]!;
          const max = maxQty(line, pick.option);
          return (
            <li key={i} className={pick.on ? "im-line" : "im-line off"}>
              <label className="im-ing">
                <input type="checkbox" checked={pick.on} onChange={() => set(i, { on: !pick.on })} />
                {name}
              </label>
              {pick.on && (
                <>
                  <Product name={p.name} brand={p.brand} pack={p.pack} price={p.price} mrp={p.mrp} imageUrl={p.imageUrl} />
                  {line.options.length > 1 && (
                    <div className="im-options" role="radiogroup" aria-label={t(`Packs for ${name}`, `${name} के पैकेट`)}>
                      {line.options.map((o, k) => (
                        <button key={o.spinId} type="button" role="radio" aria-checked={pick.option === k} className="chip"
                          onClick={() => set(i, { option: k, qty: Math.min(pick.qty, maxQty(line, k)) })}>
                          {o.brand} {o.pack} · ₹{o.price}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="im-qty" role="group" aria-label={t(`How many ${name}`, `${name} कितने`)}>
                    <Button variant="secondary" size="icon" aria-label={t("One less", "एक कम")} disabled={pick.qty <= 1} onClick={() => set(i, { qty: pick.qty - 1 })}><Minus aria-hidden /></Button>
                    <span aria-live="polite">{pick.qty}</span>
                    <Button variant="secondary" size="icon" aria-label={t("One more", "एक और")} disabled={pick.qty >= max} onClick={() => set(i, { qty: pick.qty + 1 })}><Plus aria-hidden /></Button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {problem && <p className="im-warn" role="alert">{problem}</p>}
      <div className="im-foot">
        <Button size="big" block disabled={!count} onClick={onAdd}>
          {count === 1 ? t("Add 1 item to Instamart cart", "1 चीज़ Instamart कार्ट में डालें") : t(`Add ${count} items to Instamart cart`, `${count} चीज़ें Instamart कार्ट में डालें`)}
        </Button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- bill

function Bill({ cart, quote, phone, demo, notice, placing, onPay, onBack }: {
  cart: InstamartCartView; quote: InstamartQuote; phone: boolean; demo: boolean; notice: string; placing: string | null;
  onPay: (m: InstamartPayment) => void; onBack: () => void;
}) {
  const { t } = useApp();
  const address = cart.address ?? quote.address;
  const methods = payChoices(cart.payments, phone);
  return (
    <>
      {notice && <p className="im-warn" role="alert">{notice}</p>}
      <Address label={address.label} line={address.line} />
      {cart.warnings.map((w, i) => <p key={i} className="im-warn">{w}</p>)}
      {!!cart.unavailable.length && <p className="im-warn">{t("Not added: ", "नहीं जुड़ा: ")}{cart.unavailable.join(", ")}</p>}
      <h3 className="im-sub">{t("Your Instamart cart", "आपकी Instamart कार्ट")}</h3>
      {cart.items.length ? (
        <ul className="im-cart">
          {cart.items.map(item => (
            <li key={item.spinId}>
              {/* eslint-disable-next-line @next/next/no-img-element -- Swiggy's CDN image, not ours to optimise */}
              {item.imageUrl ? <img src={item.imageUrl} alt="" width={44} height={44} /> : <span className="im-thumb" aria-hidden><ShoppingBasket /></span>}
              <span className="im-cart-name">
                {item.name}<span className="faint">{item.pack} × {item.quantity}</span>
                {!item.inStock && <span className="im-oos">{t("Out of stock", "स्टॉक में नहीं")}</span>}
              </span>
              <span className="im-price">
                {item.mrp > item.price && <s className="faint">₹{item.mrp}</s>} ₹{item.price}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{t("Your Instamart cart is empty.", "आपकी Instamart कार्ट खाली है।")}</p>}
      <p className="faint">{t("Items already in your Instamart cart stay there.", "Instamart कार्ट में पहले से रखा सामान वहीं रहेगा।")}</p>
      <dl className="im-bill">
        {cart.bill.map((row, i) => (
          <div key={i}><dt>{row.label}</dt><dd>{row.value}</dd></div>
        ))}
        <div className="im-topay"><dt>{cart.toPay.label}</dt><dd>{cart.toPay.value}</dd></div>
      </dl>
      {!!cart.items.length && (
        <div className="im-pay">
          <p className="im-sub">{t("Choose how to pay. Tapping places the order.", "भुगतान का तरीका चुनें। दबाते ही ऑर्डर हो जाएगा।")}</p>
          {methods.length ? methods.map((m, i) => (
            <Button key={m.kind + m.id} variant={i === 0 ? "primary" : "secondary"} size="big" block disabled={!!placing} onClick={() => onPay(m)}>
              {placing === m.label ? <Loader2 className="im-spin" aria-hidden /> : null}
              {t(`Pay ${cart.toPay.value} · ${m.label}`, `${cart.toPay.value} चुकाएँ · ${m.label}`)}
            </Button>
          )) : <p className="muted">{t("Swiggy offered no payment method for this cart. Finish the order in the Swiggy app.", "Swiggy ने इस कार्ट के लिए भुगतान का कोई तरीका नहीं दिया। ऑर्डर Swiggy ऐप में पूरा करें।")}</p>}
          {demo ? (
            <p className="faint">{t("In the live app this opens Instamart with these items in the cart.", "असली ऐप में यहाँ से Instamart खुलता है, इन्हीं चीज़ों के साथ कार्ट में।")}</p>
          ) : (
            <div className="im-app">
              <p className="faint">{t("Your items are already in your Instamart cart.", "आपकी चीज़ें Instamart कार्ट में पहुँच चुकी हैं।")}</p>
              <AppLink label={t("Finish in Instamart app", "Instamart ऐप में पूरा करें")} disabled={!!placing} />
            </div>
          )}
          <Button variant="quiet" block disabled={!!placing} onClick={onBack}>{t("Change items", "सामान बदलें")}</Button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- bits

/** Opens Instamart (the app when installed, else the website), where her Swiggy cart already holds these items. */
function AppLink({ label, primary = false, disabled = false }: { label: string; primary?: boolean; disabled?: boolean }) {
  return (
    <a className={`btn ${primary ? "primary" : "secondary"} big block`} href={INSTAMART_APP_URL} target="_blank" rel="noopener"
      aria-disabled={disabled || undefined} onClick={e => { if (disabled) e.preventDefault(); }}>
      <ExternalLink aria-hidden />{label}
    </a>
  );
}

function Address({ label, line }: { label: string; line: string }) {
  const { t } = useApp();
  return (
    <p className="im-address">
      <MapPin aria-hidden />
      <span>{t("Delivering to", "डिलीवरी:")} <strong>{label || t("your address", "आपका पता")}</strong>{line && <> · {line}</>}</span>
    </p>
  );
}

function Product({ name, brand, pack, price, mrp, imageUrl }: { name: string; brand: string; pack: string; price: number; mrp: number; imageUrl: string | null }) {
  return (
    <div className="im-product">
      {/* eslint-disable-next-line @next/next/no-img-element -- Swiggy's CDN image, not ours to optimise */}
      {imageUrl ? <img src={imageUrl} alt="" width={56} height={56} /> : <span className="im-thumb" aria-hidden><ShoppingBasket /></span>}
      <span>
        <strong>{name}</strong>
        <span className="faint">{[brand, pack].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="im-price">
        {mrp > price && <s className="faint">₹{mrp}</s>} ₹{price}
      </span>
    </div>
  );
}
