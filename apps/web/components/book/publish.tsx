"use client";
/**
 * Publish a finished book: keep it private, share it by link with family,
 * or list it on the Svaad market at a whole-rupee price.
 */
import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, Check, Copy, Lock, Store, Users } from "lucide-react";
import type { Visibility } from "@svaad/contracts";
import { ApiError, client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { PAYOUT_SHARE, formatInr, type Book } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";

const PRICES = [29, 49, 79, 99];

export function Publish({ id }: { id: string }) {
  const { t } = useApp();
  const { data: book, loading, error, reload } = useLoad(() => client.book(id), [id]);
  if (loading && !book) return <div className="skeleton" style={{ height: 320, marginTop: 16 }} />;
  if (error && !book) return <div className="reader-missing" role="alert"><TopBar title={t("Publish", "प्रकाशित करें")} back="/shelf" /><h1 className="display h2">{t("Could not load this book", "यह किताब लोड नहीं हो सकी")}</h1><button className="btn secondary" onClick={reload}>{t("Try again", "फिर कोशिश करें")}</button></div>;
  if (!book || book.access !== "owner")
    return (
      <div className="reader-missing">
        <TopBar title={t("Publish", "प्रकाशित करें")} back="/shelf" />
        <h1 className="display h2">{t("Only the cook can publish this book", "यह किताब सिर्फ़ रसोइया प्रकाशित कर सकती हैं")}</h1>
        <ButtonLink href="/shelf" variant="secondary">
          {t("Go to my shelf", "मेरी किताबें देखें")}
        </ButtonLink>
      </div>
    );
  return <PublishForm book={book} />;
}

function PublishForm({ book }: { book: Book }) {
  const { t, b, lang, toast } = useApp();
  const [visibility, setVisibility] = useState<Visibility>(book.visibility);
  const [price, setPrice] = useState(book.price ?? 49);
  const [custom, setCustom] = useState(PRICES.includes(book.price) || !book.price ? "" : String(book.price));
  const desc = book.ledger.dish.description;
  const [en, setEn] = useState(desc?.en || "");
  const [hi, setHi] = useState(desc?.hi || "");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Book | null>(null);
  /** The guardrail turned the market text away: shown next to it, in both languages. */
  const [blocked, setBlocked] = useState<{ en: string; hi: string } | null>(null);

  const l = book.ledger;
  const pending =
    l.ingredients.filter((i) => i.quantity.provenance === "missing").length +
    l.openQuestions.filter((q) => q.status === "open" || q.status === "asked").length;
  const charge = visibility !== "private";
  const share = Math.round(price * PAYOUT_SHARE);

  async function submit() {
    setBusy(true);
    setBlocked(null);
    try {
      const next = await client.publish(book.id, {
        visibility,
        price,
        description: en || hi ? { en, hi } : undefined,
      });
      setDone(next);
    } catch (e) {
      if (e instanceof ApiError && e.code === "guardrail_blocked") setBlocked({ en: e.message, hi: e.hi || e.message });
      else toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    const link = window.location.origin + "/book/" + book.id;
    try {
      await navigator.clipboard.writeText(link);
      toast(t("Link copied", "लिंक कॉपी हो गया"), "ok");
    } catch {
      toast(link);
    }
  }

  if (done)
    return (
      <div className="publish-done">
        <TopBar title={t("Published", "प्रकाशित")} back={`/book/${book.id}`} />
        <span className="done-mark">
          <Check />
        </span>
        <h1 className="display h2">
          {done.visibility === "public"
            ? t("The book is on the Svaad market", "उनकी किताब Svaad बाज़ार में है")
            : done.visibility === "unlisted"
              ? t("Ready to share with family", "परिवार के साथ शेयर के लिए तैयार")
              : t("Kept private", "निजी रखी गई")}
        </h1>
        <p className="muted">
          {done.visibility === "private"
            ? t("Only you can open it.", "सिर्फ़ आप इसे खोल सकते हैं।")
            : done.price
              ? t(`Each copy sells for ${formatInr(done.price)}. The cook receives ${formatInr(Math.round(done.price * PAYOUT_SHARE))}.`, `हर प्रति ${formatInr(done.price)} की। उन्हें ${formatInr(Math.round(done.price * PAYOUT_SHARE))} मिलेंगे।`)
              : t("Anyone with the link can read it for free.", "लिंक वाला कोई भी इसे मुफ़्त पढ़ सकता है।")}
        </p>
        <div className="done-actions">
          {done.visibility !== "private" && (
            <Button variant="secondary" size="big" onClick={copy}>
              <Copy />
              {t("Copy the link", "लिंक कॉपी करें")}
            </Button>
          )}
          {done.visibility === "public" && (
            <ButtonLink href={`/market/${book.id}`} variant="secondary" size="big">
              <Store />
              {t("See it in the market", "बाज़ार में देखें")}
            </ButtonLink>
          )}
          <ButtonLink href={`/book/${book.id}`} size="big">
            {t("Open the book", "किताब खोलें")}
          </ButtonLink>
        </div>
      </div>
    );

  const options: { v: Visibility; icon: typeof Lock; title: string; body: string }[] = [
    { v: "private", icon: Lock, title: t("Only me", "सिर्फ़ मैं"), body: t("Stays on your shelf. Nobody else sees it.", "आपकी शेल्फ़ पर रहेगी। कोई और नहीं देखेगा।") },
    { v: "unlisted", icon: Users, title: t("Family link", "परिवार का लिंक"), body: t("Anyone with the link can access it. Paid books require a purchase. Not listed in the market.", "लिंक वाला इसे खोल सकता है। कीमत वाली किताब के लिए खरीदना होगा। बाज़ार में नहीं दिखेगी।") },
    { v: "public", icon: Store, title: t("Svaad market", "Svaad बाज़ार"), body: t("Listed for everyone. The cook is credited by name and earns from each copy.", "सबके लिए। रसोइए के नाम से, हर प्रति पर कमाई।") },
  ];

  return (
    <div className="publish">
      <TopBar title={t("Publish", "प्रकाशित करें")} back={`/book/${book.id}`} />
      <header className="publish-head">
        <Cover art={book.art} cover={book.cover} alt="" sizes="88px" />
        <div>
          <p className="label">{t("Publish this book", "यह किताब प्रकाशित करें")}</p>
          <h1 className="display h2">{b(l.dish.name)}</h1>
          <p className="muted">{b(book.cookName)}</p>
        </div>
      </header>

      {book.sample && (
        <div className="publish-warn">
          <AlertTriangle aria-hidden />
          <p>{t("Sample books are already in the market and cannot be changed.", "नमूना किताबें पहले से बाज़ार में हैं, इन्हें बदला नहीं जा सकता।")}</p>
        </div>
      )}
      {pending > 0 && (
        <div className="publish-warn">
          <AlertTriangle aria-hidden />
          <div>
            <p>
              {t(
                `Svaad still needs ${pending} ${pending === 1 ? "thing" : "things"} from the cook. Buyers will see those amounts as missing.`,
                `Svaad को अभी ${pending} बातें और चाहिए। खरीदने वालों को ये मात्राएँ बाकी दिखेंगी।`,
              )}
            </p>
            <Link href={`/review/${book.id}`} className="btn secondary">
              {t("Answer them first", "पहले जवाब दें")}
            </Link>
          </div>
        </div>
      )}

      <fieldset>
        <legend>{t("Who can open it", "कौन खोल सकता है")}</legend>
        <div className="vis-cards">
          {options.map(({ v, icon: Icon, title, body }) => (
            <label key={v} className="vis-card">
              <input type="radio" name="vis" value={v} checked={visibility === v} onChange={() => setVisibility(v)} />
              <span className="vis-icon">
                <Icon aria-hidden />
              </span>
              <strong>{title}</strong>
              <span className="muted">{body}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {charge && (
        <fieldset>
          <legend>{t("Price for one copy", "एक प्रति की कीमत")}</legend>
          <div className="price-row">
            <button type="button" className="chip" aria-pressed={price === 0} onClick={() => { setPrice(0); setCustom(""); }}>
              {t("Free", "मुफ़्त")}
            </button>
            {PRICES.map((p) => (
              <button key={p} type="button" className="chip num" aria-pressed={price === p && !custom} onClick={() => { setPrice(p); setCustom(""); }}>
                ₹{p}
              </button>
            ))}
            <label className="price-custom">
              <span aria-hidden>₹</span>
              <input
                inputMode="numeric"
                aria-label={t("Your own price in rupees", "अपनी कीमत, रुपये में")}
                placeholder={t("Other", "अन्य")}
                value={custom}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setCustom(v);
                  if (v) setPrice(parseInt(v, 10));
                }}
              />
            </label>
          </div>
          <div className="earn-preview" aria-live="polite">
            {price ? (
              <>
                <strong className="num">{formatInr(share, lang)}</strong>
                <span>{t("reaches the cook for every copy (80%)", "हर प्रति पर उन्हें मिलेंगे (80%)")}</span>
              </>
            ) : (
              <span>{t("Free books are read more and cooked more.", "मुफ़्त किताबें ज़्यादा पढ़ी और बनाई जाती हैं।")}</span>
            )}
          </div>
        </fieldset>
      )}

      {charge && (
        <fieldset>
          <legend>{t("A line for the market", "बाज़ार के लिए एक पंक्ति")}</legend>
          <div className="publish-desc">
            <label className="field">
              <span>English</span>
              <textarea className="input" lang="en" value={en} onChange={(e) => setEn(e.target.value)} />
            </label>
            <label className="field">
              <span>हिन्दी</span>
              <textarea className="input" lang="hi" value={hi} onChange={(e) => setHi(e.target.value)} />
            </label>
          </div>
        </fieldset>
      )}

      {blocked && (
        <div className="publish-warn" role="alert">
          <AlertTriangle aria-hidden />
          <p>{t(blocked.en, blocked.hi)}</p>
        </div>
      )}

      <Button size="big" block onClick={submit} disabled={busy || book.sample}>
        {busy
          ? t("Saving…", "सहेज रहे हैं…")
          : visibility === "private"
            ? t("Keep it private", "निजी रखें")
            : visibility === "unlisted"
              ? t("Create the family link", "परिवार का लिंक बनाएँ")
              : t("Put it on the market", "बाज़ार में रखें")}
      </Button>
      <p className="faint" style={{ margin: 0, fontSize: "0.9rem" }}>
        {t(
          "The cook owns the recipe. You can change who sees it or take it down at any time. Purchases in this demo are not real payments.",
          "विधि उन्हीं की है। कौन देखे, यह कभी भी बदल सकते हैं या हटा सकते हैं। इस डेमो में खरीदारी असली भुगतान नहीं है।",
        )}
      </p>
    </div>
  );
}
