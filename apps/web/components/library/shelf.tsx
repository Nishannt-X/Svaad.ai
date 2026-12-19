"use client";
/** The shelf: her finished books, drafts in progress and books she bought. */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { CookingPot, Mic, ShoppingBasket } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import type { Book } from "@/lib/model";
import { BookCard } from "@/components/ui/book-card";
import { ButtonLink } from "@/components/ui/button";
import { Plate } from "@/components/ui/plate";
import { TopBar } from "@/components/shell/app-shell";
import { DraftRow, FeedbackLink } from "./kitchen";

type Tab = "mine" | "drafts" | "bought";

export function Shelf() {
  return (
    <Suspense fallback={<div className="skeleton" style={{ height: 240, marginTop: 16 }} />}>
      <ShelfInner />
    </Suspense>
  );
}

function Empty({ plate, title, body, action }: { plate: string; title: string; body: string; action: React.ReactNode }) {
  return (
    <div className="empty">
      <Plate dish={plate} />
      <h2 className="display h3">{title}</h2>
      <p className="muted">{body}</p>
      {action}
    </div>
  );
}

function ShelfInner() {
  const { t, user, toast, b } = useApp();
  const params = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = raw === "drafts" || raw === "bought" ? raw : "mine";
  const uid = user?.id;
  const mine = useLoad(() => client.myBooks(), [uid]);
  const bought = useLoad(async () => {
    const ps = await client.purchases();
    const books = await Promise.all(ps.map((p) => client.book(p.bookId)));
    return books.filter((x): x is Book => !!x);
  }, [uid]);

  // A recording that just ended is still being written up: check back until it is done.
  const writing = (mine.data || []).some((x) => x.finishing);
  const { reload } = mine;
  useEffect(() => {
    if (!writing) return;
    const timer = setTimeout(reload, 4000);
    return () => clearTimeout(timer);
  }, [writing, mine.data, reload]);

  const finished = (mine.data || []).filter((x) => x.ledger.status !== "draft");
  const drafts = (mine.data || []).filter((x) => x.ledger.status === "draft");
  const counts: Record<Tab, number> = { mine: finished.length, drafts: drafts.length, bought: (bought.data || []).length };
  const labels: Record<Tab, string> = {
    mine: t("My books", "मेरी किताबें"),
    drafts: t("Drafts", "ड्राफ़्ट"),
    bought: t("Bought", "खरीदी हुई"),
  };
  const loading = tab === "bought" ? bought.loading && !bought.data : mine.loading && !mine.data;
  const selected = tab === "bought" ? bought : mine;

  async function remove(book: Book) {
    const name = b(book.ledger.dish.name) || t("this draft", "यह ड्राफ़्ट");
    if (!window.confirm(t(`Delete ${name}? This cannot be undone.`, `${name} हटाएँ? यह वापस नहीं आएगा।`))) return;
    try {
      await client.deleteBook(book.id);
      toast(t("Draft deleted", "ड्राफ़्ट हटा दिया"), "ok");
      mine.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  }

  return (
    <div className="shelf">
      <TopBar title={t("Shelf", "किताबें")} />
      <header className="shelf-head">
        <h1 className="display h1">{t("Shelf", "आपकी किताबें")}</h1>
      </header>
      <nav className="shelf-tabs" role="tablist" aria-label={t("Shelf sections", "शेल्फ़ के हिस्से")}>
        {(["mine", "drafts", "bought"] as Tab[]).map((k) => (
          <Link key={k} href={`/shelf?tab=${k}`} role="tab" aria-selected={tab === k} replace scroll={false}>
            {labels[k]}
            {(k === "bought" ? bought.data : mine.data) && <span className="count num">{counts[k]}</span>}
          </Link>
        ))}
      </nav>

      <section role="tabpanel" aria-label={labels[tab]}>
        {selected.error && selected.data && <p role="alert">{t("Could not refresh. Showing your last loaded books.", "ताज़ा जानकारी नहीं मिल सकी। पिछली लोड की हुई किताबें दिख रही हैं।")} <button className="btn quiet" onClick={selected.reload}>{t("Try again", "फिर कोशिश करें")}</button></p>}
        {loading ? (
          <div className="book-grid">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" style={{ aspectRatio: "4 / 3" }} />
            ))}
          </div>
        ) : selected.error && !selected.data ? (
          <div role="alert"><p>{t("Could not load your shelf. Your books may still be safe; please try again.", "आपकी शेल्फ़ लोड नहीं हो सकी। आपकी किताबें सुरक्षित हो सकती हैं; फिर कोशिश करें।")}</p><button className="btn secondary" onClick={selected.reload}>{t("Try again", "फिर कोशिश करें")}</button></div>
        ) : tab === "mine" ? (
          finished.length ? (
            <div className="book-grid four">
              {finished.map((x) => (
                <div className="bought-row" key={x.id}>
                  <BookCard book={x} href={`/book/${x.id}`} />
                  <FeedbackLink book={x} />
                </div>
              ))}
            </div>
          ) : (
            <Empty
              plate="plate:dal"
              title={t("No finished books yet", "अभी कोई किताब पूरी नहीं हुई")}
              body={t("Record one dish while you cook. Svaad turns it into a book in Hindi and English.", "पकाते हुए एक व्यंजन रिकॉर्ड कीजिए। Svaad उसे हिन्दी और अंग्रेज़ी की किताब बना देगा।")}
              action={
                <ButtonLink href="/record" size="big">
                  <Mic />
                  {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
                </ButtonLink>
              }
            />
          )
        ) : tab === "drafts" ? (
          drafts.length ? (
            <div className="draft-list">
              {drafts.map((d) => (
                <DraftRow key={d.id} book={d} onDelete={() => remove(d)} />
              ))}
            </div>
          ) : (
            <Empty
              plate="plate:khichdi"
              title={t("No drafts", "कोई ड्राफ़्ट नहीं")}
              body={t("A recording you stop halfway waits here until you finish it.", "बीच में रुकी रिकॉर्डिंग यहाँ इंतज़ार करती है।")}
              action={
                <ButtonLink href="/record" variant="secondary">
                  <Mic />
                  {t("Start recording", "रिकॉर्डिंग शुरू करें")}
                </ButtonLink>
              }
            />
          )
        ) : (bought.data || []).length ? (
          <div className="book-grid four">
            {(bought.data || []).map((x) => (
              <div key={x.id} className="bought-row">
                <BookCard book={x} href={`/book/${x.id}`} showPrice={false} />
                <ButtonLink href={`/guide/${x.id}`} variant="leaf">
                  <CookingPot />
                  {t("Cook along", "साथ में पकाएँ")}
                </ButtonLink>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            plate="plate:rasam"
            title={t("Nothing bought yet", "अभी कुछ नहीं खरीदा")}
            body={t("Books from other kitchens appear here, ready to cook along with.", "दूसरी रसोइयों की किताबें यहाँ आएँगी, साथ में पकाने के लिए।")}
            action={
              <ButtonLink href="/market" variant="secondary">
                <ShoppingBasket />
                {t("Browse the market", "बाज़ार देखें")}
              </ButtonLink>
            }
          />
        )}
      </section>
    </div>
  );
}
