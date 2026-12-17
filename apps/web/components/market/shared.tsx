"use client";
import Link from "next/link";
import { GitBranch } from "lucide-react";
import { useApp } from "@/lib/app";
import type { Book, CookPage } from "@/lib/model";
import { Cover } from "@/components/ui/plate";

/** Portrait for a cook: her illustration if one exists, else her first dish. */
export function CookAvatar({
  cook,
  fallbackArt,
  className = "",
}: {
  cook: CookPage;
  fallbackArt?: string;
  className?: string;
}) {
  return (
    <Cover
      art={cook.art || fallbackArt || "plate:plain"}
      alt=""
      className={"cook-avatar " + className}
      sizes="160px"
    />
  );
}

export function rootOf(book: Book, all: Book[]): Book {
  let node = book;
  const seen = new Set<string>();
  while (node.parentId && !seen.has(node.id)) {
    seen.add(node.id);
    const parent = all.find((b) => b.id === node.parentId);
    if (!parent) break;
    node = parent;
  }
  return node;
}

export const hasFamily = (book: Book, all: Book[]) =>
  !!book.parentId || all.some((b) => b.parentId === book.id);

/**
 * The family of a recipe: the original and every variation that grew from
 * it, as a nested list with drawn connectors. Not forks, not ratings: who
 * learned it from whom, and what they changed.
 */
export function FamilyTree({ book, all }: { book: Book; all: Book[] }) {
  const { t, b } = useApp();
  const root = rootOf(book, all);
  const node = (n: Book, depth: number): React.ReactNode => {
    const kids = all.filter((x) => x.parentId === n.id);
    const current = n.id === book.id;
    return (
      <li key={n.id} className="tree-node">
        <Link
          href={`/market/${n.id}`}
          className="tree-card"
          aria-current={current ? "page" : undefined}
        >
          <Cover art={n.art} cover={n.cover} className="tree-thumb" sizes="56px" />
          <span className="tree-text">
            <span className="tree-title">{b(n.ledger.dish.name)}</span>
            <span className="tree-cook">
              {b(n.cookName)}
              {depth === 0 ? " · " + t("the original", "मूल विधि") : ""}
            </span>
            {n.variation && <span className="tree-change">“{b(n.variation)}”</span>}
          </span>
        </Link>
        {kids.length > 0 && <ul className="tree-kids">{kids.map((k) => node(k, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <section className="family" aria-labelledby={"family-" + book.id}>
      <h2 id={"family-" + book.id} className="section-title">
        <GitBranch aria-hidden size={20} />
        {t("The family of this recipe", "इस विधि का परिवार")}
      </h2>
      <p className="muted section-note">
        {t(
          "Who learned it from whom, and what each kitchen changed.",
          "किसने किससे सीखा, और हर रसोई ने क्या बदला।",
        )}
      </p>
      <ul className="tree">{node(root, 0)}</ul>
    </section>
  );
}

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="market-notice">{children}</p>;
}
