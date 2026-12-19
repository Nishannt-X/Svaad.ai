"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { client, type ListingFilter } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { categories, diets, type Book } from "@/lib/model";
import { collections } from "@/lib/seeds";
import { TopBar } from "@/components/shell/app-shell";
import { BookCard } from "@/components/ui/book-card";
import { CookAvatar } from "./shared";
import { HEALTH_TAGS } from "@svaad/contracts";
import { HEALTH_LABEL } from "@/lib/health";

type Sort = NonNullable<ListingFilter["sort"]>;

export function Market() {
  const { t, b } = useApp();
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("");
  const [category, setCategory] = useState("");
  const [diet, setDiet] = useState("");
  const [health, setHealth] = useState("");
  const [free, setFree] = useState(false);
  const [sort, setSort] = useState<Sort>("popular");
  const [showFilters, setShowFilters] = useState(false);
  const [restored, setRestored] = useState(false);
  const restoredScroll = useRef(false);

  useEffect(() => {
    const restore = () => {
      let query = window.location.search;
      try { if (!query) query = sessionStorage.getItem("svaad.market.search") || ""; } catch { /* storage unavailable */ }
      const params = new URLSearchParams(query);
      setQ(params.get("q") || "");
      setRegion(params.get("region") || "");
      setCategory(params.get("category") || "");
      setDiet(params.get("diet") || "");
      setHealth(HEALTH_TAGS.find((tag) => tag === params.get("health")) ?? "");
      setFree(params.get("free") === "1");
      const selected = params.get("sort");
      setSort(selected === "new" || selected === "price_asc" || selected === "price_desc" ? selected : "popular");
      setShowFilters(!!(params.get("region") || params.get("category") || params.get("diet") || params.get("free")));
      setRestored(true);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  useEffect(() => {
    if (!restored) return;
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (region) params.set("region", region);
    if (category) params.set("category", category);
    if (diet) params.set("diet", diet);
    if (health) params.set("health", health);
    if (free) params.set("free", "1");
    if (sort !== "popular") params.set("sort", sort);
    const query = params.toString();
    try { sessionStorage.setItem("svaad.market.search", query); } catch { /* storage unavailable */ }
    window.history.replaceState(window.history.state, "", window.location.pathname + (query ? `?${query}` : ""));
  }, [restored, q, region, category, diet, health, free, sort]);

  const everything = useLoad(() => client.listings({ sort: "popular" }), []);
  const cooks = useLoad(() => client.cooks(), []);
  const filtering = !!(q.trim() || region || category || diet || health || free);
  const results = useLoad(
    () => client.listings({ q, region, category, diet, health, free, sort }),
    [q, region, category, diet, health, free, sort],
  );
  useEffect(() => {
    if (!restored || everything.loading || restoredScroll.current) return;
    restoredScroll.current = true;
    try {
      const y = Number(sessionStorage.getItem("svaad.market.scroll") || 0);
      if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
    } catch { /* storage unavailable */ }
  }, [restored, everything.loading]);
  useEffect(() => {
    const remember = () => {
      if (!restoredScroll.current) return;
      try { sessionStorage.setItem("svaad.market.scroll", String(window.scrollY)); } catch { /* storage unavailable */ }
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);

  const all = useMemo(() => everything.data || [], [everything.data]);
  const regions = useMemo(
    () => [...new Map(all.map((x) => [x.region.en, x.region])).values()].filter((r) => r.en),
    [all],
  );
  const usedCategories = useMemo(
    () => [...new Set(all.map((x) => x.ledger.dish.category || ""))].filter((c) => categories[c]),
    [all],
  );
  const usedDiets = useMemo(
    () => [...new Set(all.map((x) => x.ledger.dish.diet || ""))].filter((d) => diets[d]),
    [all],
  );
  const shelves = collections
    .map((c) => ({ ...c, books: all.filter((x) => x.collections.includes(c.id)) }))
    .filter((c) => c.books.length >= 2);
  const filterCount = [region, category, diet, free].filter(Boolean).length;
  const clear = () => {
    setRegion("");
    setCategory("");
    setDiet("");
    setHealth("");
    setFree(false);
    setQ("");
  };
  const firstBookOf = (cookId: string) => all.find((x) => x.cookId === cookId);
  const sampleCooks = (cooks.data || []).filter((c) => all.some((x) => x.cookId === c.id));

  return (
    <div className="market">
      <TopBar title={t("Market", "बाज़ार")} />
      <header className="market-head">
        <h1 className="display h1">
          {t("Recipes from home kitchens", "घर की रसोइयों से विधियाँ")}
        </h1>
        <p className="lede">
          {t(
            "Each book is recorded by the cook. Most of what you pay goes to them.",
            "हर किताब खुद बनाने वाली ने रिकॉर्ड की है। आपकी दी गई रकम का ज़्यादातर हिस्सा उन्हीं को जाता है।",
          )}
        </p>
        {all.some((book) => book.sample) && <p className="muted">{t("Sample archive: fictional cooks and activity are included.", "नमूना संग्रह: काल्पनिक रसोइये और गतिविधि शामिल हैं।")}</p>}
      </header>
      {(everything.error || cooks.error || (filtering && results.error)) && <p role="alert">{t("Some recipes could not be loaded.", "कुछ विधियाँ लोड नहीं हो सकीं।")} <button className="btn quiet" onClick={() => { everything.reload(); cooks.reload(); results.reload(); }}>{t("Try again", "फिर कोशिश करें")}</button></p>}

      <div className="market-search" role="search">
        <label className="search-box">
          <Search aria-hidden />
          <span className="sr-only">{t("Search", "खोजें")}</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("Dish, cook or ingredient", "पकवान, रसोइया या सामग्री")}
          />
          {q && (
            <button className="search-clear" onClick={() => setQ("")} aria-label={t("Clear search", "खोज हटाएँ")}>
              <X />
            </button>
          )}
        </label>
        <button
          className="btn secondary filter-toggle"
          aria-expanded={showFilters}
          aria-controls="market-filters"
          onClick={() => setShowFilters((s) => !s)}
        >
          <SlidersHorizontal />
          {t("Filters", "फ़िल्टर")}
          {filterCount > 0 && <span className="filter-count">{filterCount}</span>}
        </button>
      </div>

      <div className="health-picks" role="group" aria-label={t("Healthy picks, per serving", "सेहतमंद चुनाव, प्रति हिस्सा")}>
        {HEALTH_TAGS.map((x) => (
          <button key={x} className="chip" aria-pressed={health === x} title={t(HEALTH_LABEL[x].help.en, HEALTH_LABEL[x].help.hi)} onClick={() => setHealth(health === x ? "" : x)}>
            {t(HEALTH_LABEL[x].en, HEALTH_LABEL[x].hi)}
          </button>
        ))}
      </div>

      <div id="market-filters" className="market-filters" data-open={showFilters}>
        <FilterRow label={t("Region", "इलाका")}>
          {regions.map((r) => (
            <button key={r.en} className="chip" aria-pressed={region === r.en} onClick={() => setRegion(region === r.en ? "" : r.en)}>
              {b(r)}
            </button>
          ))}
        </FilterRow>
        <FilterRow label={t("Kind of dish", "पकवान का प्रकार")}>
          {usedCategories.map((c) => (
            <button key={c} className="chip" aria-pressed={category === c} onClick={() => setCategory(category === c ? "" : c)}>
              {b(categories[c])}
            </button>
          ))}
        </FilterRow>
        <FilterRow label={t("Diet and price", "आहार और दाम")}>
          {usedDiets.map((d) => (
            <button key={d} className="chip" aria-pressed={diet === d} onClick={() => setDiet(diet === d ? "" : d)}>
              {b(diets[d])}
            </button>
          ))}
          <button className="chip" aria-pressed={free} onClick={() => setFree(!free)}>
            {t("Free", "मुफ़्त")}
          </button>
        </FilterRow>
      </div>

      {filtering ? (
        <section className="market-results">
          <div className="results-head">
            <p className="muted" role="status" aria-live="polite" aria-atomic="true">
              {results.loading
                ? t("Looking…", "खोज रहे हैं…")
                : results.error && !results.data ? t("Search unavailable", "खोज उपलब्ध नहीं है")
                : t(`${results.data?.length || 0} recipes`, `${results.data?.length || 0} विधियाँ`)}
            </p>
            <div className="results-tools">
              <SortSelect sort={sort} setSort={setSort} />
              <button className="btn quiet" onClick={clear}>
                {t("Clear all", "सब हटाएँ")}
              </button>
            </div>
          </div>
          {results.data && results.data.length === 0 ? (
            <div className="market-empty">
              <h2 className="display h3">{t("Nothing matches yet", "अभी कुछ नहीं मिला")}</h2>
              <p className="muted">
                {t(
                  "Try fewer filters, or search for one ingredient like ghee or coconut.",
                  "कम फ़िल्टर लगाएँ, या घी या नारियल जैसी एक सामग्री खोजें।",
                )}
              </p>
              <button className="btn secondary" onClick={clear}>
                {t("Show everything", "सब दिखाएँ")}
              </button>
            </div>
          ) : (
            <Grid books={results.data} loading={results.loading && !results.data} />
          )}
        </section>
      ) : (
        <>
          {shelves.slice(0, 4).map((s) => (
            <section key={s.id} className="shelf-row" aria-labelledby={"shelf-" + s.id}>
              <div className="shelf-row-head">
                <h2 id={"shelf-" + s.id} className="display h3">
                  {b(s.title)}
                </h2>
                <p className="muted">{b(s.note)}</p>
              </div>
              <ul className="shelf-scroll">
                {s.books.map((x) => (
                  <li key={x.id}>
                    <BookCard book={x} size="sm" />
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {sampleCooks.length > 0 && (
            <section className="cooks-strip" aria-labelledby="cooks-head">
              <div className="shelf-row-head">
                <h2 id="cooks-head" className="display h3">
                  {t("Cooks to know", "इन रसोइयों से मिलिए")}
                </h2>
                <p className="muted">{t("Fictional sample cooks", "काल्पनिक नमूना रसोइए")}</p>
              </div>
              <ul className="shelf-scroll cooks">
                {sampleCooks.map((c) => (
                  <li key={c.id}>
                    <Link href={`/cooks/${c.id}`} className="cook-chip">
                      <CookAvatar cook={c} fallbackArt={firstBookOf(c.id)?.art} />
                      <span className="cook-chip-name">{b(c.name)}</span>
                      <span className="cook-chip-place">{b(c.place)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="market-results" aria-labelledby="all-head">
            <div className="results-head">
              <h2 id="all-head" className="display h3">
                {t("All recipes", "सभी विधियाँ")}
              </h2>
              <SortSelect sort={sort} setSort={setSort} />
            </div>
            <Grid books={results.data} loading={results.loading && !results.data} />
          </section>
        </>
      )}
      {(everything.error || results.error) && (
        <p role="alert" className="market-notice">
          {everything.error || results.error}
        </p>
      )}
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="filter-row" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="filter-chips">{children}</div>
    </div>
  );
}

function SortSelect({ sort, setSort }: { sort: Sort; setSort: (s: Sort) => void }) {
  const { t } = useApp();
  return (
    <label className="sort">
      <span className="sr-only">{t("Sort by", "क्रम")}</span>
      <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="sort-select">
        <option value="popular">{t("Most cooked", "सबसे ज़्यादा बनी")}</option>
        <option value="new">{t("Newest", "सबसे नई")}</option>
        <option value="price_asc">{t("Price: low to high", "दाम: कम से ज़्यादा")}</option>
        <option value="price_desc">{t("Price: high to low", "दाम: ज़्यादा से कम")}</option>
      </select>
    </label>
  );
}

function Grid({ books, loading }: { books?: Book[]; loading: boolean }) {
  if (loading)
    return (
      <div className="market-grid" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="skeleton" style={{ aspectRatio: "4 / 4.2" }} />
        ))}
      </div>
    );
  return (
    <ul className="market-grid">
      {(books || []).map((x) => (
        <li key={x.id}>
          <BookCard book={x} />
        </li>
      ))}
    </ul>
  );
}
