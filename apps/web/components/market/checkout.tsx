"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
import { useEffect, useState } from "react";
import { CreditCard, Play, Smartphone } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { formatInr, PAYOUT_SHARE } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";

export function Checkout({ id }: { id: string }) {
  const { t, b, user, lang, toast } = useApp();
  const book = useLoad(() => client.book(id), [id, user?.id]);
  const [method, setMethod] = useState<"upi" | "card">("upi");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const x = book.data;

  useEffect(() => {
    // Already bought: go straight to the receipt.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (x?.access === "buyer") setDone(true);
  }, [x?.access]);

  if (book.loading && !x) return <div className="skeleton" style={{ height: 320 }} />;
  if (!x) return <p className="muted">{t("This book is not here", "यह किताब यहाँ नहीं है")}</p>;
  const title = b(x.ledger.dish.name);
  const cookFirst = b(x.cookName).split(" ")[0];
  const back = `/market/${id}`;

  if (!user)
    return (
      <div className="checkout narrow">
        <TopBar title={t("Checkout", "भुगतान")} back={back} />
        <h1 className="display h2">{t("Sign in to keep this book", "यह किताब रखने के लिए लॉग इन करें")}</h1>
        <p className="muted">
          {t("Your shelf keeps every book you buy, on any device you sign in from.", "आपकी खरीदी हर किताब आपकी शेल्फ़ पर रहती है।")}
        </p>
        <ButtonLink href={`/auth?next=${encodeURIComponent(back + "/checkout")}`} size="big" block>
          {t("Sign in or create an account", "लॉग इन करें या खाता बनाएँ")}
        </ButtonLink>
      </div>
    );

  if (x.access === "owner")
    return (
      <div className="checkout narrow">
        <TopBar title={t("Checkout", "भुगतान")} back={back} />
        <h1 className="display h2">{t("This is your own book", "यह आपकी अपनी किताब है")}</h1>
        <ButtonLink href={`/book/${id}`}>{t("Open the book", "किताब खोलें")}</ButtonLink>
      </div>
    );

  if (done)
    return (
      <div className="checkout narrow success" role="status">
        <TopBar title={t("On your shelf", "आपकी शेल्फ़ पर")} back={back} />
        <svg className="check-draw" viewBox="0 0 64 64" aria-hidden>
          <circle cx="32" cy="32" r="29" />
          <path d="M19 33l9 9 17-19" />
        </svg>
        <h1 className="display h2">{t(`${title} is yours`, `${title} अब आपकी है`)}</h1>
        <p className="muted">
          {x.price
            ? t(
                `${formatInr(Math.round(x.price * PAYOUT_SHARE))} goes to ${cookFirst}. This was a demo purchase; no money moved.`,
                `${formatInr(Math.round(x.price * PAYOUT_SHARE))} ${cookFirst} को जाते हैं। यह डेमो खरीद थी, कोई पैसा नहीं कटा।`,
              )
            : t("Free books stay on your shelf too.", "मुफ़्त किताबें भी आपकी शेल्फ़ पर रहती हैं।")}
        </p>
        <div className="checkout-actions">
          <ButtonLink href={`/book/${id}`} size="big" block>
            <BookOpen />
            {t("Open the book", "किताब खोलें")}
          </ButtonLink>
          <ButtonLink href={`/guide/${id}`} variant="leaf" size="big" block>
            <Play />
            {t("Cook along now", "अभी साथ में बनाएँ")}
          </ButtonLink>
        </div>
      </div>
    );

  const pay = async () => {
    setBusy(true);
    try {
      await client.buy(id);
      setDone(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="checkout narrow">
      <TopBar title={t("Checkout", "भुगतान")} back={back} />
      <h1 className="display h2">{t("Keep this book", "यह किताब रखें")}</h1>
      <div className="card order">
        <Cover art={x.art} cover={x.cover} className="order-thumb" sizes="96px" />
        <div>
          <p className="order-title display">{title}</p>
          <p className="muted">{b(x.cookName)}</p>
        </div>
        <p className="order-price num">{formatInr(x.price, lang)}</p>
      </div>
      {x.price > 0 && (
        <dl className="order-split">
          <div>
            <dt>{t(`To ${cookFirst}`, `${cookFirst} को`)}</dt>
            <dd className="num">{formatInr(Math.round(x.price * PAYOUT_SHARE))}</dd>
          </div>
          <div>
            <dt>{t("To keep Svaad running", "Svaad चलाने के लिए")}</dt>
            <dd className="num">{formatInr(x.price - Math.round(x.price * PAYOUT_SHARE))}</dd>
          </div>
        </dl>
      )}
      {x.price > 0 && (
        <fieldset className="pay-methods">
          <legend className="label">{t("Pay with", "भुगतान का तरीका")}</legend>
          {(
            [
              ["upi", Smartphone, "UPI", "UPI"],
              ["card", CreditCard, "Card", "कार्ड"],
            ] as const
          ).map(([v, Icon, en, hi]) => (
            <label key={v} className="pay-method" data-checked={method === v}>
              <input type="radio" name="pay" value={v} checked={method === v} onChange={() => setMethod(v)} />
              <Icon aria-hidden />
              {t(en, hi)}
            </label>
          ))}
        </fieldset>
      )}
      <p className="demo-note">
        {t("Demo purchase: no money moves and no payment details are asked for.", "डेमो खरीद: कोई पैसा नहीं कटता और भुगतान की जानकारी नहीं माँगी जाती।")}
      </p>
      <Button size="big" block onClick={pay} disabled={busy}>
        {busy
          ? t("Adding…", "जोड़ रहे हैं…")
          : x.price
            ? t(`Pay ${formatInr(x.price)} (demo)`, `${formatInr(x.price)} दें (डेमो)`)
            : t("Add to my shelf", "मेरी किताबों में जोड़ें")}
      </Button>
    </div>
  );
}
