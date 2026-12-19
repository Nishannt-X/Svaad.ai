"use client";
import { Fridge } from "@/components/fridge/fridge";
import { plateFor } from "@/lib/art";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * Kitchen home: the first screen after sign-in. One big way to start
 * recording, then whatever she left unfinished, her books and books to cook.
 */
import Image from "next/image";
import Link from "next/link";

import { Camera, ChevronRight, CookingPot, FilePenLine, Mic, ShoppingBasket } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import type { Book } from "@/lib/model";
import { BookCard } from "@/components/ui/book-card";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";
import { samples } from "@/lib/seeds";
import { serviceSessions } from "@/lib/session/link";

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

export function FeedbackLink({ book }: { book: Book }) {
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
            ? t(`${n} ${n === 1 ? "detail" : "details"} to check`, `${n} जानकारी जाँचें`)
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

export function KitchenHome() {
  const { t, b, user, ready } = useApp();
  const uid = user?.id;
  const mine = useLoad(() => client.myBooks(), [uid]);
  const bought = useLoad(() => client.purchases(), [uid]);
  const drafts = mine.data?.filter((book) => book.ledger.status === "draft") ?? [];
  const books = mine.data?.filter((book) => book.ledger.status !== "draft") ?? [];
  const personal = user || drafts.length || books.length || bought.data?.length;
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const signIn = serviceSessions && !user?.token;
  const links = personal ? [
    { href: "/shelf?tab=drafts", icon: FilePenLine, title: t("Drafts", "ड्राफ़्ट"), note: t("Finish a recipe", "रेसिपी पूरी करें"), count: mine.data && drafts.length },
    { href: "/shelf", icon: BookOpen, title: t("My books", "मेरी किताबें"), note: t("Read, share or sell", "पढ़ें, बाँटें या बेचें"), count: mine.data && books.length },
    { href: "/shelf?tab=bought", icon: CookingPot, title: t("Purchased", "खरीदी हुई"), note: t("Cook with a guide", "गाइड के साथ पकाएँ"), count: bought.data?.length },
  ] : [
    { href: `/book/${samples[0].id}`, icon: BookOpen, title: t("Open a sample book", "नमूना किताब खोलें"), note: t("Leela’s dal tadka in Hindi and English", "लीला की दाल तड़का हिन्दी और अंग्रेज़ी में") },
    { href: "/market", icon: ShoppingBasket, title: t("Browse the market", "बाज़ार देखें"), note: t("Find recipes from other kitchens", "दूसरी रसोइयों की रेसिपी खोजें") },
  ];

  return (
    <div className="kitchen">
      <header className="kitchen-greet">
        <h1 className="display h1">
          {firstName
            ? t(`${firstName} ji, what’s cooking today?`, `${firstName} जी, आज क्या बन रहा है?`)
            : t("My kitchen", "मेरी रसोई")}
        </h1>
        {user?.role === "family" && user.elderName && <p>{t(`Recording for ${user.elderName}`, `${user.elderName} के लिए रिकॉर्डिंग`)}</p>}
      </header>

      <div className="kitchen-actions">
        <section className="record-hero" aria-labelledby="record-title">
          <div className="record-hero-art">
            <Image src="/art/kitchen.webp" alt="" fill priority sizes="(max-width: 760px) 100vw, 540px" />
          </div>
          <div className="record-hero-body">
            <h2 id="record-title" className="display h2">
              {serviceSessions ? t("Cook as you always do. Svaad writes it down.", "जैसे हमेशा पकाते हैं, वैसे पकाएँ। स्वाद लिख लेगा।") : t("Try a sample recording", "नमूना रिकॉर्डिंग आज़माएँ")}
            </h2>
            <p>{serviceSessions
              ? t("Speak in Hindi, Hinglish or English. Svaad asks about missing details as you cook.", "हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलें। पकाते समय स्वाद सिर्फ़ छूटी हुई बातें पूछेगा।")
              : t("See how a conversation becomes a recipe book. Your microphone and camera stay off.", "देखें कैसे बातचीत से रेसिपी की किताब बनती है। माइक और कैमरा बंद रहेंगे।")}</p>
            <ButtonLink href={signIn ? "/auth?next=/record" : "/record"} data-tour="kitchen-record">
              <Mic aria-hidden />
              {signIn ? t("Sign in to record", "रिकॉर्ड करने के लिए लॉग इन करें") : serviceSessions ? t("Start recording", "रिकॉर्डिंग शुरू करें") : t("Play sample", "नमूना देखें")}
            </ButtonLink>
            {serviceSessions && (
              <ul className="record-facts">
                <li><Mic aria-hidden />{t("No typing", "टाइपिंग नहीं")}</li>
                <li><Camera aria-hidden />{t("Camera only with permission", "कैमरा सिर्फ़ आपकी अनुमति से")}</li>
                <li><BookOpen aria-hidden />{t("A book in Hindi and English", "हिन्दी और अंग्रेज़ी में किताब")}</li>
              </ul>
            )}
          </div>
        </section>
        <Fridge embedded />
      </div>

      {(mine.error || bought.error) && <div role="alert">
        <p>{t("Some books could not be loaded.", "कुछ किताबें लोड नहीं हो सकीं।")}</p>
        <Button variant="secondary" onClick={() => { mine.reload(); bought.reload(); }}>{t("Try again", "फिर कोशिश करें")}</Button>
      </div>}

      {ready && <nav className="kitchen-links" aria-label={t("Recipe shortcuts", "रेसिपी के शॉर्टकट")}>
        {links.map(({ href, icon: Icon, title, note, ...item }) => (
          <Link key={href} href={href}>
            <Icon aria-hidden />
            <span><strong>{title}{"count" in item && item.count != null && ` (${item.count})`}</strong><small>{note}</small></span>
            <ChevronRight aria-hidden size={18} />
          </Link>
        ))}
      </nav>}

      {drafts.length > 0 ? (
        <section aria-labelledby="drafts-title">
          <div className="section-head">
            <h2 id="drafts-title" className="display h3">{t("Continue a draft", "ड्राफ़्ट पूरा करें")}</h2>
            {drafts.length > 2 && <Link href="/shelf?tab=drafts">{t("All drafts", "सभी ड्राफ़्ट")}</Link>}
          </div>
          <div className="draft-list">
            {drafts.slice(0, 2).map((book) => <DraftRow key={book.id} book={book} />)}
          </div>
        </section>
      ) : books.length > 0 ? (
        <section aria-labelledby="books-title">
          <div className="section-head">
            <h2 id="books-title" className="display h3">{t("From your shelf", "आपकी किताबें")}</h2>
            <Link href="/shelf">{t("All books", "सभी किताबें")}</Link>
          </div>
          <div className="book-grid four">
            {books.slice(0, 4).map((x) => (
              <div className="bought-row" key={x.id}>
                <BookCard book={x} href={`/book/${x.id}`} size="sm" showPrice={false} />
                <FeedbackLink book={x} />
              </div>
            ))}
          </div>
        </section>
      ) : bought.data?.length ? (
        <section aria-labelledby="cook-title">
          <div className="section-head">
            <h2 id="cook-title" className="display h3">{t("Cook along", "साथ में पकाएँ")}</h2>
            <Link href="/shelf?tab=bought">{t("All purchases", "सभी खरीदारी")}</Link>
          </div>
          <div className="draft-list">
            {bought.data.slice(0, 3).map((purchase) => (
              <div key={purchase.id} className="kitchen-purchase">
                <Link href={`/book/${purchase.bookId}`}>{b(purchase.title)}</Link>
                <ButtonLink href={`/guide/${purchase.bookId}`} variant="leaf">
                  <CookingPot aria-hidden />{t("Start cooking", "पकाना शुरू करें")}
                </ButtonLink>
              </div>
            ))}
          </div>
        </section>
      ) : ready && !mine.loading && !bought.loading && !mine.error && !bought.error && (
        <section aria-labelledby="samples-title">
          <div className="section-head">
            <h2 id="samples-title" className="display h3">{t("Sample recipes", "नमूना रेसिपी")}</h2>
            <Link href="/market">{t("View all", "सभी देखें")}</Link>
          </div>
          <div className="book-grid four">
            {samples.slice(1, 5).map((book) => <BookCard key={book.id} preview book={book} size="sm" />)}
          </div>
        </section>
      )}
    </div>
  );
}
