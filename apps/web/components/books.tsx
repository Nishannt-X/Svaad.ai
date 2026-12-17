"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, Download, Mic, Share2 } from "lucide-react";
import { api, apiUrl, fetchBook, pdf, request, fromListing } from "@/lib/api";
import { useKitchen } from "@/lib/kitchen-context";
import type { Recipe } from "@/lib/recipes";
import { Art, Cards, Heading } from "./common";
import { Button } from "./ui/button";
import { Ingredients, Session } from "./session";
import type { ListingDetail } from "@svaad/contracts";
export function BookFlow({ page, id }: { page: string; id: string }) {
  const { shelf, ready, t, p, user } = useKitchen();
  const base = shelf.recipes.find((r) => r.id === id);
  const [remote, setRemote] = useState<Recipe | null>(null),
    [err, setErr] = useState(""),
    [loading, setLoading] = useState(!!apiUrl);
  useEffect(() => {
    let active = true;
    async function load() {
      if (!apiUrl || !ready) return;
      try {
        const listingId =
          base?.listingId ||
          new URLSearchParams(location.search).get("listing");
        if ((page === "detail" || page === "checkout") && listingId) {
          const d = await request<ListingDetail>(
            "/v1/marketplace/listings/" + encodeURIComponent(listingId),
          );
          if (active)
            setRemote({
              ...fromListing(d),
              ingredients: d.previewIngredients.map((n) => ({
                name: [n.en, n.hi],
                amount: ["", ""],
                source: "missing",
              })),
              steps: d.previewSteps.map((s) => [s.en, s.hi]),
            });
        } else if (page !== "profile") {
          const result = await fetchBook(id);
          if (active) setRemote({ ...result, price: base?.price || 0 });
        }
      } catch (e) {
        if (active) setErr(String(e));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [page, id, ready, base]);
  const r = remote || base;
  if (!ready || loading)
    return (
      <p className="section">{t("Opening the archive…", "संग्रह खुल रहा है…")}</p>
    );
  const owned = r?.owner === (user?.id || "guest"),
    bought = shelf.purchases.some((s) => s.book === id && s.buyer === user?.id);
  if (
    err ||
    !r ||
    (!owned && r.visibility === "private" && !bought) ||
    (["publish", "review"].includes(page) && !owned)
  )
    return (
      <section className="section">
        <Heading
          kicker="Svaad.ai"
          title={t("Book unavailable", "किताब उपलब्ध नहीं है")}
        />
        <Link href="/market">{t("Back to marketplace", "बाज़ार लौटें")}</Link>
      </section>
    );
  if (page === "profile")
    return (
      <section className="section">
        <Heading kicker={t("Home cook", "घरेलू रसोइया")} title={p(r.cook)} />
        <Cards
          recipes={shelf.recipes.filter(
            (x) => x.cook[0] === r.cook[0] && x.visibility === "public",
          )}
        />
      </section>
    );
  if (page === "guide" && (owned || bought || !r.price))
    return <Session guide={r} />;
  if (page === "book" && (owned || bought || !r.price))
    return <Book r={r} owned={owned} />;
  if (page === "publish") return <Publish r={r} />;
  if (page === "review") return <Review r={r} />;
  return (
    <Detail
      r={r}
      checkout={page === "checkout"}
      unlocked={owned || bought || !r.price}
    />
  );
}
function Detail({
  r,
  checkout,
  unlocked,
}: {
  r: Recipe;
  checkout: boolean;
  unlocked: boolean;
}) {
  const { p, t, user, refresh } = useKitchen();
  const router = useRouter();
  const [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  async function buy() {
    if (!user) {
      router.push(
        "/auth?next=" + encodeURIComponent(location.pathname + location.search),
      );
      return;
    }
    setBusy(true);
    try {
      await api.buy(r, user);
      await refresh();
      router.push("/book/" + r.id);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="split section">
      <div className="print-card">
        <Art r={r} />
      </div>
      <div className="form-panel">
        <Heading
          kicker={
            checkout
              ? t("Demo checkout", "डेमो खरीदारी")
              : p(r.region) + " · " + p(r.category)
          }
          title={p(r.title)}
        />
        <Link className="text-link" href={"/profile/" + r.id}>
          {p(r.cook)} ↗
        </Link>
        <p>{p(r.story)}</p>
        {!checkout && r.ingredients.length > 0 && (
          <div className="preview-ingredients">
            <small>{t("Inside the book", "किताब के अंदर")}</small>
            <p>{r.ingredients.map((i) => p(i.name)).join(" · ")}</p>
          </div>
        )}
        {checkout ? (
          <>
            <h2>₹{r.price}</h2>
            <p>
              {t(
                "This demo adds the book to your library. No money changes hands.",
                "इस डेमो में किताब आपके संग्रह में जुड़ती है। कोई भुगतान नहीं होता।",
              )}
            </p>
            <Button disabled={busy} onClick={buy}>
              {t("Confirm demo purchase", "डेमो खरीद की पुष्टि करें")}
            </Button>
          </>
        ) : (
          <Link
            className="btn primary"
            href={
              "/" +
              (unlocked ? "book" : "checkout") +
              "/" +
              r.id +
              (!unlocked && r.listingId
                ? "?listing=" + encodeURIComponent(r.listingId)
                : "")
            }
          >
            <BookOpen />
            {unlocked
              ? t("Open recipe book", "रेसिपी की किताब खोलें")
              : t("Buy cookbook", "किताब खरीदें") + " · ₹" + r.price}
          </Link>
        )}
        {err && <p role="alert">{err}</p>}
      </div>
    </section>
  );
}
function Review({ r }: { r: Recipe }) {
  const { p, t } = useKitchen();
  const questions =
    r.ledger?.openQuestions.filter((q) =>
      ["open", "asked"].includes(q.status),
    ) || [];
  return (
    <section className="section narrow">
      <Heading
        kicker={t("Session review", "सत्र की समीक्षा")}
        title={p(r.title)}
      />
      <div className="paper">
        <h2>{t("What Svaad heard", "स्वाद ने क्या सुना")}</h2>
        <Ingredients r={r} />
        <ol>
          {r.steps.map((s, i) => (
            <li key={i}>{p(s)}</li>
          ))}
        </ol>
        {questions.map((q) => (
          <p key={q.id}>{p([q.question.en, q.question.hi])}</p>
        ))}
        <div className="actions">
          <Link className="btn secondary" href={"/session/" + r.id}>
            <Mic />
            {t("Clarify by voice", "बोलकर स्पष्ट करें")}
          </Link>
          <Link className="btn primary" href={"/book/" + r.id}>
            {t("Open book", "किताब खोलें")} <ArrowRight />
          </Link>
        </div>
      </div>
    </section>
  );
}
function Book({ r, owned }: { r: Recipe; owned: boolean }) {
  const { t, p } = useKitchen();
  const [page, setPage] = useState(0),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  async function share() {
    if (r.visibility === "private") {
      setMsg(
        t(
          "Publish an unlisted or public book to share a link.",
          "लिंक बाँटने के लिए किताब लिंक द्वारा या सार्वजनिक रूप से प्रकाशित करें।",
        ),
      );
      return;
    }
    const target = new URL(
      "/detail/" + encodeURIComponent(r.id),
      location.origin,
    );
    if (r.listingId) target.searchParams.set("listing", r.listingId);
    const url = target.href;
    try {
      if (navigator.share) await navigator.share({ title: r.title[0], url });
      else {
        await navigator.clipboard.writeText(url);
        setMsg(t("Link copied.", "लिंक कॉपी हुआ।"));
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setMsg(String(e));
    }
  }
  return (
    <section className="section">
      <div className="section-head book-tools">
        <small>{t("Bilingual edition", "द्विभाषी संस्करण")}</small>
        <div className="actions">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await pdf(r.id);
              } catch (e) {
                setMsg(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download size={17} />
            {t("Save PDF", "PDF सहेजें")}
          </Button>
          <Button variant="secondary" onClick={share}>
            <Share2 size={17} />
            {t("Share", "बाँटें")}
          </Button>
        </div>
      </div>
      <article className="book">
        <section
          className={"book-page cover " + (page === 0 ? "selected" : "")}
        >
          <div>
            <small>SVAAD.AI · {t("Family cookbook", "परिवार की रसोई")}</small>
            <h1>{r.title[0]}</h1>
            <h2 lang="hi">{r.title[1]}</h2>
            <p>{p(r.cook)}</p>
            <p>{r.story[0]}</p>
            <p lang="hi">{r.story[1]}</p>
          </div>
          <Art r={r} />
        </section>
        <section className={"book-page " + (page === 1 ? "selected" : "")}>
          <small>SVAAD.AI / 02</small>
          <h2>Ingredients · सामग्री</h2>
          {r.ledger?.servings &&
            (r.ledger.servings.count || r.ledger.servings.text) && (
              <p>
                Servings · परोस{" "}
                <strong>
                  {r.ledger.servings.text || r.ledger.servings.count}
                </strong>{" "}
                <em>{r.ledger.servings.provenance}</em>
              </p>
            )}
          {r.ingredients.map((i, k) => (
            <div className="book-row" key={k}>
              <strong>{i.name.join(" · ")}</strong>
              <span>
                {[...new Set(i.amount)].join(" / ")}{" "}
                <em>
                  {i.source} ·{" "}
                  {
                    {
                      said: "बताया",
                      seen: "देखा",
                      estimated: "अनुमानित",
                      missing: "पूछना है",
                    }[i.source]
                  }
                </em>
              </span>
            </div>
          ))}
        </section>
        <section className={"book-page " + (page === 2 ? "selected" : "")}>
          <small>SVAAD.AI / 03</small>
          <h2>Method · विधि</h2>
          {r.steps.map((s, i) => (
            <div className="method" key={i}>
              <b>{String(i + 1).padStart(2, "0")}</b>
              <div>
                {s[0]}
                <p lang="hi">{s[1]}</p>
                {r.ledger?.steps[i]?.durationText && (
                  <p>
                    {r.ledger.steps[i].durationText} ·{" "}
                    {r.ledger.steps[i].durationProvenance}
                  </p>
                )}
                {r.ledger?.steps[i]?.sensoryCues.map((cue, k) => (
                  <p key={k}>
                    {cue.en} · {cue.hi}
                  </p>
                ))}
                {r.ledger?.steps[i]?.tips.map((tip, k) => (
                  <p key={k}>
                    {tip.en} · {tip.hi}
                  </p>
                ))}
              </div>
            </div>
          ))}
          {r.photos.map((url, i) => (
            <Image
              unoptimized
              key={i}
              src={url}
              width={180}
              height={130}
              alt={t("Kitchen photograph", "रसोई की फ़ोटो")}
            />
          ))}
        </section>
      </article>
      <div className="actions book-tools">
        <Button
          variant="secondary"
          disabled={!page}
          onClick={() => setPage(page - 1)}
        >
          ← {t("Back", "पीछे")}
        </Button>
        <span>{page + 1} / 3</span>
        <Button
          variant="secondary"
          disabled={page === 2}
          onClick={() => setPage(page + 1)}
        >
          {t("Next page", "अगला पृष्ठ")} →
        </Button>
        {r.steps.length > 0 && (
          <Link className="btn primary" href={"/guide/" + r.id}>
            {t("Cook along", "साथ पकाएँ")}
          </Link>
        )}
        {owned && (
          <Link className="btn secondary" href={"/publish/" + r.id}>
            {t("Publish settings", "प्रकाशन विकल्प")}
          </Link>
        )}
      </div>
      <p role="status">{msg}</p>
    </section>
  );
}
function Publish({ r }: { r: Recipe }) {
  const { p, t, refresh } = useKitchen();
  const router = useRouter();
  const [visibility, setVis] = useState(r.visibility),
    [price, setPrice] = useState(String(r.price)),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <section className="section narrow">
      <Heading
        kicker={t("Publish your cookbook", "किताब प्रकाशित करें")}
        title={p(r.title)}
      />
      <form
        className="paper"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api.save({
              ...r,
              draft: false,
              visibility,
              price: Number(price),
            });
            await refresh();
            router.push("/library");
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {t("Who can find this book?", "किताब कौन देख सकता है?")}
          <select
            value={visibility}
            onChange={(e) => setVis(e.target.value as Recipe["visibility"])}
          >
            <option value="private">{t("Only me", "केवल मैं")}</option>
            <option value="unlisted">
              {t("Anyone with the link", "लिंक वाला कोई भी")}
            </option>
            <option value="public">{t("Marketplace", "बाज़ार")}</option>
          </select>
        </label>
        <label>
          {t("Price in rupees (0 for free)", "मूल्य रुपये में (मुफ़्त के लिए ०)")}
          <input
            type="number"
            min="0"
            step="1"
            required
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        <Button disabled={busy}>{t("Save publication", "प्रकाशन सहेजें")}</Button>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}
