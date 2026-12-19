"use client";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { TopBar } from "@/components/shell/app-shell";
import { BookCard } from "@/components/ui/book-card";
import { ButtonLink } from "@/components/ui/button";
import { CookAvatar, FamilyTree, hasFamily, rootOf } from "./shared";

export function CookProfile({ id }: { id: string }) {
  const { t, b, lang } = useApp();
  const page = useLoad(() => client.cook(id), [id]);
  const all = useLoad(() => client.listings({}), []);
  if (page.loading && !page.data) return <div className="skeleton" style={{ height: 360 }} />;
  if (!page.data)
    return (
      <div className="market-empty">
        <TopBar title={t("Cook", "रसोइया")} back="/market" />
        <h1 className="display h2">{page.error ? t("Could not load this cook", "रसोइये की जानकारी लोड नहीं हो सकी") : t("We could not find this cook", "यह रसोइया नहीं मिलीं")}</h1>
        {page.error && <button className="btn secondary" onClick={page.reload}>{t("Try again", "फिर कोशिश करें")}</button>}
        <ButtonLink href="/market" variant="secondary">{t("Back to the market", "बाज़ार पर लौटें")}</ButtonLink>
      </div>
    );
  const { cook, books } = page.data;
  const cooked = books.reduce((a, x) => a + x.cookedCount, 0);
  const joined = new Date(cook.joinedAt).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { month: "long", year: "numeric" });
  const family = all.data || [];
  const roots = [...new Map(books.filter((x) => hasFamily(x, family)).map((x) => [rootOf(x, family).id, x])).values()];

  return (
    <article className="cook-page">
      <TopBar title={b(cook.name)} back="/market" />
      <header className="cook-head">
        <CookAvatar cook={cook} fallbackArt={books[0]?.art} className="cook-portrait" />
        <div className="cook-intro">
          <h1 className="display h1">{b(cook.name)}</h1>
          {cook.sample && <p className="muted">{t("Fictional sample cook", "काल्पनिक नमूना रसोइया")}</p>}
          <p className="muted">{[b(cook.place), b(cook.since)].filter(Boolean).join(" · ")}</p>
          {cook.quote.en && <blockquote className="display cook-quote">“{b(cook.quote)}”</blockquote>}
          <dl className="cook-stats">
            <div>
              <dt>{t("Recipes", "विधियाँ")}</dt>
              <dd className="num">{books.length}</dd>
            </div>
            <div>
              <dt>{t("Times cooked by others", "दूसरों ने बनाई")}</dt>
              <dd className="num">{cooked.toLocaleString("en-IN")}</dd>
            </div>
            <div>
              <dt>{t("On Svaad since", "Svaad पर")}</dt>
              <dd>{joined}</dd>
            </div>
          </dl>
        </div>
      </header>
      {cook.story.en && (
        <section className="cook-story">
          <h2 className="section-title">{t("Their story", "उनकी कहानी")}</h2>
          <p>{b(cook.story)}</p>
          {cook.sample && <p className="faint">{t("A fictional sample cook.", "एक काल्पनिक नमूना रसोइया।")}</p>}
        </section>
      )}
      <section>
        <h2 className="section-title">{t("Books", "उनकी किताबें")}</h2>
        <ul className="market-grid">
          {books.map((x) => (
            <li key={x.id}>
              <BookCard book={x} />
            </li>
          ))}
        </ul>
      </section>
      {roots.map((x) => (
        <FamilyTree key={x.id} book={x} all={family} />
      ))}
    </article>
  );
}
