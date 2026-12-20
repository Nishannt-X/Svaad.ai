"use client";
/**
 * The recipe book reader. Phones turn one page at a time (swipe, arrows or
 * keys); wide screens open a two-page spread. Pages flip in 3D unless the
 * reader prefers reduced motion, in which case they crossfade. Printing
 * lays every page out as its own A5 sheet.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CookingPot,
  Download,
  Loader2,
  PencilLine,
  Send,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad, useReducedMotion } from "@/lib/app";
import { pick, type Book } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { useNutrition } from "@/components/health/nutrition";
import { buildPages, Leaf, RecipeSheet, type PageSpec } from "./pages";
import { useModal } from "@/lib/use-modal";

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWide(m.matches);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

/** Page indexes shown together: one per view on phones, spreads on desktop. */
function viewsFor(count: number, wide: boolean): number[][] {
  if (!wide) return Array.from({ length: count }, (_, i) => [i]);
  const views: number[][] = [[-1, 0]];
  for (let i = 1; i < count; i += 2) views.push([i, i + 1 < count ? i + 1 : -1]);
  return views;
}

type Turn = { from: number; to: number; dir: 1 | -1 };

export function BookReader({ id }: { id: string }) {
  const { t, b } = useApp();
  const { data: book, loading, error } = useLoad(() => client.book(id), [id]);
  const nutrition = useNutrition(id, book?.unlocked ? book.ledger.version : null);
  if (loading && !book)
    return (
      <div className="reader-loading" role="status" aria-label={t("Opening the book", "किताब खुल रही है")}>
        <div className="skeleton" />
      </div>
    );
  if (error || !book)
    return (
      <div className="reader-missing">
        <TopBar title={t("Book", "किताब")} />
        <h1 className="display h2">{t("This book is not on your shelf", "यह किताब आपकी शेल्फ़ पर नहीं है")}</h1>
        <p className="muted">
          {error ||
            t(
              "It may be private, or it was recorded on another device.",
              "हो सकता है यह निजी हो, या किसी और फ़ोन पर रिकॉर्ड हुई हो।",
            )}
        </p>
        <ButtonLink href="/shelf" variant="secondary">
          {t("Go to my shelf", "मेरी किताबें देखें")}
        </ButtonLink>
      </div>
    );
  return <Reader book={nutrition ? { ...book, nutrition } : book} title={b(book.ledger.dish.name) || t("Recipe without a name yet", "अभी बिना नाम की रेसिपी")} />;
}

function Reader({ book, title }: { book: Book; title: string }) {
  const { t, lang, toast } = useApp();
  const wide = useWide();
  const reduce = useReducedMotion();
  const pages = useMemo(() => buildPages(book), [book]);
  const views = useMemo(() => viewsFor(pages.length, wide), [pages.length, wide]);
  const [view, setView] = useState(0);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [pdf, setPdf] = useState<{ state: "pending" | "ready" | "error"; url?: string; error?: string } | null>(null);
  const pdfRequest = useRef(0);
  const closePdf = () => { pdfRequest.current++; setPdf(null); };
  const pdfModal = useModal(!!pdf, closePdf);
  const owner = book.access === "owner";

  // Keep the same page in view when the layout switches between phone and spread.
  const firstPage = useRef(0);
  useEffect(() => {
    const target = views.findIndex((v) => v.includes(firstPage.current));
    setView(target < 0 ? 0 : target);
    setTurn(null);
  }, [views]);
  const current = useMemo(() => views[Math.min(view, views.length - 1)] || [0], [views, view]);
  useEffect(() => {
    firstPage.current = current.find((p) => p >= 0) ?? 0;
  }, [current]);

  const go = useCallback(
    (to: number) => {
      if (to < 0 || to >= views.length || (to === view && !turn)) return;
      if (turn) {
        setTurn(null);
        setView(to);
        return;
      }
      if (reduce) {
        setView(to);
        return;
      }
      setTurn({ from: view, to, dir: to > view ? 1 : -1 });
    },
    [turn, views.length, view, reduce],
  );
  const move = useCallback((delta: 1 | -1) => go((turn?.to ?? view) + delta), [go, turn, view]);
  const jumpToPage = useCallback(
    (page: number) => go(views.findIndex((v) => v.includes(page))),
    [go, views],
  );
  const finishTurn = useCallback(() => {
    setTurn((x) => {
      if (x) setView(x.to);
      return null;
    });
  }, []);
  useEffect(() => {
    if (!turn) return;
    const t = setTimeout(finishTurn, 900);
    return () => clearTimeout(t);
  }, [turn, finishTurn]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select")) return;
      if (!book.unlocked && e.key === "ArrowRight") move(1);
      if (!book.unlocked && e.key === "ArrowLeft") move(-1);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [move, book.unlocked]);

  const swipe = useRef<{ x: number; y: number } | null>(null);

  async function download() {
    if (book.unlocked) {
      window.print();
      return;
    }
    const request = ++pdfRequest.current;
    setPdf({ state: "pending" });
    try {
      const url = await client.pdf(book.id);
      if (request !== pdfRequest.current) return;
      if (!url) {
        setPdf(null);
        // Let the dialog close before the print sheet opens.
        setTimeout(() => window.print(), 60);
        return;
      }
      setPdf({ state: "ready", url });
    } catch (e) {
      if (request !== pdfRequest.current) return;
      setPdf({ state: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  async function share() {
    const url = window.location.href;
    const text = t(`${title}, a family recipe on Svaad`, `${title}, Svaad पर एक घर की विधि`);
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast(t("Link copied", "लिंक कॉपी हो गया"), "ok");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast(t("Could not share the link", "लिंक शेयर नहीं हो सका"), "error");
    }
  }

  const pageNo = current.filter((p) => p >= 0).map((p) => p + 1);
  const back = owner ? "/shelf" : book.access === "buyer" ? "/shelf?tab=bought" : `/market/${book.id}`;
  const renderLeaf = (i: number) => (
    <Leaf key={i} spec={i >= 0 ? pages[i] : undefined} index={i} book={book} pages={pages} onJump={jumpToPage} />
  );

  return (
    <div className="reader">
      <TopBar
        title={title}
        back={back}
        actions={
          <>
            {owner && book.visibility === "private" ? <Link className="btn quiet icon" href={`/publish/${book.id}`} aria-label={t("Choose who can open this private book", "चुनें यह निजी किताब कौन खोल सकता है")}><Share2 /></Link> : <button className="btn quiet icon" onClick={share} aria-label={t("Share", "शेयर करें")}>
              <Share2 />
            </button>}
            {book.unlocked && (
              <button className="btn quiet icon" onClick={download} aria-label={t("Download PDF", "PDF डाउनलोड करें")}>
                <Download />
              </button>
            )}
          </>
        }
      />

      {book.unlocked ? <RecipeSheet book={book} /> : <div
        className={"stage" + (wide ? " spread" : " single")}
        onPointerDown={(e) => (swipe.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const s = swipe.current;
          swipe.current = null;
          if (!s) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - s.y)) move(dx < 0 ? 1 : -1);
        }}
        aria-roledescription={t("book", "किताब")}
      >
        <Stage views={views} view={view} turn={turn} wide={wide} renderLeaf={renderLeaf} onDone={finishTurn} />
      </div>}

      {!book.unlocked && <nav className="pager no-print" aria-label={t("Pages", "पन्ने")}>
        <button
          className="btn secondary icon"
          onClick={() => move(-1)}
          disabled={(turn?.to ?? view) === 0}
          aria-label={t("Previous page", "पिछला पन्ना")}
        >
          <ChevronLeft />
        </button>
        <div className="pager-mid">
          <span className="num" aria-live="polite">
            {t("Page", "पन्ना")} {pageNo.join("–")} / {pages.length}
          </span>
          <span className="pager-track" aria-hidden>
            <span style={{ width: `${((pageNo.at(-1) || 1) / pages.length) * 100}%` }} />
          </span>
        </div>
        <button
          className="btn secondary icon"
          onClick={() => move(1)}
          disabled={(turn?.to ?? view) >= views.length - 1}
          aria-label={t("Next page", "अगला पन्ना")}
        >
          <ChevronRight />
        </button>
      </nav>}

      <div className="reader-actions no-print">
        {book.unlocked ? (
          <ButtonLink href={`/guide/${book.id}`} variant="leaf" size="big">
            <CookingPot />
            {t("Cook along", "साथ में पकाएँ")}
          </ButtonLink>
        ) : (
          <ButtonLink href={`/market/${book.id}/checkout`} size="big">
            {t("Buy this book", "यह किताब खरीदें")}
          </ButtonLink>
        )}
        {book.unlocked && (
          <Button variant="secondary" size="big" onClick={download}>
            <Download />
            PDF
          </Button>
        )}
        {book.unlocked && (owner || book.sample) && (
          <ButtonLink href={`/understood/${book.id}`} variant="secondary" size="big">
            <Sparkles />
            {t("How it was made", "कैसे बनी")}
          </ButtonLink>
        )}
        {owner && !book.sample && (
          <>
            <ButtonLink href={`/review/${book.id}`} variant="secondary" size="big">
              <PencilLine />
              {t("Edit", "बदलें")}
            </ButtonLink>
            <ButtonLink href={`/publish/${book.id}`} variant="secondary" size="big">
              <Send />
              {book.visibility === "private" ? t("Publish", "प्रकाशित करें") : t("Sharing", "शेयरिंग")}
            </ButtonLink>
          </>
        )}
      </div>

      {/* Every page, laid out for print only. */}
      {!book.unlocked && <div className="print-book" aria-hidden>
        {pages.map((p, i) => (
          <Leaf key={i} spec={p} index={i} book={book} pages={pages} />
        ))}
      </div>}

      {pdf && (
        <div ref={pdfModal} tabIndex={-1} className="pdf-dialog no-print" role="dialog" aria-modal="true" aria-labelledby="pdf-title">
          <div className="pdf-card">
              <button className="btn quiet icon pdf-close" onClick={closePdf} aria-label={t("Close", "बंद करें")}>
                <X />
              </button>
            {pdf.state === "pending" && (
              <>
                <Loader2 className="pdf-spin" aria-hidden />
                <h2 id="pdf-title" className="display h3">
                  {t("Preparing your book", "आपकी किताब तैयार हो रही है")}
                </h2>
                <p className="muted">
                  {t(
                    "Svaad is setting every page in Hindi and English. This takes a few seconds.",
                    "Svaad हर पन्ना हिन्दी और अंग्रेज़ी में सजा रहा है। कुछ सेकंड लगेंगे।",
                  )}
                </p>
              </>
            )}
            {pdf.state === "ready" && (
              <>
                <h2 id="pdf-title" className="display h3">
                  {t("Your book is ready", "आपकी किताब तैयार है")}
                </h2>
                <p className="muted">{t("An A5 PDF you can print, keep or send.", "A5 PDF, जिसे छाप सकें, रख सकें या भेज सकें।")}</p>
                <a className="btn primary big block" href={pdf.url} target="_blank" rel="noopener noreferrer" download>
                  <Download />
                  {t("Open the PDF", "PDF खोलें")}
                </a>
              </>
            )}
            {pdf.state === "error" && (
              <>
                <h2 id="pdf-title" className="display h3">
                  {t("The PDF did not finish", "PDF पूरी नहीं बनी")}
                </h2>
                <p className="muted">{pdf.error}</p>
                <div className="pdf-row">
                  <Button onClick={download}>{t("Try again", "फिर कोशिश करें")}</Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPdf(null);
                      setTimeout(() => window.print(), 60);
                    }}
                  >
                    {t("Print from the browser", "ब्राउज़र से छापें")}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {book.sample && (
        <p className="reader-sample no-print faint">
          {t(
            "Sample book from the Svaad archive. The cook and the story are fictional.",
            "Svaad संग्रह की नमूना किताब। रसोइया और कहानी काल्पनिक हैं।",
          )}{" "}
          <Link href={`/cooks/${book.cookId}`} className="underline">
            {t(`More from ${pick(book.cookName, "en")}`, `${pick(book.cookName, "hi")} की और विधियाँ`)}
          </Link>
        </p>
      )}
    </div>
  );
}

/** The visible page(s) plus, during a turn, the leaf that flips. */
function Stage({
  views,
  view,
  turn,
  wide,
  renderLeaf,
  onDone,
}: {
  views: number[][];
  view: number;
  turn: Turn | null;
  wide: boolean;
  renderLeaf: (i: number) => React.ReactNode;
  onDone: () => void;
}) {
  const v = views[Math.min(view, views.length - 1)] || [0];
  if (!turn) {
    return (
      <div className="pages" key={"v" + view}>
        {v.map((p, k) => (
          <div className="slot" key={k}>
            {renderLeaf(p)}
          </div>
        ))}
      </div>
    );
  }
  const from = views[turn.from];
  const to = views[turn.to];
  if (!wide) {
    // One page: forward peels the old page away; back lays the new one down.
    const under = turn.dir === 1 ? to[0] : from[0];
    const flipping = turn.dir === 1 ? from[0] : to[0];
    return (
      <div className="pages">
        <div className="slot">{renderLeaf(under)}</div>
        <div className={"turner single " + (turn.dir === 1 ? "fwd" : "back")} onAnimationEnd={(e) => e.target === e.currentTarget && onDone()}>
          <div className="face front">{renderLeaf(flipping)}</div>
          <div className="face rear" />
        </div>
      </div>
    );
  }
  // Spread: the turning leaf carries one page on each side, around the spine.
  const [fl, fr] = from;
  const [tl, tr] = to;
  if (turn.dir === 1)
    return (
      <div className="pages">
        <div className="slot">{renderLeaf(fl)}</div>
        <div className="slot">{renderLeaf(tr)}</div>
        <div className="turner right fwd" onAnimationEnd={(e) => e.target === e.currentTarget && onDone()}>
          <div className="face front">{renderLeaf(fr)}</div>
          <div className="face rear">{renderLeaf(tl)}</div>
        </div>
      </div>
    );
  return (
    <div className="pages">
      <div className="slot">{renderLeaf(tl)}</div>
      <div className="slot">{renderLeaf(fr)}</div>
      <div className="turner left back" onAnimationEnd={(e) => e.target === e.currentTarget && onDone()}>
        <div className="face front">{renderLeaf(fl)}</div>
        <div className="face rear">{renderLeaf(tr)}</div>
      </div>
    </div>
  );
}

export type { PageSpec };
