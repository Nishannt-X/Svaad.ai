"use client";
/**
 * The pages of a recipe book. Each page is an A5 leaf whose type scales
 * with its width (container units), so the on-screen book, the two-page
 * spread and the printed PDF share one layout.
 */
import type { ReactNode } from "react";
import { Flame, Lock, Timer } from "lucide-react";
import type { RecipeLedger } from "@svaad/contracts";
import { useApp } from "@/lib/app";
import {
  bi,
  formatInr,
  minutes,
  pick,
  quantityText,
  type Bi,
  type Book,
  type Lang,
} from "@/lib/model";
import { Cover, Plate } from "@/components/ui/plate";
import { Stamp } from "@/components/ui/stamp";
import { BrandMark } from "@/components/shell/brand";
import { ButtonLink } from "@/components/ui/button";

type Step = RecipeLedger["steps"][number];
type Ingredient = RecipeLedger["ingredients"][number];

export type PageSpec =
  | { kind: "cover" }
  | { kind: "contents" }
  | { kind: "intro" }
  | { kind: "ingredients"; part: number; parts: number; items: Ingredient[] }
  | { kind: "step"; step: Step }
  | { kind: "notes" }
  | { kind: "locked" }
  | { kind: "back" };

const INGREDIENTS_PER_PAGE = 7;

/** The page sequence for a book. Locked books stop after the contents. */
export function buildPages(book: Book): PageSpec[] {
  const l = book.ledger;
  const pages: PageSpec[] = [{ kind: "cover" }, { kind: "contents" }, { kind: "intro" }];
  if (!book.unlocked) return [...pages, { kind: "locked" }];
  const ing = l.ingredients;
  const parts = Math.max(1, Math.ceil(ing.length / INGREDIENTS_PER_PAGE));
  for (let i = 0; i < parts; i++)
    pages.push({
      kind: "ingredients",
      part: i + 1,
      parts,
      items: ing.slice(i * INGREDIENTS_PER_PAGE, (i + 1) * INGREDIENTS_PER_PAGE),
    });
  for (const step of [...l.steps].sort((a, b) => a.order - b.order))
    pages.push({ kind: "step", step });
  if (l.tips.length || l.steps.some((s) => s.tips.length)) pages.push({ kind: "notes" });
  pages.push({ kind: "back" });
  return pages;
}

/** Primary text in the reader's language, the other script underneath. */
function Both({
  value,
  lang,
  as: Tag = "p",
  className = "",
}: {
  value: Bi | null | undefined;
  lang: Lang;
  as?: "p" | "h1" | "h2" | "h3" | "span" | "div";
  className?: string;
}) {
  if (!value) return null;
  const first = pick(value, lang);
  const other = lang === "hi" ? value.en : value.hi;
  return (
    <Tag className={"both " + className}>
      <span className="first" lang={lang === "hi" ? "hi" : "en"}>
        {first}
      </span>
      {other && other !== first && (
        <span className="second" lang={lang === "hi" ? "en" : "hi"}>
          {other}
        </span>
      )}
    </Tag>
  );
}

const heatLabel: Record<string, Bi> = {
  low: bi("Low flame", "धीमी आँच"),
  medium: bi("Medium flame", "मध्यम आँच"),
  high: bi("High flame", "तेज़ आँच"),
  off: bi("Flame off", "आँच बंद"),
};

export function bookDate(book: Book, lang: Lang) {
  const iso = book.publishedAt || book.ledger.createdAt;
  try {
    return new Date(iso).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch {
    return iso.slice(0, 10);
  }
}

function Folio({ n, book, lang }: { n: number; book: Book; lang: Lang }) {
  return (
    <footer className="folio">
      <span>{pick(book.ledger.dish.name, lang)}</span>
      <span className="num">{n}</span>
    </footer>
  );
}

function Heading({ en, hi, lang }: { en: string; hi: string; lang: Lang }) {
  return (
    <header className="leaf-head">
      <h2 className="leaf-title" lang={lang === "hi" ? "hi" : "en"}>
        {lang === "hi" ? hi : en}
      </h2>
      <p className="leaf-sub" lang={lang === "hi" ? "en" : "hi"}>
        {lang === "hi" ? en : hi}
      </p>
    </header>
  );
}

export function Leaf({
  spec,
  index,
  book,
  pages,
  onJump,
}: {
  spec: PageSpec | undefined;
  index: number;
  book: Book;
  pages: PageSpec[];
  onJump?: (i: number) => void;
}) {
  const { lang } = useApp();
  if (!spec) return <div className="page-leaf leaf-empty" aria-hidden />;
  const l = book.ledger;
  const dark = spec.kind === "cover" || spec.kind === "back";
  let body: ReactNode = null;
  switch (spec.kind) {
    case "cover":
      body = <CoverPage book={book} lang={lang} />;
      break;
    case "contents":
      body = <Contents book={book} pages={pages} lang={lang} onJump={onJump} />;
      break;
    case "intro":
      body = <Intro book={book} lang={lang} />;
      break;
    case "ingredients":
      body = (
        <>
          <Heading en="Ingredients" hi="सामग्री" lang={lang} />
          {spec.parts > 1 && (
            <p className="leaf-note">
              {lang === "hi" ? `भाग ${spec.part} / ${spec.parts}` : `Part ${spec.part} of ${spec.parts}`}
            </p>
          )}
          <ul className="ing-list">
            {spec.items.map((i) => (
              <IngredientRow key={i.id} i={i} lang={lang} />
            ))}
          </ul>
          {spec.part === spec.parts && l.utensils.length > 0 && (
            <div className="utensils">
              <p className="kicker">{lang === "hi" ? "बर्तन · Vessels" : "Vessels · बर्तन"}</p>
              <p>{l.utensils.map((u) => pick(u.name, lang)).join(" · ")}</p>
            </div>
          )}
        </>
      );
      break;
    case "step":
      body = <StepPage step={spec.step} book={book} lang={lang} />;
      break;
    case "notes":
      body = <Notes book={book} lang={lang} />;
      break;
    case "locked":
      body = <Locked book={book} lang={lang} />;
      break;
    case "back":
      body = <BackCover book={book} lang={lang} />;
      break;
  }
  return (
    <article
      className={`page-leaf leaf-${spec.kind}${dark ? " leaf-dark" : ""}`}
      aria-label={lang === "hi" ? `पृष्ठ ${index + 1}` : `Page ${index + 1}`}
    >
      <div className="leaf-in">
        {body}
        {!dark && spec.kind !== "locked" && <Folio n={index + 1} book={book} lang={lang} />}
      </div>
    </article>
  );
}

function CoverPage({ book, lang }: { book: Book; lang: Lang }) {
  const l = book.ledger;
  const cook = pick(book.cookName, lang) || (lang === "hi" ? "घर की रसोई" : "A home kitchen");
  return (
    <div className="cover-page">
      <p className="cover-kicker">
        {lang === "hi" ? `${cook} की रसोई से` : `From the kitchen of ${cook}`}
      </p>
      <div className="cover-arch">
        <Cover art={book.art} cover={book.cover} alt="" sizes="(max-width: 1024px) 80vw, 30vw" />
      </div>
      <h1 className="cover-title" lang="en">
        {l.dish.name.en || l.dish.name.hi}
      </h1>
      {l.dish.name.hi && l.dish.name.hi !== l.dish.name.en && (
        <p className="cover-title-hi" lang="hi">
          {l.dish.name.hi}
        </p>
      )}
      <p className="cover-meta">
        {[pick(book.region, lang), pick(book.category, lang)].filter(Boolean).join(" · ")}
      </p>
      <p className="cover-foot">
        <BrandMark className="cover-mark" />
        <span>Svaad</span>
      </p>
    </div>
  );
}

function Contents({
  book,
  pages,
  lang,
  onJump,
}: {
  book: Book;
  pages: PageSpec[];
  lang: Lang;
  onJump?: (i: number) => void;
}) {
  const rows: { label: string; sub?: string; page: number }[] = [];
  pages.forEach((p, i) => {
    if (p.kind === "intro") rows.push({ label: lang === "hi" ? "उनके शब्दों में" : "In her words", page: i });
    if (p.kind === "ingredients" && p.part === 1)
      rows.push({ label: lang === "hi" ? "सामग्री" : "Ingredients", page: i });
    if (p.kind === "step")
      rows.push({
        label: (lang === "hi" ? "चरण " : "Step ") + p.step.order,
        sub: pick(p.step.action, lang),
        page: i,
      });
    if (p.kind === "notes") rows.push({ label: lang === "hi" ? "परिवार के लिए" : "Family notes", page: i });
    if (p.kind === "locked")
      rows.push({
        label: lang === "hi" ? "पूरी विधि" : "The full method",
        sub: lang === "hi" ? "खरीदने पर खुलेगी" : "Opens after purchase",
        page: i,
      });
  });
  return (
    <>
      <Heading en="Contents" hi="विषय-सूची" lang={lang} />
      <ol className="toc">
        {rows.map((r) => (
          <li key={r.page + r.label}>
            <button
              type="button"
              className="toc-row"
              onClick={() => onJump?.(r.page)}
              tabIndex={onJump ? 0 : -1}
            >
              <span className="toc-label">
                <span>{r.label}</span>
                {r.sub && <small>{r.sub}</small>}
              </span>
              <span className="toc-dots" aria-hidden />
              <span className="toc-page num">{r.page + 1}</span>
            </button>
          </li>
        ))}
      </ol>
      {book.ledger.steps.length > 0 && (
        <p className="leaf-note toc-note">
          {lang === "hi"
            ? `${book.ledger.ingredients.length} सामग्री · ${book.ledger.steps.length} चरण`
            : `${book.ledger.ingredients.length} ingredients · ${book.ledger.steps.length} steps`}
        </p>
      )}
    </>
  );
}

function Intro({ book, lang }: { book: Book; lang: Lang }) {
  const l = book.ledger;
  const story = l.story || l.dish.description;
  const cook = pick(book.cookName, lang);
  return (
    <>
      <Heading en="In her words" hi="उनके शब्दों में" lang={lang} />
      {story ? (
        <blockquote className="intro-quote">
          <Both value={story} lang={lang} />
        </blockquote>
      ) : (
        <p className="leaf-note">
          {lang === "hi" ? "कहानी अभी लिखी नहीं गई।" : "No family story was recorded yet."}
        </p>
      )}
      {cook && <p className="intro-sign">— {cook}</p>}
      <dl className="intro-facts">
        <div>
          <dt>{lang === "hi" ? "कितने लोगों के लिए" : "Serves"}</dt>
          <dd>
            {l.servings.text || l.servings.count || (lang === "hi" ? "बताया नहीं" : "Not said")}
            {l.servings.count && l.servings.text ? <span className="faint"> ({l.servings.count})</span> : null}{" "}
            <Stamp p={l.servings.provenance} />
          </dd>
        </div>
        {l.totalTimeMin ? (
          <div>
            <dt>{lang === "hi" ? "कुल समय" : "Time"}</dt>
            <dd>{minutes(l.totalTimeMin * 60, lang)}</dd>
          </div>
        ) : null}
        {pick(book.region, lang) && (
          <div>
            <dt>{lang === "hi" ? "इलाका" : "Region"}</dt>
            <dd>{pick(book.region, lang)}</dd>
          </div>
        )}
        <div>
          <dt>{lang === "hi" ? "बोली" : "Told in"}</dt>
          <dd>
            {l.language === "hi"
              ? lang === "hi"
                ? "हिन्दी"
                : "Hindi"
              : l.language === "en"
                ? lang === "hi"
                  ? "अंग्रेज़ी"
                  : "English"
                : lang === "hi"
                  ? "हिंग्लिश"
                  : "Hinglish"}
          </dd>
        </div>
      </dl>
    </>
  );
}

function IngredientRow({ i, lang }: { i: Ingredient; lang: Lang }) {
  const q = quantityText(i.quantity);
  return (
    <li className="ing">
      <div className="ing-name">
        <Both value={i.name} lang={lang} />
        {i.prep && <p className="ing-prep">{pick(i.prep, lang)}</p>}
      </div>
      <div className="ing-qty">
        {q.words ? (
          <span className="ing-words">&ldquo;{q.words}&rdquo;</span>
        ) : (
          <span className="ing-words faint">{lang === "hi" ? "मात्रा बाकी" : "Amount missing"}</span>
        )}
        {q.norm && <span className="ing-norm num">{q.norm}</span>}
        <Stamp p={i.quantity.provenance} />
      </div>
    </li>
  );
}

function StepPage({ step, book, lang }: { step: Step; book: Book; lang: Lang }) {
  const total = book.ledger.steps.length;
  const photos = step.photos.filter((p) => p.url);
  const dur = step.durationText || minutes(step.durationSec, lang);
  const ingredients = step.ingredientIds
    .map((id) => book.ledger.ingredients.find((x) => x.id === id))
    .filter((x): x is Ingredient => !!x);
  return (
    <>
      <header className="step-head">
        <span className="step-no num" aria-hidden>
          {step.order}
        </span>
        <span className="step-of">
          {lang === "hi" ? `चरण ${step.order} / ${total}` : `Step ${step.order} of ${total}`}
        </span>
      </header>
      <Both value={step.action} lang={lang} className="step-action" />
      <div className={"step-figure" + (photos.length ? " has-photo" : "")}>
        {photos.length ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photos[0].url!} alt={pick(photos[0].caption, lang) || pick(step.action, lang)} />
        ) : (
          <Plate dish={book.art.startsWith("plate:") ? book.art : "plate:" + (book.ledger.dish.category || "curry")} />
        )}
      </div>
      {(dur || step.heat) && (
        <div className="step-meta">
          {dur && (
            <span className="meta-pill">
              <Timer aria-hidden />
              <span>{step.durationText ? <>&ldquo;{step.durationText}&rdquo;</> : dur}</span>
              {step.durationText && step.durationSec ? <span className="faint num">{minutes(step.durationSec, lang)}</span> : null}
              <Stamp p={step.durationProvenance} />
            </span>
          )}
          {step.heat && (
            <span className="meta-pill">
              <Flame aria-hidden />
              {pick(heatLabel[step.heat], lang)}
            </span>
          )}
        </div>
      )}
      {ingredients.length > 0 && (
        <p className="step-uses">
          <span className="kicker">{lang === "hi" ? "इसमें" : "Uses"}</span>{" "}
          {ingredients.map((i) => pick(i.name, lang)).join(", ")}
        </p>
      )}
      {step.sensoryCues.length > 0 && (
        <div className="cues">
          <p className="kicker">{lang === "hi" ? "कैसे पहचानें · How you know" : "How you know · कैसे पहचानें"}</p>
          <ul>
            {step.sensoryCues.map((c, k) => (
              <li key={k}>
                <Both value={c} lang={lang} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {step.tips.map((tip, k) => (
        <aside key={k} className="tip">
          <p className="kicker">{lang === "hi" ? "उनकी सलाह" : "Her tip"}</p>
          <Both value={tip} lang={lang} />
        </aside>
      ))}
    </>
  );
}

function Notes({ book, lang }: { book: Book; lang: Lang }) {
  const l = book.ledger;
  const tips = [...l.tips.map((t) => t.text), ...l.steps.flatMap((s) => s.tips)];
  const unique = tips.filter((t, i) => tips.findIndex((x) => x.en === t.en && x.hi === t.hi) === i);
  return (
    <>
      <Heading en="Family notes" hi="परिवार के लिए" lang={lang} />
      <ul className="notes-list">
        {unique.map((t, i) => (
          <li key={i}>
            <Both value={t} lang={lang} />
          </li>
        ))}
      </ul>
      <div className="notes-lines" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <p className="leaf-note">
        {lang === "hi" ? "अपनी बातें यहाँ जोड़िए।" : "Room for your own notes."}
      </p>
    </>
  );
}

function Locked({ book, lang }: { book: Book; lang: Lang }) {
  return (
    <div className="locked-page">
      <Lock aria-hidden className="locked-icon" />
      <h2 className="leaf-title">
        {lang === "hi" ? "बाकी किताब आपका इंतज़ार कर रही है" : "The rest of the book is waiting"}
      </h2>
      <p>
        {lang === "hi"
          ? `${book.ledger.ingredients.length} सामग्री उनकी मात्राओं के साथ, ${book.ledger.steps.length} चरण, फ़ोटो, पहचान के संकेत और उनकी सलाह।`
          : `${book.ledger.ingredients.length} ingredients with her amounts, ${book.ledger.steps.length} steps, photos, the signs to look for and her tips.`}
      </p>
      <ButtonLink href={`/market/${book.id}/checkout`} className="no-print">
        {lang === "hi" ? `${formatInr(book.price, lang)} में खरीदें` : `Buy for ${formatInr(book.price, lang)}`}
      </ButtonLink>
      <p className="leaf-note">
        {lang === "hi" ? "हर बिक्री का 80% सीधे रसोइए को।" : "80% of every sale goes to the cook."}
      </p>
    </div>
  );
}

function BackCover({ book, lang }: { book: Book; lang: Lang }) {
  const cook = pick(book.cookName, lang) || (lang === "hi" ? "रसोइए" : "the cook");
  return (
    <div className="back-page">
      <BrandMark className="back-mark" />
      <p className="back-line">
        {lang === "hi"
          ? `${cook} की रसोई में Svaad के साथ रिकॉर्ड की गई, ${bookDate(book, lang)}`
          : `Recorded in ${cook}'s kitchen with Svaad on ${bookDate(book, lang)}`}
      </p>
      <div className="back-legend">
        <p>
          {lang === "hi"
            ? "कोई मात्रा गढ़ी नहीं गई। हर मात्रा पर निशान है:"
            : "No quantity was invented. Each one is marked:"}
        </p>
        <p className="back-stamps">
          <Stamp p="said" />
          <Stamp p="seen" />
          <Stamp p="estimated" />
          <Stamp p="missing" />
        </p>
      </div>
      {book.sample && (
        <p className="back-sample">
          {lang === "hi"
            ? "नमूना किताब। रसोइया और कहानी काल्पनिक हैं।"
            : "Sample book. The cook and her story are fictional."}
        </p>
      )}
      <p className="back-brand">svaad.ai</p>
    </div>
  );
}
