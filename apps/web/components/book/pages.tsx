"use client";
/**
 * The pages of a recipe book. Each page is an A5 leaf whose type scales
 * with its width (container units), so the on-screen book, the two-page
 * spread and the printed PDF share one layout.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Clock, Flame, Heart, Lock, Timer } from "lucide-react";
import type { Nutrition, Range, RecipeLedger } from "@svaad/contracts";
import { fmtRange } from "@/components/health/nutrition";
import { NutritionLine } from "@/components/health/line";
import { healthOf } from "@/lib/health";
import { summarize } from "@svaad/contracts/health";
import { useApp } from "@/lib/app";
import {
  bi,
  formatInr,
  minutes,
  pick,
  clockText,
  honestProvenance,
  quantityText,
  type Bi,
  type Book,
  type Lang,
} from "@/lib/model";
import { Cover } from "@/components/ui/plate";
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
  /** One or two steps; a step with a photo gets a page to itself. */
  | { kind: "steps"; steps: Step[] }
  /** A short recipe on one page: ingredients and every step together. */
  | { kind: "card" }
  | { kind: "notes" }
  /** Estimated nutrition, when there is enough to count. */
  | { kind: "nutrition" }
  | { kind: "locked" }
  | { kind: "back" };

const INGREDIENTS_PER_PAGE = 7;

const hasPhoto = (s: Step) => s.photos.some((p) => p.url);
const sortedSteps = (l: RecipeLedger) => [...l.steps].sort((a, b) => a.order - b.order);

/** Tips said for the whole recipe that no step already shows. */
function looseTips(l: RecipeLedger) {
  const onSteps = new Set(l.steps.flatMap((s) => s.tips.map((t) => t.en + "|" + t.hi)));
  return l.tips.map((t) => t.text).filter((t) => !onSteps.has(t.en + "|" + t.hi));
}

/*
 * Rough page budget, in body lines. A leaf is A5 and sized in container
 * units, so how much fits is the same on a phone, a spread and paper. These
 * estimates decide the layout; Leaf still shrinks text a little if a page
 * comes out longer than estimated.
 */
const PAGE_LINES = 27;
/** The card sets its text a little smaller, so more lines fit. */
const CARD_LINES = 31;
const lines = (text: string | null | undefined, perLine: number) => (text ? Math.ceil(text.length / perLine) : 0);
const both = (b: { en: string; hi: string }, perLine: number) => lines(b.en, perLine) + lines(b.hi, perLine + 10) * 0.9;

function stepLines(s: Step, l: RecipeLedger) {
  const uses = s.ingredientIds.map((id) => l.ingredients.find((i) => i.id === id)?.name.en ?? "").join(", ");
  return (
    2.5 + // number
    both(s.action, 38) * 1.2 +
    (s.durationSec || s.durationText || s.heat || s.timedSec ? 2 : 0) +
    (uses ? 0.5 + lines(uses, 60) : 0) +
    (s.sensoryCues.length ? 1.5 + s.sensoryCues.reduce((n, c) => n + both(c, 46) + 0.3, 0) : 0) +
    s.tips.reduce((n, t) => n + 2 + both(t, 44), 0)
  );
}

function cardLines(l: RecipeLedger) {
  const story = l.story || l.dish.description;
  return (
    3 + // title in both languages
    (story ? 2 + both(story, 52) : 0) +
    1.5 + // serves and time
    3 + // two section labels
    l.ingredients.length * 2.2 +
    l.steps.reduce(
      (n, s) =>
        n + 0.6 + both(s.action, 46) + (s.durationSec || s.durationText || s.heat || s.timedSec ? 1 : 0) +
        s.sensoryCues.reduce((m, c) => m + 0.3 + lines(c.en || c.hi, 50), 0) +
        s.tips.reduce((m, t) => m + 1 + lines(t.en || t.hi, 46), 0),
      0,
    ) +
    looseTips(l).reduce((n, t) => n + 1 + lines(t.en || t.hi, 46), 0) +
    (l.utensils.length ? 1.2 : 0)
  );
}

/** A recipe short enough to read on one card: no photos, and it fits a page. */
const hasNutrition = (book: Book) => !!book.nutrition?.items.some((i) => i.basis !== "none" && i.food);

export function isSimple(l: RecipeLedger) {
  return l.steps.length <= 4 && !l.steps.some(hasPhoto) && cardLines(l) <= CARD_LINES;
}

/**
 * The page sequence. The book grows with the recipe: a simple recipe is a
 * cover and one card; a longer one gets an intro only when there is a story,
 * steps paired two to a page unless a photo needs the room, a notes page only
 * for tips not already on a step, and contents only when there is enough to
 * find. Locked books stop at a preview.
 */
export function buildPages(book: Book): PageSpec[] {
  const l = book.ledger;
  const story = !!(l.story || l.dish.description);
  if (!book.unlocked) return [{ kind: "cover" }, ...(story ? [{ kind: "intro" } as const] : []), { kind: "locked" }];
  const health: PageSpec[] = hasNutrition(book) ? [{ kind: "nutrition" }] : [];
  if (isSimple(l)) return [{ kind: "cover" }, { kind: "card" }, ...health, { kind: "back" }];

  const body: PageSpec[] = [];
  if (story) body.push({ kind: "intro" });
  const ing = l.ingredients;
  const parts = Math.max(1, Math.ceil(ing.length / INGREDIENTS_PER_PAGE));
  for (let i = 0; i < parts; i++)
    body.push({ kind: "ingredients", part: i + 1, parts, items: ing.slice(i * INGREDIENTS_PER_PAGE, (i + 1) * INGREDIENTS_PER_PAGE) });
  let pair: Step[] = [];
  for (const step of sortedSteps(l)) {
    if (hasPhoto(step)) {
      if (pair.length) body.push({ kind: "steps", steps: pair });
      pair = [];
      body.push({ kind: "steps", steps: [step] });
      continue;
    }
    if (pair.length === 1 && stepLines(pair[0], l) + stepLines(step, l) + 1.5 > PAGE_LINES) {
      body.push({ kind: "steps", steps: pair });
      pair = [];
    }
    pair.push(step);
    if (pair.length === 2) {
      body.push({ kind: "steps", steps: pair });
      pair = [];
    }
  }
  if (pair.length) body.push({ kind: "steps", steps: pair });
  if (looseTips(l).length) body.push({ kind: "notes" });
  body.push(...health);
  return [{ kind: "cover" }, ...(body.length > 7 ? [{ kind: "contents" } as const] : []), ...body, { kind: "back" }];
}

/** "In Nishant's words" when the cook is named; never assumes who the cook is. */
function cookWords(book: Book, lang: Lang) {
  const cook = pick(book.cookName, lang);
  if (lang === "hi") return cook ? `${cook} के शब्दों में` : "रसोइए के शब्दों में";
  return cook ? `In ${cook}'s words` : "In the cook's words";
}
function cookTip(book: Book, lang: Lang) {
  const cook = pick(book.cookName, lang);
  if (lang === "hi") return cook ? `${cook} की सलाह` : "रसोइए की सलाह";
  return cook ? `${cook}'s tip` : "Cook's tip";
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
  const inner = useRef<HTMLDivElement>(null);
  // Safety net for estimates: shrink the text in small steps until the page fits.
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.removeProperty("--fit");
    // Too long means past the page, or running into the footer line.
    const tooLong = () => {
      const folio = el.querySelector<HTMLElement>(".folio");
      const last = folio?.previousElementSibling;
      const clash = !!folio && !!last && last.getBoundingClientRect().bottom > folio.getBoundingClientRect().top;
      return el.scrollHeight > el.clientHeight + 1 || clash;
    };
    for (let fit = 0.95; tooLong() && fit >= 0.75; fit -= 0.05) el.style.setProperty("--fit", fit.toFixed(2));
  });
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
    case "steps":
      body = (
        <div className={"steps-page" + (spec.steps.length > 1 ? " two" : "")}>
          {spec.steps.map((st) => (
            <section key={st.id} className="step-block">
              <StepPage step={st} book={book} lang={lang} />
            </section>
          ))}
        </div>
      );
      break;
    case "card":
      body = <Card book={book} lang={lang} />;
      break;
    case "notes":
      body = <Notes book={book} lang={lang} />;
      break;
    case "nutrition":
      body = book.nutrition ? <NutritionPage n={book.nutrition} lang={lang} /> : null;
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
      <div className="leaf-in" ref={inner}>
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
      <div className="blueprint-masthead"><span>SVAAD / {lang === "hi" ? "नुस्ख़ा" : "RECIPE"}</span><span>{String(l.steps.length).padStart(2, "0")} {lang === "hi" ? "चरण" : "STEPS"}</span></div>
      <h1 className="cover-title" lang="en">
        {l.dish.name.en || l.dish.name.hi}
      </h1>
      {l.dish.name.hi && l.dish.name.hi !== l.dish.name.en && (
        <p className="cover-title-hi" lang="hi">
          {l.dish.name.hi}
        </p>
      )}
      <div className="blueprint-facts">
        <div><span>{lang === "hi" ? "समय" : "TIME"}</span><strong>{l.totalTimeMin ? minutes(l.totalTimeMin * 60, lang) : "—"}</strong></div>
        <div><span>{lang === "hi" ? "परोसें" : "SERVES"}</span><strong>{l.servings.count || l.servings.text || "—"}</strong></div>
        <div><span>{lang === "hi" ? "सामग्री" : "INGREDIENTS"}</span><strong>{l.ingredients.length}</strong></div>
      </div>
      <div className="blueprint-image"><Cover art={book.art} cover={book.cover} alt="" sizes="(max-width: 1024px) 80vw, 30vw" /></div>
      <p className="cover-kicker">{lang === "hi" ? `${cook} की रसोई से` : `From the kitchen of ${cook}`}</p>
      <p className="cover-meta">{[pick(book.region, lang), pick(book.category, lang)].filter(Boolean).join(" · ")}</p>
      <NutritionLine h={book.nutrition ? summarize(book.nutrition) : healthOf(book)} tags={0} className="cover-health" />
      <p className="cover-foot"><BrandMark className="cover-mark" /><span>svaad.ai</span></p>
    </div>
  );
}

/** The complete recipe on one continuous sheet. */
export function RecipeSheet({ book }: { book: Book }) {
  const { lang } = useApp();
  const l = book.ledger;
  const steps = sortedSteps(l);
  const [activeStepId, setActiveStepId] = useState(steps[0]?.id);
  const stepRows = useRef<Record<string, HTMLLIElement | null>>({});
  const selectStep = (id: string) => {
    setActiveStepId(id);
    stepRows.current[id]?.scrollIntoView({ block: "nearest" });
  };
  const linkedIngredients = new Set(steps.flatMap(step => step.ingredientIds));
  const firstUse = new Set<string>();
  const rows = steps.map(step => {
    const ingredients = [...new Set(step.ingredientIds)]
      .filter(id => !firstUse.has(id))
      .map(id => l.ingredients.find(i => i.id === id))
      .filter((i): i is Ingredient => !!i);
    ingredients.forEach(i => firstUse.add(i.id));
    return { step, ingredients };
  });
  return <article className="recipe-sheet">
    <header className="sheet-header">
      <div className="sheet-mast"><span>SVAAD / {String(steps.length).padStart(2, "0")}</span><span>{lang === "hi" ? "रेसिपी ब्लूप्रिंट" : "RECIPE BLUEPRINT™"}</span></div>
      <Both value={l.dish.name} lang={lang} as="h1" className="sheet-title" />
      <dl className="sheet-facts">
        <div><dt>{lang === "hi" ? "कुल समय" : "Total time"}</dt><dd>{l.totalTimeMin ? minutes(l.totalTimeMin * 60, lang) : "—"}</dd></div>
        <div><dt>{lang === "hi" ? "परोसें" : "Serves"}</dt><dd>{l.servings.count || l.servings.text || "—"}</dd></div>
        <div><dt>{lang === "hi" ? "चरण" : "Steps"}</dt><dd>{steps.length}</dd></div>
        <div><dt>{lang === "hi" ? "सामग्री" : "Ingredients"}</dt><dd>{l.ingredients.length}</dd></div>
      </dl>
      {l.utensils.length > 0 && <p className="sheet-utensils"><strong>{lang === "hi" ? "बर्तन" : "Equipment"}</strong> {l.utensils.map(u => pick(u.name, lang)).join(" · ")}</p>}
    </header>
    {steps.length > 0 && <nav className="sheet-step-nav no-print" aria-label={lang === "hi" ? "चरण चुनें" : "Select a recipe step"}>
      {steps.map((step, index) => <button key={step.id} type="button" aria-pressed={activeStepId === step.id} onClick={() => selectStep(step.id)}>
        <span>{String(index + 1).padStart(2, "0")}</span><small>{pick(step.action, lang)}</small>
      </button>)}
    </nav>}
    <ol className="sheet-rows">{rows.map(({ step, ingredients }, index) => {
          const photo = step.photos.find(p => p.url);
          const duration = step.durationText || minutes(step.durationSec, lang);
          return <li key={step.id} ref={node => { stepRows.current[step.id] = node; }} className={"sheet-step" + (activeStepId === step.id ? " selected" : "")}>
            <div className="sheet-step-ingredients" data-label={lang === "hi" ? "सामग्री" : "INGREDIENTS"}>
              {ingredients.length > 0 ? <ul>{ingredients.map(i => <IngredientRow key={i.id} i={i} lang={lang} />)}</ul> : <span className="sheet-no-new">{lang === "hi" ? "पहले दी गई सामग्री" : "From the ingredients above"}</span>}
            </div>
            <div className="sheet-step-content">
              <div className="sheet-method-head">
                <button type="button" className="sheet-step-select no-print" onClick={() => selectStep(step.id)} aria-label={lang === "hi" ? `चरण ${index + 1} चुनें` : `Select step ${index + 1}`}>{String(index + 1).padStart(2, "0")}</button>
                <span className="sheet-step-print-no" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <div><span className="sheet-step-label">{lang === "hi" ? `चरण ${index + 1}` : `STEP ${index + 1}`}</span><Both value={step.action} lang={lang} as="h2" /></div>
              </div>
              {(duration || step.heat || step.timedSec) && <p className="sheet-step-meta">{duration && <span><Timer aria-hidden />{duration}</span>}{step.heat && <span><Flame aria-hidden />{pick(heatLabel[step.heat], lang)}</span>}{step.timedSec && <span><Clock aria-hidden />{clockText(step.timedSec, lang)}</span>}</p>}
              {step.sensoryCues.map((cue, index) => <p className="sheet-cue" key={index}><strong>{lang === "hi" ? "पहचान" : "Look for"}</strong> {pick(cue, lang)}</p>)}
              {step.tips.map((tip, index) => <p className="sheet-tip" key={index}>{pick(tip, lang)}</p>)}
              {photo && <figure className="sheet-photo">
                {/* Captured photo URLs can be presigned or local data URLs. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url!} alt={pick(photo.caption, lang) || pick(step.action, lang)} />
                {pick(photo.caption, lang) && <figcaption>{pick(photo.caption, lang)}</figcaption>}
              </figure>}
            </div>
          </li>;
        })}</ol>
    <div className="sheet-finish"><span>{lang === "hi" ? "विधि पूरी" : "RECIPE COMPLETE"}</span><ArrowRight aria-hidden /><Heart aria-hidden /><strong>{lang === "hi" ? "आनंद लें!" : "ENJOY!"}</strong></div>
    {l.ingredients.some(i => !linkedIngredients.has(i.id)) && <div className="sheet-extra"><strong>{lang === "hi" ? "इनकी सामग्री का चरण दर्ज नहीं है" : "No step recorded for these ingredients"}</strong><ul>{l.ingredients.filter(i => !linkedIngredients.has(i.id)).map(i => <IngredientRow key={i.id} i={i} lang={lang} />)}</ul></div>}
    {looseTips(l).length > 0 && <aside className="sheet-notes"><h2>{lang === "hi" ? "ख़ास बातें" : "Notes"}</h2><ul>{looseTips(l).map((tip, index) => <li key={index}>{pick(tip, lang)}</li>)}</ul></aside>}
    <footer className="sheet-footer"><span>{lang === "hi" ? `${pick(book.cookName, lang)} की रसोई से` : `From ${pick(book.cookName, lang)}'s kitchen`}</span><span>svaad.ai · {book.sample ? (lang === "hi" ? "नमूना" : "Sample") : pick(book.region, lang)}</span></footer>
  </article>;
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
    if (p.kind === "intro") rows.push({ label: cookWords(book, lang), page: i });
    if (p.kind === "ingredients" && p.part === 1)
      rows.push({ label: lang === "hi" ? "सामग्री" : "Ingredients", page: i });
    if (p.kind === "steps")
      for (const st of p.steps)
        rows.push({
          label: (lang === "hi" ? "चरण " : "Step ") + st.order,
          sub: pick(st.action, lang),
          page: i,
        });
    if (p.kind === "notes") rows.push({ label: lang === "hi" ? "परिवार के लिए" : "Family notes", page: i });
    if (p.kind === "nutrition") rows.push({ label: lang === "hi" ? "पोषण" : "Nutrition", page: i });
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
      <Heading en={cookWords(book, "en")} hi={cookWords(book, "hi")} lang={lang} />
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
            <Servings l={l} lang={lang} />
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

/** How long the step really took, measured by Svaad's clock while the cook made it. */
function Timed({ sec, lang, className }: { sec: number; lang: Lang; className?: string }) {
  return (
    <span className={className} title={lang === "hi" ? "बनाते समय स्वाद की घड़ी से नापा" : "Measured by Svaad's clock while the cook made it"}>
      <Clock aria-hidden /> {lang === "hi" ? "लगा" : "Took"} {clockText(sec, lang)}
    </span>
  );
}

/** Servings, with an honest stamp: "थोड़ा सा" is not a stated number of people. */
function Servings({ l, lang }: { l: RecipeLedger; lang: Lang }) {
  const s = l.servings;
  if (!s.text && !s.count) return <>{lang === "hi" ? "बताया नहीं" : "Not said"}</>;
  return (
    <>
      {s.text || s.count}
      {s.count && s.text ? <span className="faint"> ({s.count})</span> : null} <Stamp p={honestProvenance(s.provenance, s.text, s.count)} />
    </>
  );
}

/** A short recipe on one page: a line about it, what goes in, and the steps in order. */
function Card({ book, lang }: { book: Book; lang: Lang }) {
  const l = book.ledger;
  const story = l.story || l.dish.description;
  const cook = pick(book.cookName, lang);
  const tips = looseTips(l);
  const facts = [
    l.servings.count || l.servings.text ? <span key="s"><span className="kicker">{lang === "hi" ? "कितने लोग" : "Serves"}</span> <Servings l={l} lang={lang} /></span> : null,
    l.totalTimeMin ? <span key="t"><span className="kicker">{lang === "hi" ? "समय" : "Time"}</span> {minutes(l.totalTimeMin * 60, lang)}</span> : null,
  ].filter(Boolean);
  return (
    <div className="card-page">
      <Both value={l.dish.name} lang={lang} as="h2" className="card-title" />
      {story && (
        <blockquote className="card-quote">
          <Both value={story} lang={lang} />
          {cook && <span className="card-sign">— {cook}</span>}
        </blockquote>
      )}
      {facts.length > 0 && <p className="card-facts">{facts}</p>}
      <section>
        <p className="kicker">{lang === "hi" ? "सामग्री · Ingredients" : "Ingredients · सामग्री"}</p>
        <ul className="ing-list card-ing">
          {l.ingredients.map((i) => (
            <IngredientRow key={i.id} i={i} lang={lang} />
          ))}
        </ul>
      </section>
      <section>
        <p className="kicker">{lang === "hi" ? "विधि · Method" : "Method · विधि"}</p>
        <ol className="card-steps">
          {sortedSteps(l).map((st) => {
            const dur = st.durationText || minutes(st.durationSec, lang);
            return (
              <li key={st.id}>
                <span className="card-no num">{st.order}</span>
                <div>
                  <Both value={st.action} lang={lang} />
                  {(dur || st.heat || st.timedSec) && (
                    <p className="card-meta">
                      {dur && (
                        <span>
                          <Timer aria-hidden /> {st.durationText ? <>&ldquo;{st.durationText}&rdquo;</> : dur}{" "}
                          <Stamp p={honestProvenance(st.durationProvenance, st.durationText, st.durationSec)} />
                        </span>
                      )}
                      {st.heat && (
                        <span>
                          <Flame aria-hidden /> {pick(heatLabel[st.heat], lang)}
                        </span>
                      )}
                      {st.timedSec ? <Timed sec={st.timedSec} lang={lang} /> : null}
                    </p>
                  )}
                  {st.sensoryCues.map((c, k) => (
                    <p key={k} className="card-cue">
                      <span className="kicker">{lang === "hi" ? "पहचान" : "How you know"}</span> {pick(c, lang)}
                    </p>
                  ))}
                  {st.tips.map((t, k) => (
                    <p key={k} className="card-tip">
                      <span className="kicker">{cookTip(book, lang)}</span> {pick(t, lang)}
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      {tips.map((t, k) => (
        <p key={k} className="card-tip">
          <span className="kicker">{cookTip(book, lang)}</span> {pick(t, lang)}
        </p>
      ))}
      {l.utensils.length > 0 && (
        <p className="card-utensils">
          <span className="kicker">{lang === "hi" ? "बर्तन" : "Vessels"}</span> {l.utensils.map((u) => pick(u.name, lang)).join(" · ")}
        </p>
      )}
    </div>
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
        <Stamp p={honestProvenance(i.quantity.provenance, q.words, i.quantity.amount)} />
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
      {photos.length > 0 && (
        // A step shows its own photo, never a stand-in picture of some other dish.
        <div className="step-figure has-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photos[0].url!} alt={pick(photos[0].caption, lang) || pick(step.action, lang)} />
        </div>
      )}
      {(dur || step.heat || step.timedSec) && (
        <div className="step-meta">
          {dur && (
            <span className="meta-pill">
              <Timer aria-hidden />
              <span>{step.durationText ? <>&ldquo;{step.durationText}&rdquo;</> : dur}</span>
              {step.durationText && step.durationSec ? <span className="faint num">{minutes(step.durationSec, lang)}</span> : null}
              <Stamp p={honestProvenance(step.durationProvenance, step.durationText, step.durationSec)} />
            </span>
          )}
          {step.heat && (
            <span className="meta-pill">
              <Flame aria-hidden />
              {pick(heatLabel[step.heat], lang)}
            </span>
          )}
          {step.timedSec ? <Timed sec={step.timedSec} lang={lang} className="meta-pill timed" /> : null}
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
          <p className="kicker">{cookTip(book, lang)}</p>
          <Both value={tip} lang={lang} />
        </aside>
      ))}
    </>
  );
}

function Notes({ book, lang }: { book: Book; lang: Lang }) {
  const tips = looseTips(book.ledger);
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

function NutritionPage({ n, lang }: { n: Nutrition; lang: Lang }) {
  const hi = lang === "hi";
  const v = n.servings ? n.perServing : n.whole;
  const rows: [string, string, Range, string][] = [
    ["Energy", "ऊर्जा", v.kcal, "kcal"],
    ["Protein", "प्रोटीन", v.protein, "g"],
    ["Carbohydrate", "कार्बोहाइड्रेट", v.carbs, "g"],
    ["Fat", "फ़ैट", v.fat, "g"],
    ["Saturated fat", "सैचुरेटेड फ़ैट", v.satFat, "g"],
    ["Sugar", "शक्कर", v.sugar, "g"],
    ["Fibre", "फ़ाइबर", v.fibre, "g"],
    ["Sodium", "सोडियम", v.sodium, "mg"],
  ];
  const servings = n.servings ? fmtRange(n.servings) : "";
  const notes = n.highlights.filter((h) => h.kind !== "info").slice(0, 3);
  const ifct = n.items.some((i) => i.db === "IFCT 2017");
  return (
    <>
      <Heading en="Nutrition" hi="पोषण" lang={lang} />
      <p className="leaf-note">
        {n.servings
          ? hi
            ? `एक हिस्सा (${servings} लोगों के लिए) · अनुमान, दायरे में`
            : `Per serving (serves ${servings}) · estimated, as a range`
          : hi
            ? "पूरी डिश · अनुमान, दायरे में"
            : "Whole dish · estimated, as a range"}
      </p>
      <table className="nut-table">
        <tbody>
          {rows.map(([en, h, r, unit]) => (
            <tr key={en}>
              <th scope="row">{hi ? h : en}</th>
              <td>{fmtRange(r, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(notes.length > 0 || n.swaps.length > 0) && (
        <ul className="notes-list nut-book-notes">
          {notes.map((h, i) => (
            <li key={"h" + i}>{pick(h.text, lang)}</li>
          ))}
          {n.swaps.slice(0, 2).map((s, i) => (
            <li key={"s" + i}>{pick(s, lang)}</li>
          ))}
        </ul>
      )}
      <p className="leaf-note nut-book-src">
        {ifct
          ? hi
            ? "इस रेसिपी की हर कच्ची सामग्री से गिना गया: भारतीय खाद्य संरचना तालिका 2017 (NIN, ICMR), कुछ चीज़ें USDA और इंडियन न्यूट्रिएंट डेटाबैंक से। सामान्य जानकारी, डॉक्टरी सलाह नहीं।"
            : "Worked out from each raw ingredient: Indian Food Composition Tables 2017 (NIN, ICMR), a few foods from USDA and the Indian Nutrient Databank. General information, not medical advice."
          : hi
            ? "इस रेसिपी की हर कच्ची सामग्री से गिना गया (USDA FoodData Central)। सामान्य जानकारी, डॉक्टरी सलाह नहीं।"
            : "Worked out from each raw ingredient (USDA FoodData Central). General information, not medical advice."}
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
          : `${book.ledger.ingredients.length} ingredients with the cook's own amounts, ${book.ledger.steps.length} steps, photos, the signs to look for and the cook's tips.`}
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
            : "Sample book. The cook and the story are fictional."}
        </p>
      )}
      <p className="back-brand">svaad.ai</p>
    </div>
  );
}
