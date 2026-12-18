"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Check, Clock, Mic, Plus, Square, X } from "lucide-react";
import { STAPLES_LABEL, type FridgeItem, type FridgeMatch } from "@svaad/contracts/fridge";
import { serviceMode } from "@/lib/api";
import { useApp } from "@/lib/app";
import { plateFor } from "@/lib/art";
import { ingredientsFromText, mergeIngredients, recipeMatches } from "@/lib/fridge";
import { listen } from "@/lib/session/media";
import { NutritionLine } from "@/components/health/line";
import { TopBar } from "@/components/shell/app-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";
import { FridgeCamera } from "./camera";

export function Fridge() {
  const { b, lang, t, user } = useApp();
  const [camera, setCamera] = useState(false);
  const [items, setItems] = useState<FridgeItem[]>([]);
  const [query, setQuery] = useState("");
  const [voice, setVoice] = useState(false);
  const [staples, setStaples] = useState(true);
  const [healthierFirst, setHealthier] = useState(true);
  const [results, setResults] = useState<FridgeMatch[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const mic = useRef<(() => void) | null>(null);
  const pending = useRef<AbortController | null>(null);
  const have = items.filter(i => !i.confirm);

  useEffect(() => () => {
    mic.current?.();
    pending.current?.abort();
  }, []);

  function reset() {
    pending.current?.abort();
    setLoading(false);
    setResults(null);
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

  async function match() {
    reset();
    setLoading(true);
    const request = new AbortController();
    pending.current = request;
    try {
      const found = await recipeMatches({ have: have.map(({ name, key }) => ({ name, key })), staples, healthierFirst }, lang, request.signal);
      if (!request.signal.aborted) setResults(found);
    } catch {
      if (!request.signal.aborted) setError(t("Couldn’t load recipes. Try again.", "रेसिपी नहीं मिल पाईं। फिर कोशिश करें।"));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="fridge">
      <TopBar back="/kitchen" title={t("Kitchen", "रसोई")} />
      <h1 className="display h1">{t("What can I make?", "क्या बना सकते हैं?")}</h1>
      <div className="fridge-panel card">
        {!serviceMode ? (
          <p>{t("Try the sample recipes by saying or typing ingredients. Camera scans need the live service.", "बोलकर या लिखकर नमूना रेसिपी खोजें। कैमरा स्कैन के लिए लाइव सेवा चाहिए।")}</p>
        ) : !user?.token ? (
          <ButtonLink href="/auth?next=/fridge" variant="leaf"><Camera />{t("Sign in to scan your fridge", "फ़्रिज स्कैन करने के लिए लॉग इन करें")}</ButtonLink>
        ) : camera ? (
          <FridgeCamera onClose={() => setCamera(false)} onFound={add} />
        ) : (
          <>
            <Button size="big" variant="leaf" disabled={voice} onClick={() => setCamera(true)}><Camera />{t("Scan your fridge", "फ़्रिज स्कैन करें")}</Button>
            <p className="muted">{t("Take up to three photos. Svaad sends them to Bedrock for identification and discards them after scanning.", "तीन तक फ़ोटो लें। Svaad पहचान के लिए फ़ोटो Bedrock को भेजता है और स्कैन के बाद उन्हें हटा देता है।")}</p>
          </>
        )}
        <form onSubmit={e => { e.preventDefault(); add(ingredientsFromText(query)); setQuery(""); }}>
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
        <label><input type="checkbox" checked={staples} onChange={() => { reset(); setStaples(!staples); }} />{b(STAPLES_LABEL)}</label>
        <label><input type="checkbox" checked={healthierFirst} onChange={() => { reset(); setHealthier(!healthierFirst); }} />{t("Healthier first", "पहले सेहतमंद विकल्प")}</label>
        {error && <p role="alert">{error}</p>}
        <Button size="big" disabled={!have.length || loading || voice || camera || !!query.trim()} onClick={match}>
          {loading ? t("Finding recipes…", "रेसिपी ढूँढ रही हूँ…") : t("Find recipes", "रेसिपी खोजें")}
        </Button>
      </div>
      <div aria-live="polite">
        {results && (results.length ? <Results matches={results} /> : <p>{t("No matches yet. Add other ingredients to try again.", "अभी कोई मेल नहीं मिला। कुछ और सामग्री जोड़ें।")}</p>)}
      </div>
    </div>
  );
}

function Results({ matches }: { matches: FridgeMatch[] }) {
  const { t, b } = useApp();
  const headings = {
    now: t("Make now", "अभी बनाएँ"),
    few: t("Missing one or two", "एक या दो चीज़ें कम हैं"),
    more: t("With a few more groceries", "थोड़ी और खरीदारी के बाद"),
  };
  return (
    <>
      <p className="muted">{t("Matches compare ingredient names. Check quantities before you cook.", "मिलान सामग्री के नाम से है। पकाने से पहले मात्रा जाँच लें।")}</p>
      {matches.map((m, i) => (
        <div key={m.recipeId}>
          {matches[i - 1]?.group !== m.group && <h2 className="display h2">{headings[m.group]}</h2>}
          <article className="fridge-match card">
            <Cover art={plateFor(m.title)} sizes="84px" />
            <div>
              <h3 className="display h3">{b(m.title)}</h3>
              <p className="fridge-row muted">{m.cookName}{m.totalTimeMin != null && <><Clock size={15} />{m.totalTimeMin} {t("min", "मिनट")}</>}</p>
              <p>{t(`You have ${m.have} of ${m.need}`, `आपके पास ${m.need} में से ${m.have} हैं`)}
                {!!m.missing.length && t(" · Missing ", " · कम हैं ") + m.missing.map(n => b(n)).join(", ")}</p>
              <NutritionLine h={m.nutrition} />
            </div>
            {m.access === "locked" ? (
              <ButtonLink variant="secondary" href={`/market/${m.recipeId}`}>{t("View recipe", "रेसिपी देखें")} · ₹{m.price}</ButtonLink>
            ) : (
              <ButtonLink variant="leaf" href={`/guide/${m.recipeId}`}>{t("Cook along", "साथ पकाएँ")}</ButtonLink>
            )}
          </article>
        </div>
      ))}
    </>
  );
}
