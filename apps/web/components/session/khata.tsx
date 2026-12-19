"use client";
/**
 * The recipe khata: the ledger as a cream notebook page that fills in while
 * she talks. Rows ink in as they arrive; each quantity carries its stamp.
 */
import type { AgentStateValue, Evidence, Photo, Provenance, RecipeLedger } from "@svaad/contracts";
import { Clock, Eye, Flame, Lightbulb, Play } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/lib/app";
import { clockText, minutes, quantityText } from "@/lib/model";
import { Stamp } from "@/components/ui/stamp";

/** `saved`: a recording that is over. Svaad asks by voice, so its open questions are not listed here. */
export function Khata({ ledger, compact = false, saved = false }: { ledger: RecipeLedger | null; compact?: boolean; saved?: boolean }) {
  const { t, b, lang } = useApp();
  if (!ledger || (!ledger.dish.name.en && !ledger.dish.name.hi && !ledger.ingredients.length))
    return (
      <div className="khata-empty">
        <p className="display h3">{t("The page is ready.", "पन्ना तैयार है।")}</p>
        <p className="muted">
          {t("As you cook and talk, the recipe writes itself here in your words.", "जैसे-जैसे आप बनाएँगी और बोलेंगी, रेसिपी यहाँ आपके शब्दों में लिखती जाएगी।")}
        </p>
      </div>
    );
  return <Notebook ledger={ledger} compact={compact} saved={saved} />;
}

/** "4:12" into the session. */
const at = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/** Where a value came from: the cook's words and when, the picture it was seen in, or why it is only an estimate. */
function Why({ ev, p, words }: { ev: Evidence | null | undefined; p?: Provenance; words?: string }) {
  const { t } = useApp();
  const when = ev?.t != null ? at(ev.t) : null;
  const how =
    ev?.via === "review"
      ? t("Found in Svaad's second look at the session", "Svaad ने सत्र दोबारा देखकर पाया")
      : ev?.via === "cook"
        ? t("You added this yourself", "यह आपने खुद जोड़ा")
        : p === "seen" || ev?.frameKey
          ? when
            ? t(`Seen on camera at ${when}`, `${when} पर कैमरे में देखा`)
            : t("Seen on camera", "कैमरे में देखा")
          : when
            ? t(`Said at ${when} into the session`, `सत्र के ${when} पर कहा`)
            : t("Said during the session", "सत्र में कहा");
  return (
    <div className="why" role="note">
      {p === "missing" ? (
        <p>{t("Not said yet. Svaad asks for it during the call.", "अभी बताया नहीं गया। Svaad बातचीत में पूछता है।")}</p>
      ) : (
        <>
          <p className="why-how">{how}</p>
          {ev?.words && <q className="why-words">{ev.words}</q>}
          {ev?.frameUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ev.frameUrl} alt={t("What the camera saw", "कैमरे ने क्या देखा")} className="why-frame" />
          )}
          {p === "estimated" && (
            <p className="why-note">
              {t(
                `Kept as an estimate${words ? `: the cook said “${words}”` : ""}. No number was made up.`,
                `अंदाज़ा माना${words ? `: बताया गया “${words}”` : ""}। कोई संख्या अपने से नहीं जोड़ी गई।`,
              )}
            </p>
          )}
          {!ev && p !== "estimated" && <p className="why-note">{t("From an earlier session.", "पिछले सत्र से।")}</p>}
        </>
      )}
    </div>
  );
}

/** A step picture; when Svaad kept the clip it was taken from, tapping plays it. */
function StepPicture({ p }: { p: Photo }) {
  const { t, b } = useApp();
  const [play, setPlay] = useState(false);
  if (!p.url) return null;
  if (p.clipUrl && play)
    return <video src={p.clipUrl} poster={p.url} className="khata-photo" autoPlay muted playsInline loop onClick={() => setPlay(false)} aria-label={b(p.caption) || t("Step clip", "चरण की वीडियो")} />;
  return p.clipUrl ? (
    <button className="khata-clip" onClick={() => setPlay(true)} aria-label={t("Play the clip", "वीडियो चलाएँ")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={p.url} alt={b(p.caption) || t("Step photo", "चरण की फ़ोटो")} className="khata-photo" />
      <Play aria-hidden className="khata-clip-play" />
    </button>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.url} alt={b(p.caption) || t("Step photo", "चरण की फ़ोटो")} className="khata-photo" />
  );
}

function Notebook({ ledger, compact, saved }: { ledger: RecipeLedger; compact: boolean; saved: boolean }) {
  const { t, b, lang } = useApp();
  // One value's story open at a time.
  const [why, setWhy] = useState<string | null>(null);
  const toggle = (id: string) => setWhy((w) => (w === id ? null : id));
  const other = lang === "hi" ? ledger.dish.name.en : ledger.dish.name.hi;
  const open = ledger.openQuestions.filter((q) => !saved && (!compact || !q.fromBuyers) && (q.status === "open" || q.status === "asked"));
  return (
    <div className={"khata" + (compact ? " compact" : "")}>
      <header className="khata-head">
        <p className="label">{t("Recipe notebook", "रेसिपी की कॉपी")}</p>
        <h2 className="display khata-dish" key={b(ledger.dish.name)}>
          {b(ledger.dish.name) || t("A new recipe", "नई रेसिपी")}
        </h2>
        {other && <p className="khata-dish-alt">{other}</p>}
        <dl className="khata-facts">
          <div>
            <dt>{t("Cook", "बनाने वाली")}</dt>
            <dd>
              {ledger.cook.mode === "named" && ledger.cook.name
                ? ledger.cook.name
                : ledger.cook.mode === "anonymous"
                  ? t("Prefers not to say", "नाम नहीं बताना चाहतीं")
                  : t("Not yet", "अभी नहीं")}
            </dd>
          </div>
          <div>
            <dt>{t("Serves", "कितने लोग")}</dt>
            <dd key={ledger.servings.provenance}>
              {ledger.servings.count ?? (ledger.servings.text || "·")} <Stamp p={ledger.servings.provenance} />
            </dd>
          </div>
        </dl>
      </header>

      <section aria-label={t("Ingredients", "सामग्री")}>
        <h3 className="khata-h">
          {t("Ingredients", "सामग्री")} <span className="num faint">{ledger.ingredients.length}</span>
        </h3>
        <ul className="khata-list">
          {ledger.ingredients.map((i) => {
            const q = quantityText(i.quantity);
            const missing = i.quantity.provenance === "missing";
            return (
              <li key={i.id} className={"khata-row ink-in" + (missing ? " missing" : "") + (why === i.id ? " open" : "")}>
                <span className="khata-name">
                  {b(i.name)}
                  {i.prep && <small>{b(i.prep)}</small>}
                </span>
                <button
                  className="khata-qty"
                  key={i.quantity.provenance + q.words}
                  onClick={() => toggle(i.id)}
                  aria-expanded={why === i.id}
                  title={t("Where did this come from?", "यह कहाँ से आया?")}
                >
                  {q.words ? <q>{q.words}</q> : <em>{saved ? t("Not given", "नहीं बताया") : t("Svaad will ask", "Svaad पूछेगा")}</em>}
                  {q.norm && !missing && <small className="num">{q.norm}</small>}
                  <Stamp p={i.quantity.provenance} className="stamp-in" />
                </button>
                {why === i.id && <Why ev={i.quantity.evidence} p={i.quantity.provenance} words={i.quantity.text} />}
              </li>
            );
          })}
        </ul>
      </section>

      {ledger.steps.length > 0 && (
        <section aria-label={t("Method", "विधि")}>
          <h3 className="khata-h">{t("Method", "विधि")}</h3>
          <ol className="khata-steps">
            {ledger.steps.map((s) => (
              <li key={s.id} className="khata-step ink-in">
                <span className="khata-step-n num">{s.order}</span>
                <div>
                  <button className="khata-step-text" onClick={() => toggle(s.id)} aria-expanded={why === s.id} title={t("Where did this come from?", "यह कहाँ से आया?")}>
                    {b(s.action)}
                  </button>
                  {why === s.id && <Why ev={s.evidence} />}
                  <div className="khata-step-meta">
                    {s.durationSec ? (
                      <span>
                        <Clock aria-hidden size={14} />
                        {minutes(s.durationSec, lang)} {s.durationText && <q>{s.durationText}</q>}
                      </span>
                    ) : null}
                    {s.timedSec ? (
                      <span title={t("Measured by Svaad's clock", "स्वाद की घड़ी से नापा")}>
                        <Clock aria-hidden size={14} />
                        {t("Clock", "घड़ी")} {clockText(s.timedSec, lang)}
                      </span>
                    ) : s.startedAt && !s.cueAt ? (
                      <span>
                        <Clock aria-hidden size={14} />
                        {t("Timing…", "समय चल रहा है…")}
                      </span>
                    ) : null}
                    {s.heat && s.heat !== "off" && (
                      <span>
                        <Flame aria-hidden size={14} />
                        {t({ low: "Low flame", medium: "Medium flame", high: "High flame" }[s.heat], { low: "धीमी आँच", medium: "मध्यम आँच", high: "तेज़ आँच" }[s.heat])}
                      </span>
                    )}
                  </div>
                  {s.sensoryCues.map((c, k) => (
                    <p key={k} className="khata-cue ink-in">
                      <Eye aria-hidden size={14} /> {b(c)}
                    </p>
                  ))}
                  {s.photos.length > 0 && (
                    <div className="khata-photos">
                      {s.photos.map((p) => (
                        <StepPicture key={p.id} p={p} />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {ledger.tips.length > 0 && (
        <section aria-label={t("Tips", "सलाह")}>
          <h3 className="khata-h">{t("Tips", "सलाह")}</h3>
          {ledger.tips.map((tip) => (
            <p key={tip.id} className="khata-tip ink-in">
              <Lightbulb aria-hidden size={16} /> {b(tip.text)}
            </p>
          ))}
        </section>
      )}

      {open.length > 0 && (
        <section className="khata-open" aria-label={t("Still missing", "अभी बाकी")}>
          <h3 className="khata-h">{t("Still missing", "अभी बाकी")}</h3>
          {open.map((q) => (
            <p key={q.id} className="khata-question ink-in">
              {b(q.question)}
              {q.status === "asked" && <span className="khata-asking">{t("Asked", "पूछा")}</span>}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

const stateText: Record<AgentStateValue, [string, string]> = {
  idle: ["Ready", "तैयार"],
  listening: ["Listening", "सुन रहा है"],
  thinking: ["Thinking", "सोच रहा है"],
  speaking: ["Speaking", "बोल रहा है"],
  watching: ["Looking", "देख रहा है"],
};

/**
 * Svaad's presence: a brass katori whose steam is its voice. The steam
 * sways with her voice when listening, curls while thinking, and rises in
 * rings while speaking.
 */
export function Presence({ state, level }: { state: AgentStateValue; level: number }) {
  const { t } = useApp();
  const [en, hi] = stateText[state];
  return (
    <div className={"presence " + state} style={{ "--lvl": level.toFixed(2) } as React.CSSProperties} role="status" aria-live="polite">
      <svg viewBox="0 0 120 120" className="presence-figure" aria-hidden>
        <g className="presence-rings">
          <circle cx="60" cy="74" r="30" />
          <circle cx="60" cy="74" r="30" />
          <circle cx="60" cy="74" r="30" />
        </g>
        <g className="presence-steam">
          <path className="s1" d="M44 58c-6-8 6-12 0-20s4-12 2-18" />
          <path className="s2" d="M60 56c-6-8 6-12 0-20s4-12 2-18" />
          <path className="s3" d="M76 58c-6-8 6-12 0-20s4-12 2-18" />
        </g>
        <g className="presence-dots">
          <circle cx="60" cy="34" r="3" />
          <circle cx="60" cy="34" r="3" />
          <circle cx="60" cy="34" r="3" />
        </g>
        <path d="M24 66h72c0 17-16 30-36 30S24 83 24 66z" className="presence-bowl" />
        <path d="M24 66h72" className="presence-rim" />
        <path d="M34 72c4 10 14 16 26 16" className="presence-shine" />
      </svg>
      <span className="presence-label">
        Svaad <b>{t(en, hi)}</b>
      </span>
    </div>
  );
}
