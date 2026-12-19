"use client";
import { useMemo } from "react";
import { NutritionLine } from "@/components/health/line";
import { healthOf } from "@/lib/health";
import Link from "next/link";
import { CookingPot } from "lucide-react";
import { useApp } from "@/lib/app";
import { formatInr, type Book } from "@/lib/model";
import { Cover } from "./plate";

/**
 * The shared book card used by the marketplace, shelf, cook pages and the
 * landing page. "Cooked it" counts replace stars: they record use, not taste.
 */
export function BookCard({
  book,
  href,
  size = "md",
  showPrice = true,
  preview = false,
}: {
  book: Book;
  href?: string;
  size?: "sm" | "md";
  showPrice?: boolean;
  preview?: boolean;
}) {
  const { t, b, lang } = useApp();
  const title = b(book.ledger.dish.name) || t("Untitled recipe", "बिना नाम की रेसिपी");
  const health = useMemo(() => healthOf(book), [book]);
  return (
    <Link href={href || `/market/${book.id}`} className={"book-card " + size}>
      <Cover art={book.art} cover={book.cover} alt="" className="book-card-art" />
      <div className="book-card-body">
        <div className="book-card-meta">
          <span>{b(book.region) || b(book.category)}</span>
          {showPrice && (
            <span className={"book-card-price" + (book.price ? "" : " free")}>
              {book.access === "buyer"
                ? t("Yours", "आपकी")
                : book.access === "owner"
                  ? t("Mine", "मेरी")
                  : formatInr(book.price, lang)}
            </span>
          )}
        </div>
        <h3 className="book-card-title display">{title}</h3>
        <p className="book-card-cook">{b(book.cookName)}</p>
        <NutritionLine h={health} onlyPerServing />
        {preview && (
          <p className="book-card-cooked">
            <CookingPot aria-hidden size={15} />
            {[book.ledger.totalTimeMin && t(`${book.ledger.totalTimeMin} min`, `${book.ledger.totalTimeMin} मिनट`),
              book.ledger.servings.count && t(`Serves ${book.ledger.servings.count}`, `${book.ledger.servings.count} लोगों के लिए`)].filter(Boolean).join(" · ")}
          </p>
        )}
        {!preview && book.cookedCount > 0 && (
          <p className="book-card-cooked">
            <CookingPot aria-hidden size={15} />
            {t(`Cooked ${book.cookedCount} times`, `${book.cookedCount} बार बनाई गई`)}
          </p>
        )}
      </div>
    </Link>
  );
}
