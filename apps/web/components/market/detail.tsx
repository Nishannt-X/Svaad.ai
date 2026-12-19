"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
import Link from "next/link";
import { useState } from "react";
import { Clock, CookingPot, Lock, MapPin, Pencil, Play, Users } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { diets, formatInr, quantityText } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { ButtonLink, Button } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";
import { Stamp } from "@/components/ui/stamp";
import { FamilyTree, hasFamily } from "./shared";
import { NutritionLine } from "@/components/health/line";
import { NutritionCard, useNutrition } from "@/components/health/nutrition";
import { healthOf } from "@/lib/health";

export function Detail({ id }: { id: string }) {
  const { t, b, lang, toast } = useApp();
  const book = useLoad(() => client.book(id), [id]);
  const all = useLoad(() => client.listings({}), []);
  const [cooked, setCooked] = useState<number | null>(null);

  if (book.loading && !book.data)
    return (
      <div className="detail" aria-busy>
        <div className="skeleton" style={{ aspectRatio: "4 / 3" }} />
      </div>
    );
  const x = book.data;
  if (!x)
    return (
      <div className="market-empty">
        <TopBar title={t("Not found", "नहीं मिली")} back="/market" />
        <h1 className="display h2">{book.error ? t("Could not load this book", "यह किताब लोड नहीं हो सकी") : t("This book is not here", "यह किताब यहाँ नहीं है")}</h1>
        {book.error && <button className="btn secondary" onClick={book.reload}>{t("Try again", "फिर कोशिश करें")}</button>}
        <ButtonLink href="/market" variant="secondary">
          {t("Back to the market", "बाज़ार पर लौटें")}
        </ButtonLink>
      </div>
    );

  const l = x.ledger;
  const title = b(l.dish.name);
  const owner = x.access === "owner";
  const count = cooked ?? x.cookedCount;
  const [first, ...rest] = l.steps;

  return (
    <article className="detail">
      <TopBar title={title} back="/market" />
      <div className="detail-grid">
        <div className="detail-art">
          <Cover art={x.art} cover={x.cover} alt={title} priority className="detail-cover" sizes="(max-width: 900px) 100vw, 45vw" />
        </div>
        <div className="detail-main">
          <p className="label detail-kicker">
            {[b(x.region), b(x.category), l.dish.diet ? b(diets[l.dish.diet]) : ""].filter(Boolean).join(" · ")}
          </p>
          <h1 className="display h1 detail-title">{title}</h1>
          {x.sample && <p className="muted">{t("Sample book · fictional cook and activity", "नमूना किताब · काल्पनिक रसोइया और गतिविधि")}</p>}
          {lang === "en" && l.dish.name.hi && <p className="hindi detail-alt">{l.dish.name.hi}</p>}
          <Link href={`/cooks/${x.cookId}`} className="detail-cook">
            {t("Recorded by ", "रिकॉर्ड किया ")}
            <strong>{b(x.cookName)}</strong>
          </Link>

          <ul className="detail-facts">
            {l.totalTimeMin ? (
              <li>
                <Clock aria-hidden />
                {t(`${l.totalTimeMin} min`, `${l.totalTimeMin} मिनट`)}
              </li>
            ) : null}
            {l.servings.text ? (
              <li>
                <Users aria-hidden />
                {l.servings.count ? t(`Serves ${l.servings.count}`, `${l.servings.count} लोगों के लिए`) : l.servings.text}
              </li>
            ) : null}
            {x.region.en && (
              <li>
                <MapPin aria-hidden />
                {b(x.region)}
              </li>
            )}
            <li>
              <CookingPot aria-hidden />
              {t(`Cooked ${count} times`, `${count} बार बनाई गई`)}
            </li>
          </ul>

          <NutritionLine h={healthOf(x)} tags={4} className="detail-health" />

          <div className="detail-cta">
            {owner ? (
              <>
                <p className="detail-own">{t("This is your book", "यह आपकी किताब है")}</p>
                <ButtonLink href={`/book/${x.id}`} variant="primary">
                  <BookOpen />
                  {t("Open the book", "किताब खोलें")}
                </ButtonLink>
                <ButtonLink href={`/publish/${x.id}`} variant="secondary">
                  <Pencil />
                  {t("Price and visibility", "दाम और दिखना")}
                </ButtonLink>
              </>
            ) : x.unlocked && x.access === "buyer" ? (
              <>
                <ButtonLink href={`/book/${x.id}`} variant="primary" size="big">
                  <BookOpen />
                  {t("Open the book", "किताब खोलें")}
                </ButtonLink>
                <ButtonLink href={`/guide/${x.id}`} variant="leaf" size="big">
                  <Play />
                  {t("Cook along", "साथ में बनाएँ")}
                </ButtonLink>
              </>
            ) : (
              <>
                <ButtonLink href={`/market/${x.id}/checkout`} variant="primary" size="big">
                  {x.price ? t(`Buy for ${formatInr(x.price)}`, `${formatInr(x.price)} में खरीदें`) : t("Add to my shelf", "मेरी किताबों में जोड़ें")}
                </ButtonLink>
                {x.unlocked && (
                  <ButtonLink href={`/guide/${x.id}`} variant="secondary" size="big">
                    <Play />
                    {t("Cook along", "साथ में बनाएँ")}
                  </ButtonLink>
                )}
                {x.price > 0 && (
                  <p className="faint detail-split">
                    {t(
                      `${formatInr(Math.round(x.price * 0.8))} of this goes to ${x.cookName.en.split(" ")[0]}`,
                      `इसमें से ${formatInr(Math.round(x.price * 0.8))} ${x.cookName.hi.split(" ")[0]} को जाते हैं`,
                    )}
                  </p>
                )}
              </>
            )}
          </div>

          {l.story && (
            <section className="detail-story">
              <h2 className="section-title">{t("In the cook's words", "उन्हीं के शब्दों में")}</h2>
              <blockquote>“{b(l.story)}”</blockquote>
            </section>
          )}

          <section>
            <div className="ingredient-heading">
              <h2 className="section-title">
                {t("Ingredients", "सामग्री")}
                <span className="section-count">({l.ingredients.length})</span>
              </h2>
              {!x.unlocked && l.ingredients.length > 0 && (
                <p className="ing-locked">
                  <Lock aria-hidden size={16} />
                  {t("Quantities are in the book", "मात्राएँ किताब में हैं")}
                </p>
              )}
            </div>
            <ul className={x.unlocked ? "detail-ingredients" : "detail-ingredients names-only"}>
              {l.ingredients.map((i) => {
                const q = quantityText(i.quantity);
                return (
                  <li key={i.id}>
                    <span className="ing-name">{b(i.name)}</span>
                    {x.unlocked && (
                      <span className="ing-qty">
                        <span>{q.words || t("not said", "बताया नहीं")}</span>
                        {q.norm && <span className="faint">({q.norm})</span>}
                        <Stamp p={i.quantity.provenance} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {first && (
            <section>
              <h2 className="section-title">
                {t("Method", "विधि")}
                <span className="faint section-count">
                  {t(`${l.steps.length} steps`, `${l.steps.length} चरण`)}
                </span>
              </h2>
              <ol className="detail-steps">
                <li>
                  <p>{b(first.action)}</p>
                  {first.sensoryCues[0] && <p className="cue">{b(first.sensoryCues[0])}</p>}
                </li>
                {x.unlocked
                  ? rest.map((s) => (
                      <li key={s.id}>
                        <p>{b(s.action)}</p>
                        {s.sensoryCues[0] && <p className="cue">{b(s.sensoryCues[0])}</p>}
                      </li>
                    ))
                  : rest.length > 0 && (
                      <li className="steps-locked" aria-label={t("Locked steps", "बंद चरण")}>
                        <div className="steps-blur" aria-hidden>
                          {rest.slice(0, 2).map((s) => (
                            <p key={s.id}>{b(s.action)}</p>
                          ))}
                        </div>
                        <div className="steps-lock">
                          <Lock aria-hidden />
                          <p>
                            {t(
                              `${rest.length} more steps, the cook's cues and tips are in the book`,
                              `${rest.length} और चरण, उनके संकेत और सुझाव किताब में हैं`,
                            )}
                          </p>
                        </div>
                      </li>
                    )}
              </ol>
            </section>
          )}

          {x.unlocked && <DetailNutrition id={x.id} version={x.ledger.version} />}

          {x.unlocked && !owner && (
            <section className="cooked-it">
              <p>
                {t("Made it at home? Tell the cook.", "घर पर बनाई? उन्हें बताइए।")}
              </p>
              <Button
                variant="secondary"
                onClick={async () => {
                  const n = await client.markCooked(x.id);
                  setCooked(n);
                  toast(t("Marked as cooked. Thank you.", "बन गई, दर्ज हो गया। धन्यवाद।"), "ok");
                }}
              >
                <CookingPot />
                {t("I cooked it", "मैंने बनाई")}
              </Button>
            </section>
          )}

          {all.data && hasFamily(x, all.data) && <FamilyTree book={x} all={all.data} />}
        </div>
      </div>
    </article>
  );
}

/** The full nutrition card for a book you can open: every number, how it was counted, and the INDB cross-check. */
function DetailNutrition({ id, version }: { id: string; version: number }) {
  const n = useNutrition(id, version);
  return n ? <NutritionCard n={n} className="detail-nutrition" /> : null;
}
