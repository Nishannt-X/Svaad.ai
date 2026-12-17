"use client";
import { useState } from "react";
import Image from "next/image";
import { useKitchen } from "@/lib/kitchen-context";
import type { Recipe } from "@/lib/recipes";
import { read, write } from "@/lib/api";
import { Art } from "./common";
import { Ingredients } from "./session";

export function Leaves({
  r,
  page,
  turn,
}: {
  r: Recipe;
  page: number;
  turn: (n: number) => void;
}) {
  const { t, p, user } = useKitchen();
  const key = "family-note." + (user?.id || "guest") + "." + r.id;
  const [note, setNote] = useState(() => read(key, ""));
  const leaf = (n: number, content: React.ReactNode, style = "") => (
    <section
      key={n}
      className={"book-page " + style + (page === n ? " selected" : "")}
    >
      <small>SVAAD.AI · {String(n + 1).padStart(2, "0")}</small>
      {content}
    </section>
  );
  const titles = [
    t("Cover", "मुखपृष्ठ"),
    t("Contents", "विषय सूची"),
    t("In her kitchen", "उनकी रसोई"),
    t("Ingredients", "सामग्री"),
    ...r.steps.map((_, i) => t("Step ", "चरण ") + (i + 1)),
    t("Family notes", "परिवार के नोट्स"),
    t("Colophon", "अंतिम पृष्ठ"),
  ];
  return (
    <article className="book volume">
      {leaf(
        0,
        <div className="cover-layout">
          <div>
            <small>{t("Family cookbook", "परिवार की रसोई")}</small>
            <h1>{r.title[0]}</h1>
            <h2 lang="hi">{r.title[1]}</h2>
            <p>{p(r.cook)}</p>
          </div>
          <Art r={r} />
        </div>,
        "cloth",
      )}
      {leaf(
        1,
        <>
          <h2>Contents · विषय सूची</h2>
          <ol className="contents">
            {titles.slice(2).map((title, i) => (
              <li key={title}>
                <button onClick={() => turn(i + 2)}>
                  {title}
                  <span>{String(i + 3).padStart(2, "0")}</span>
                </button>
              </li>
            ))}
          </ol>
        </>,
      )}
      {leaf(
        2,
        <div className="intro-leaf">
          <div>
            <h2>{p(r.cook)}</h2>
            <small>{t("In her words", "उनके शब्दों में")}</small>
            {r.ledger?.cook.mode === "anonymous" ? (
              <blockquote>“नाम रहने दो। मैगी बनाना सिखाऊँगी।”</blockquote>
            ) : r.id === "dal" ? (
              <blockquote>
                “Listen for the cumin.”
                <br />
                “जीरा चटकने की आवाज़ सुनो।”
              </blockquote>
            ) : null}
            <p>{r.story[0]}</p>
            <p lang="hi">{r.story[1]}</p>
          </div>
          {r.id === "dal" ? (
            <Image
              src="/art/leela.webp"
              width={240}
              height={320}
              alt="Leela · लीला"
            />
          ) : (
            <Art r={r} />
          )}
        </div>,
      )}
      {leaf(
        3,
        <>
          <h2>Ingredients · सामग्री</h2>
          {r.ledger?.servings.text && <p>{r.ledger.servings.text}</p>}
          <Ingredients r={r} />
        </>,
      )}
      {r.steps.map(([en, hi], i) => {
        const step = r.ledger?.steps[i];
        return leaf(
          4 + i,
          <>
            <div className="step-folio">{String(i + 1).padStart(2, "0")}</div>
            <h2>{en}</h2>
            <p lang="hi">{hi}</p>
            {step?.durationText && (
              <p>
                {step.durationText} · {step.durationProvenance}
              </p>
            )}
            {[...(step?.sensoryCues || []), ...(step?.tips || [])].map(
              (cue, k) => (
                <blockquote key={k}>
                  {cue.en}
                  <br />
                  {cue.hi}
                </blockquote>
              ),
            )}
            {step?.photos.map(
              (photo) =>
                photo.url && (
                  <Image
                    key={photo.id}
                    src={photo.url}
                    width={280}
                    height={190}
                    unoptimized
                    alt={
                      photo.caption
                        ? p([photo.caption.en, photo.caption.hi])
                        : t("Step photograph", "चरण की फ़ोटो")
                    }
                  />
                ),
            )}
          </>,
        );
      })}
      {leaf(
        4 + r.steps.length,
        <>
          <h2>Family notes · परिवार के नोट्स</h2>
          <label>
            {t("A memory for your copy", "अपनी प्रति के लिए एक याद")}
            <textarea
              rows={5}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                write(key, e.target.value);
              }}
              placeholder={t(
                "Who taught you this dish?",
                "यह व्यंजन आपको किसने सिखाया?",
              )}
            />
          </label>
          <p className="print-note">{note}</p>
          <small>{t("Saved in this browser.", "इसी ब्राउज़र में सहेजा गया।")}</small>
        </>,
      )}
      {leaf(
        5 + r.steps.length,
        <>
          <h2>{p(r.title)}</h2>
          <p>
            {t("From the kitchen of ", "की रसोई से · ")}
            {p(r.cook)}
          </p>
          <hr />
          <p>English · हिन्दी</p>
          <small>Svaad.ai · Family Recipe Archive</small>
        </>,
        "back-cloth",
      )}
    </article>
  );
}
