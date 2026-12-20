"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Camera, Candy, Check, ChevronDown, Citrus, Clock, Cookie, Flame, Milk, Mic, Plus, Salad, ShoppingBasket, Snowflake, Soup,
  Sparkles, Square, X, type LucideIcon,
} from "lucide-react";
import {
  MEALS, MEAL_LABELS, STAPLES_LABEL, TASTES, TASTE_LABELS, mealAt, splitPicks,
  type FridgeItem, type FridgeMatch, type Meal, type Taste,
} from "@svaad/contracts/fridge";
import { serviceMode } from "@/lib/api";
import { useApp } from "@/lib/app";
import { plateFor } from "@/lib/art";
import { ingredientsFromText, mergeIngredients, recipeMatches } from "@/lib/fridge";
import { getMealTimes, subscribeMealTimes } from "@/lib/meal-times";
import { listen } from "@/lib/session/media";
import { NutritionLine } from "@/components/health/line";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";
import { FridgeCamera } from "./camera";
import { InstamartSheet } from "./instamart";

/** One mark per taste, so the choices scan before they are read. */
const TASTE_ICONS: Record<Taste, LucideIcon> = {
  spicy: Flame, sweet: Candy, savory: Soup, tangy: Citrus, crunchy: Cookie, light: Salad, rich: Milk, cooling: Snowflake,
};

export function Fridge({ embedded = false }: { embedded?: boolean }) {
  const { b, lang, t, user } = useApp();
  const [camera, setCamera] = useState(false);
  const [items, setItems] = useState<FridgeItem[]>([]);
  const [query, setQuery] = useState("");
  const [voice, setVoice] = useState(false);
  const [staples, setStaples] = useState(true);
  const [healthierFirst, setHealthier] = useState(true);
  const [craving, setCraving] = useState<Taste | null>(null);
  /** The craving choices fold away behind one row until she opens them. */
  const [moodOpen, setMoodOpen] = useState(false);
  // "auto" follows the clock. The server render has no clock reading (null), so it and the browser agree.
  const [mealChoice, setMeal] = useState<Meal | null | "auto">("auto");
  const clockMeal = useSyncExternalStore(subscribeMealTimes, () => mealAt(new Date(), getMealTimes()), () => null);
  const meal = mealChoice === "auto" ? clockMeal : mealChoice;
  const [results, setResults] = useState<FridgeMatch[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /** The match whose missing ingredients she is ordering on Instamart. */
  const [order, setOrder] = useState<FridgeMatch | null>(null);
  const mic = useRef<(() => void) | null>(null);
  const pending = useRef<AbortController | null>(null);
  // The craving and meal the results on screen were found for.
  const [searched, setSearched] = useState<{ craving: Taste | null; meal: Meal | null }>({ craving: null, meal: null });
  const have = items.filter(i => !i.confirm);

  useEffect(() => () => {
    mic.current?.();
    pending.current?.abort();
  }, []);

  function reset() {
    pending.current?.abort();
    setLoading(false);
    setResults(null);
    setExpanded(false);
    setError("");
  }

  function add(incoming: FridgeItem[]) {
    reset();
    const next = mergeIngredients(items, incoming);
    if (next.length > 80) setError(t("You can match up to 80 ingredients.", "एक बार में 80 सामग्री तक जोड़ें।"));
    setItems(next.slice(0, 80));
    setCamera(false);
  }

  function toggleVoice() {
    if (voice) {
      mic.current?.();
      setVoice(false);
      return;
    }
    setVoice(true);
    setError("");
    mic.current = listen(lang, (text, final) => {
      setQuery(text);
      if (final) {
        mic.current?.();
        setVoice(false);
        add(ingredientsFromText(text));
        setQuery("");
      }
    }, () => {
      setVoice(false);
      setError(t("Voice input unavailable. Check microphone access or type below.", "माइक की अनुमति जाँचें या सामग्री लिखें।"));
    });
  }

  /** Changing the mood re-runs a search already on screen; otherwise it waits for Find recipes. */
  function choose(next: { craving?: Taste | null; meal?: Meal | null }) {
    if (next.craving !== undefined) setCraving(next.craving);
    if (next.meal !== undefined) setMeal(next.meal);
    if (results) void match(next);
  }

  async function match(prefs: { craving?: Taste | null; meal?: Meal | null } = {}) {
    reset();
    const ingredients = mergeIngredients(items, ingredientsFromText(query));
    if (ingredients.length > 80) {
      setError(t("You can match up to 80 ingredients.", "एक बार में 80 सामग्री तक जोड़ें।"));
      return;
    }
    const confirmed = ingredients.filter(item => !item.confirm);
    if (!confirmed.length) {
      setError(t("Add an ingredient first.", "पहले सामग्री जोड़ें।"));
      return;
    }
    setItems(ingredients);
    setQuery("");
    setLoading(true);
    const request = new AbortController();
    pending.current = request;
    // Read the clock now: the page may have sat open across a meal boundary.
    const want = {
      craving: prefs.craving !== undefined ? prefs.craving : craving,
      meal: prefs.meal !== undefined ? prefs.meal : mealChoice === "auto" ? mealAt(new Date(), getMealTimes()) : mealChoice,
    };
    try {
      const found = await recipeMatches({ have: confirmed.map(({ name, key }) => ({ name, key })), staples, healthierFirst, ...want }, lang, request.signal);
      if (!request.signal.aborted) {
        setSearched(want);
        setResults(found);
      }
    } catch {
      if (!request.signal.aborted) setError(t("Couldn’t load recipes. Try again.", "रेसिपी नहीं मिल पाईं। फिर कोशिश करें।"));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className={embedded ? "fridge fridge-inline" : "fridge"}>
      {!embedded && (
        <>
          <h1 className="display h1">{t("What can I make?", "क्या बना सकते हैं?")}</h1>
        </>
      )}
      <section className="fridge-panel card">
        {embedded && <h2 className="display h2">{t("What can I make?", "क्या बना सकते हैं?")}</h2>}
        {!serviceMode ? (
          <>
            <Button variant="leaf" disabled><Camera />{t("Scan your fridge", "फ़्रिज स्कैन करें")}</Button>
            <p className="muted">{t("Camera scans need the live service. In this demo, type or say your ingredients.", "कैमरा स्कैन के लिए लाइव सेवा चाहिए। डेमो में सामग्री लिखें या बोलें।")}</p>
          </>
        ) : !user?.token ? (
          <ButtonLink href={embedded ? "/auth?next=/kitchen" : "/auth?next=/fridge"} variant="leaf"><Camera />{t("Sign in to scan your fridge", "फ़्रिज स्कैन करने के लिए लॉग इन करें")}</ButtonLink>
        ) : camera ? (
          <FridgeCamera onClose={() => setCamera(false)} onFound={add} />
        ) : (
          <>
            <Button size="big" variant="leaf" disabled={voice} onClick={() => setCamera(true)}><Camera />{t("Scan your fridge", "फ़्रिज स्कैन करें")}</Button>
            <p className="muted">{t("Take up to three photos. Svaad sends them to Bedrock for identification and discards them after scanning.", "तीन तक फ़ोटो लें। Svaad पहचान के लिए फ़ोटो Bedrock को भेजता है और स्कैन के बाद उन्हें हटा देता है।")}</p>
          </>
        )}
        <form data-tour="fridge-ingredients" onSubmit={e => { e.preventDefault(); add(ingredientsFromText(query)); setQuery(""); }}>
          <label htmlFor="fridge-add">{t("Add ingredients, separated by commas", "सामग्री जोड़ें, हर नाम के बाद कॉमा लगाएँ")}</label>
          <div className="fridge-row">
            <input id="fridge-add" className="input" placeholder={t("Eggs, onion, tomato", "अंडे, प्याज़, टमाटर")} value={query}
              disabled={voice || camera} onChange={e => setQuery(e.target.value)} />
            <Button size="icon" type="submit" aria-label={t("Add", "जोड़ें")} disabled={!query.trim() || voice || camera}><Plus /></Button>
            <Button size="icon" variant="secondary" disabled={camera} aria-label={voice ? t("Stop listening", "सुनना बंद करें") : t("Say ingredients", "सामग्री बोलें")} onClick={toggleVoice}>
              {voice ? <Square /> : <Mic />}
            </Button>
          </div>
        </form>
        {voice && <p role="status">{t("Listening…", "सुन रही हूँ…")}</p>}
        {items.some(i => i.confirm) && <p>{t("Confirm the highlighted items to count them.", "चिह्नित सामग्री को शामिल करने के लिए पुष्टि करें।")}</p>}
        {!!items.length && <div className="fridge-chips">
          {items.map((item, index) => (
            <span key={index} className={item.confirm ? "uncertain" : ""}>
              {item.confirm && <button disabled={voice} aria-label={t(`Confirm ${b(item.name)}`, `${b(item.name)} की पुष्टि करें`)} onClick={() => {
                reset();
                setItems(items.map(i => i === item ? { ...i, confirm: false } : i));
              }}><Check /></button>}
              {b(item.name)}{item.amountHint && " · " + item.amountHint}
              <button disabled={voice} aria-label={t(`Remove ${b(item.name)}`, `${b(item.name)} हटाएँ`)} onClick={() => {
                reset();
                setItems(items.filter(i => i !== item));
              }}><X /></button>
            </span>
          ))}
        </div>}
        <div className="fridge-prefs">
          <div className="fridge-pref">
            <div className="fridge-pref-head">
              <span id="fridge-meal" className="fridge-pref-label">{t("Cooking for", "किसके लिए बना रहे हैं?")}</span>
              <Link className="fridge-pref-link" href="/me#meal-times"><Clock aria-hidden />{t("Meal times", "खाने का समय")}</Link>
            </div>
            <div className="segmented" role="group" aria-labelledby="fridge-meal">
              {MEALS.map(m => (
                <button key={m} type="button" aria-pressed={meal === m} disabled={loading}
                  onClick={() => choose({ meal: meal === m ? null : m })}>
                  {b(MEAL_LABELS[m].label)}
                </button>
              ))}
            </div>
          </div>
          <div className="fridge-pref">
            <button type="button" className="fridge-pref-row" aria-expanded={moodOpen} aria-controls="fridge-tastes"
              onClick={() => setMoodOpen(!moodOpen)}>
              <span className="fridge-pref-label">{t("Craving something?", "किस चीज़ का मन है?")}</span>
              <span className="fridge-pref-value">
                {craving ? (() => { const Icon = TASTE_ICONS[craving]; return <Icon aria-hidden />; })() : null}
                {craving ? b(TASTE_LABELS[craving].label) : t("Anything", "कुछ भी")}
              </span>
              <ChevronDown className="fridge-pref-chevron" aria-hidden />
            </button>
            {moodOpen && (
              <div id="fridge-tastes" className="fridge-tastes" role="group" aria-label={t("Craving", "मन")}>
                <button type="button" aria-pressed={craving === null} disabled={loading}
                  onClick={() => { setMoodOpen(false); choose({ craving: null }); }}>
                  <Sparkles aria-hidden />{t("Anything", "कुछ भी")}
                </button>
                {TASTES.map(taste => {
                  const Icon = TASTE_ICONS[taste];
                  return (
                    <button key={taste} type="button" aria-pressed={craving === taste} disabled={loading}
                      onClick={() => { setMoodOpen(false); choose({ craving: craving === taste ? null : taste }); }}>
                      <Icon aria-hidden />{b(TASTE_LABELS[taste].label)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <label className="fridge-pref fridge-switch" title={embedded ? b(STAPLES_LABEL) : undefined}>
            <span>
              <span className="fridge-pref-label">{t("Pantry staples at home", "घर का ज़रूरी सामान है")}</span>
              <span className="fridge-pref-note">
                {embedded
                  ? t("Salt, sugar, oil, water and basic spices", "नमक, चीनी, तेल, पानी और आम मसाले")
                  : t("Salt, sugar, oil, water and basic spices (turmeric, chilli, cumin, coriander, mustard seeds, garam masala, pepper, hing)",
                    "नमक, चीनी, तेल, पानी और आम मसाले (हल्दी, मिर्च, जीरा, धनिया, राई, गरम मसाला, काली मिर्च, हींग)")}
              </span>
            </span>
            <input type="checkbox" role="switch" className="switch" checked={staples} onChange={() => { reset(); setStaples(!staples); }} />
          </label>
          <label className="fridge-pref fridge-switch">
            <span className="fridge-pref-label">{t("Healthier first", "पहले सेहतमंद विकल्प")}</span>
            <input type="checkbox" role="switch" className="switch" checked={healthierFirst} onChange={() => { reset(); setHealthier(!healthierFirst); }} />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <Button size="big" disabled={(!have.length && !query.trim()) || loading || voice || camera} onClick={() => match()}>
          {loading ? t("Finding recipes…", "रेसिपी ढूँढ रही हूँ…") : t("Find recipes", "रेसिपी खोजें")}
        </Button>
      </section>
      <div className="fridge-results" aria-live="polite">
        {results && (results.length ? (
          <Suggestions results={results} craving={searched.craving} meal={searched.meal} healthierFirst={healthierFirst}
            embedded={embedded} expanded={expanded} onExpand={() => setExpanded(!expanded)} onOrder={setOrder} />
        ) : <p>{t("No matches yet. Add other ingredients to try again.", "अभी कोई मेल नहीं मिला। कुछ और सामग्री जोड़ें।")}</p>)}
      </div>
      {order && <InstamartSheet dish={order.title} missing={order.missing} onClose={() => setOrder(null)} />}
    </div>
  );
}

/**
 * The dishes that best suit the craving and meal come first, under one
 * heading. Everything else waits in a collapsed "More dishes" section. When
 * nothing suits, the list shows as before. Tags are never shown per dish.
 */
function Suggestions({ results, craving, meal, healthierFirst, embedded, expanded, onExpand, onOrder }: {
  results: FridgeMatch[]; craving: Taste | null; meal: Meal | null; healthierFirst: boolean;
  embedded: boolean; expanded: boolean; onExpand: () => void; onOrder: (m: FridgeMatch) => void;
}) {
  const { t, b } = useApp();
  const { picks, rest, fit } = splitPicks(results, { healthierFirst });
  const want = craving ? TASTE_LABELS[craving].some : null;
  const when = meal ? MEAL_LABELS[meal].for : null;
  const missed = want && fit < 2 ? <p className="muted">{t(`Nothing ${want.en.replace("Something ", "")} with these ingredients.`, `इन सामग्रियों से ${want.hi} नहीं बनेगा।`)}</p> : null;

  if (!picks.length) {
    const shown = embedded && !expanded ? rest.slice(0, 3) : rest;
    return (
      <>
        {missed}
        <Results matches={shown} onOrder={onOrder} />
        {embedded && rest.length > 3 && (
          <Button variant="secondary" aria-expanded={expanded} onClick={onExpand}>
            {expanded ? t("Show fewer recipes", "कम रेसिपी देखें") : t(`Show all ${rest.length} recipes`, `सभी ${rest.length} रेसिपी देखें`)}
          </Button>
        )}
      </>
    );
  }

  const heading = fit === 3 && want && when ? t(`${want.en} ${when.en}`, `${when.hi} ${want.hi}`)
    : fit === 2 && want ? t(`${want.en} for you`, `आपके लिए ${want.hi}`)
    : when ? t(`Picks ${when.en}`, `${when.hi} ये रहीं`) : "";
  return (
    <>
      {missed}
      <h2 className="display h2 fridge-picks-title">{heading}</h2>
      <Results matches={picks} grouped={false} onOrder={onOrder} />
      {!!rest.length && (
        <details className="fridge-more">
          <summary>{t(`More dishes you can make (${rest.length})`, `और रेसिपी जो बन सकती हैं (${rest.length})`)}</summary>
          <Results matches={rest} showNote={false} onOrder={onOrder} />
        </details>
      )}
    </>
  );
}

function Results({ matches, grouped = true, showNote = true, onOrder }: {
  matches: FridgeMatch[]; grouped?: boolean; showNote?: boolean; onOrder: (m: FridgeMatch) => void;
}) {
  const { t, b } = useApp();
  const headings = {
    now: t("Make now", "अभी बनाएँ"),
    few: t("Missing one or two", "एक या दो चीज़ें कम हैं"),
    more: t("With a few more groceries", "थोड़ी और खरीदारी के बाद"),
  };
  return (
    <>
      {showNote && <p className="muted">{t("Matches compare ingredient names. Check quantities before you cook.", "मिलान सामग्री के नाम से है। पकाने से पहले मात्रा जाँच लें।")}</p>}
      {matches.map((m, i) => (
        <div key={m.recipeId}>
          {grouped && matches[i - 1]?.group !== m.group && <h2 className="display h2">{headings[m.group]}</h2>}
          <article className="fridge-match card">
            <Cover art={plateFor(m.title)} sizes="84px" />
            <div>
              <h3 className="display h3">{b(m.title)}</h3>
              <p className="fridge-row muted">{m.cookName}{m.totalTimeMin != null && <><Clock size={15} />{m.totalTimeMin} {t("min", "मिनट")}</>}</p>
              <p>{t(`You have ${m.have} of ${m.need}`, `आपके पास ${m.need} में से ${m.have} हैं`)}
                {!!m.missing.length && t(" · Missing ", " · कम हैं ") + m.missing.map(n => b(n)).join(", ")}</p>
              <NutritionLine h={m.nutrition} />
            </div>
            <div className="fridge-actions">
              {m.access === "locked" ? (
                <ButtonLink variant="secondary" href={`/market/${m.recipeId}`}>{t("View recipe", "रेसिपी देखें")} · ₹{m.price}</ButtonLink>
              ) : (
                <ButtonLink variant="leaf" href={`/guide/${m.recipeId}`}>{t("Cook along", "साथ पकाएँ")}</ButtonLink>
              )}
              {!!m.missing.length && (
                <Button variant="secondary" aria-haspopup="dialog" onClick={() => onOrder(m)}>
                  <ShoppingBasket aria-hidden />
                  {t(`Get ${m.missing.length} missing on Instamart`, `कम पड़ी ${m.missing.length} चीज़ें Instamart से मँगाएँ`)}
                </Button>
              )}
            </div>
          </article>
        </div>
      ))}
    </>
  );
}
