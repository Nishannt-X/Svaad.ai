"use client";
import { plateFor } from "@/lib/art";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * Kitchen home: the first screen after sign-in. One big way to start
 * recording, then whatever she left unfinished, her books and books to cook.
 */
import Image from "next/image";
import Link from "next/link";
import { useMemo } from "react";
import { Camera, CircleHelp, CookingPot, Mic, Sparkles } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import type { Book } from "@/lib/model";
import { BookCard } from "@/components/ui/book-card";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";
import { startTour } from "@/components/tour/tour";

/** Things Svaad still needs: missing amounts plus open questions. */
export function needsCount(book: Book) {
  const l = book.ledger;
  const missing = l.ingredients.filter((i) => i.quantity.provenance === "missing");
  const ids = new Set(missing.map((i) => i.id));
  const open = l.openQuestions.filter(
    (q) => (q.status === "open" || q.status === "asked") && !(q.refId && ids.has(q.refId)),
  );
  return missing.length + open.length;
}

function FeedbackLink({ book }: { book: Book }) {
  const { t, user } = useApp();
  const { data } = useLoad(async () => {
    if (book.access !== "owner" || (!book.listingId && book.visibility === "private")) return null;
    return client.feedbackDigest(book.id);
  }, [book.id, book.access, book.listingId, book.visibility, user?.id]);
  if (!data?.total) return null;
  const n = data.openCount;
  return (
    <ButtonLink href={`/review/${book.id}#feedback`} variant="secondary">
      {n ? t(`${n} new question${n === 1 ? "" : "s"} from cooks`, `बनाने वालों के ${n} नए सवाल`) :
        t("See feedback", "राय देखें")}
    </ButtonLink>
  );
}

export function DraftRow({ book, onDelete }: { book: Book; onDelete?: () => void }) {
  const { t, b } = useApp();
  const n = needsCount(book);
  const name = b(book.ledger.dish.name) || t("Recipe without a name yet", "अभी बिना नाम की रेसिपी");
  return (
    <article className="draft">
      <Cover art={book.art || plateFor(book.ledger.dish.name, book.ledger.dish.category)} cover={book.cover} alt="" sizes="72px" />
      <div>
        <h3 className="display">{name}</h3>
        <p className="muted">
          {t(`${book.ledger.ingredients.length} ingredients, ${book.ledger.steps.length} steps`, `${book.ledger.ingredients.length} सामग्री, ${book.ledger.steps.length} चरण`)}
        </p>
        <p className={"draft-needs" + (n && !book.finishing ? "" : " done")}>
          {book.finishing
            ? t("Svaad is writing it up…", "Svaad इसे लिख रहा है…")
            : n
            ? t(`Svaad still needs ${n} ${n === 1 ? "thing" : "things"}`, `Svaad को ${n} बातें और चाहिए`)
            : t("Ready to become a book", "किताब बनने के लिए तैयार")}
        </p>
      </div>
      <div className="draft-actions">
        <FeedbackLink book={book} />
        <ButtonLink href={`/review/${book.id}`} variant={n ? "primary" : "leaf"}>
          {n ? t("Continue", "आगे बढ़ें") : t("Review", "देखें")}
        </ButtonLink>
        {!n && (
          <ButtonLink href={`/book/${book.id}`} variant="secondary">
            {t("Open book", "किताब खोलें")}
          </ButtonLink>
        )}
        {onDelete && (
          <Button variant="quiet" onClick={onDelete}>
            {t("Delete", "हटाएँ")}
          </Button>
        )}
      </div>
    </article>
  );
}

function greeting(hour: number, t: (en: string, hi: string) => string) {
  if (hour < 12) return t("Good morning", "सुप्रभात");
  if (hour < 17) return t("Good afternoon", "नमस्ते");
  return t("Good evening", "शुभ संध्या");
}

export function KitchenHome() {
  const { t, user, ready } = useApp();
  const uid = user?.id;
  const mine = useLoad(() => client.myBooks(), [uid]);
  const bought = useLoad(async () => {
    const ps = await client.purchases();
    const books = await Promise.all(ps.map((p) => client.book(p.bookId)));
    return books.filter((x): x is Book => !!x);
  }, [uid]);
  const picks = useLoad(() => client.listings({ sort: "popular" }), [uid]);

  const drafts = (mine.data || []).filter((x) => x.ledger.status === "draft");
  const books = (mine.data || []).filter((x) => x.ledger.status !== "draft");
  const owned = useMemo(() => new Set([...(mine.data || []), ...(bought.data || [])].map((x) => x.id)), [mine.data, bought.data]);
  const market = (picks.data || []).filter((x) => !owned.has(x.id)).slice(0, 4);

  const first = user?.name?.split(" ")[0];
  const hour = new Date().getHours();
  const title =
    user?.role === "family" && user.elderName
      ? t(`Recording for ${user.elderName}`, `${user.elderName} के लिए रिकॉर्डिंग`)
      : user?.role === "learner"
        ? t("What would you like to cook today?", "आज क्या बनाना सीखेंगे?")
        : first
          ? t(`${first} ji, what's cooking today?`, `${first} जी, आज क्या बन रहा है?`)
          : t("What's cooking today?", "आज क्या बन रहा है?");

  return (
    <div className="kitchen">
      <header className="kitchen-greet">
        <p className="label">{ready ? greeting(hour, t) : " "}</p>
        <h1 className="display h1">{title}</h1>
      </header>

      <section className="record-hero" aria-labelledby="record-title">
        <div className="record-hero-art">
          <Image src="/art/kitchen.webp" alt="" fill priority sizes="(max-width: 900px) 100vw, 860px" />
        </div>
        <div className="record-hero-body">
          <h2 id="record-title" className="display h2">
            {user?.role === "family"
              ? t("Put the phone near the stove and let them talk", "फ़ोन चूल्हे के पास रखिए, उन्हें बोलने दीजिए")
              : t("Cook as you always do. Svaad writes it down.", "जैसे हमेशा बनाती हैं, वैसे बनाइए। Svaad लिख लेगा।")}
          </h2>
          <p>
            {t(
              "Speak in Hindi, Hinglish or English. Svaad asks only what is missing and asks to see the pan when it matters.",
              "हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलिए। Svaad सिर्फ़ वही पूछेगा जो छूट गया, और ज़रूरत हो तो कड़ाही दिखाने को कहेगा।",
            )}
          </p>
          <ButtonLink href="/record" size="big" data-tour="kitchen-record">
            <Mic />
            {t("Start recording", "रिकॉर्डिंग शुरू करें")}
          </ButtonLink>
          <ul className="record-hero-steps">
            <li>
              <Mic aria-hidden />
              {t("No typing", "टाइपिंग नहीं")}
            </li>
            <li>
              <Camera aria-hidden />
              {t("Camera only when you allow", "कैमरा सिर्फ़ आपकी इजाज़त से")}
            </li>
            <li>
              <BookOpen aria-hidden />
              {t("A bilingual book at the end", "आख़िर में दो भाषाओं की किताब")}
            </li>
          </ul>
        </div>
      </section>

      {!user && (
        <div className="guest-note">
          <p>
            {t(
              "You can record without an account. Sign up to keep the book, share it with family or sell it.",
              "बिना खाते के भी रिकॉर्ड कर सकते हैं। किताब रखने, परिवार को भेजने या बेचने के लिए खाता बनाइए।",
            )}
          </p>
          <ButtonLink href="/auth?next=/kitchen" variant="secondary">
            {t("Create an account", "खाता बनाएँ")}
          </ButtonLink>
        </div>
      )}

      {drafts.length > 0 && (
        <section aria-labelledby="drafts-title">
          <div className="section-head">
            <h2 id="drafts-title" className="display h3">{t("Pick up where you left off", "जहाँ छोड़ा था, वहीं से")}</h2>
            <Link href="/shelf?tab=drafts">{t("All drafts", "सभी ड्राफ़्ट")}</Link>
          </div>
          <div className="draft-list">
            {drafts.slice(0, 4).map((d) => (
              <DraftRow key={d.id} book={d} />
            ))}
          </div>
        </section>
      )}

      {books.length > 0 && (
        <section aria-labelledby="mine-title">
          <div className="section-head">
            <h2 id="mine-title" className="display h3">{t("Your books", "आपकी किताबें")}</h2>
            <Link href="/shelf">{t("Shelf", "सभी किताबें")}</Link>
          </div>
          <div className="book-grid four">
            {books.slice(0, 4).map((x) => (
              <div className="bought-row" key={x.id}>
                <BookCard book={x} href={`/book/${x.id}`} size="sm" />
                <FeedbackLink book={x} />
              </div>
            ))}
          </div>
        </section>
      )}

      {(bought.data || []).length > 0 && (
        <section aria-labelledby="cook-title">
          <div className="section-head">
            <h2 id="cook-title" className="display h3">{t("Ready to cook along", "साथ में पकाने के लिए")}</h2>
            <Link href="/shelf?tab=bought">{t("Bought", "खरीदी हुई")}</Link>
          </div>
          <div className="book-grid four">
            {(bought.data || []).slice(0, 4).map((x) => (
              <div key={x.id} className="bought-row">
                <BookCard book={x} href={`/book/${x.id}`} size="sm" showPrice={false} />
                <ButtonLink href={`/guide/${x.id}`} variant="leaf">
                  <CookingPot />
                  {t("Cook along", "साथ में पकाएँ")}
                </ButtonLink>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="tour-title" className="tour-card">
        <span className="tour-icon">
          <CircleHelp aria-hidden />
        </span>
        <div>
          <h2 id="tour-title">{t("New here? Let Svaad show you around", "पहली बार? Svaad आपको सब दिखाएगा")}</h2>
          <p>{t("A short spoken walkthrough. Say next, back or repeat.", "छोटी सी बोलकर सैर। आगे, पीछे या दोबारा बोलिए।")}</p>
          <Button variant="leaf" onClick={() => startTour()}>
            <Sparkles />
            {t("Show me around", "मुझे सब दिखाइए")}
          </Button>
        </div>
      </section>

      {market.length > 0 && (
        <section aria-labelledby="market-title">
          <div className="section-head">
            <h2 id="market-title" className="display h3">{t("Cooked most this week", "इस हफ़्ते सबसे ज़्यादा बनी")}</h2>
            <Link href="/market">{t("Market", "बाज़ार")}</Link>
          </div>
          <div className="book-grid four">
            {market.map((x) => (
              <BookCard key={x.id} book={x} size="sm" />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
