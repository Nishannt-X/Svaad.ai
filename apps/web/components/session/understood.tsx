"use client";
/**
 * How Svaad understood it. Each recording session told back in order: what
 * the cook said, what Svaad said and noted, what the camera saw, the pictures
 * it kept, and Svaad's second look after the call with what it fixed. Every
 * value in the recipe can be traced to one of these moments.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { Camera, CheckCircle2, Eye, Image as ImageIcon, MessageCircle, Mic, RefreshCw, Search, ShieldCheck, Sparkles, XCircle } from "lucide-react";
import type { Moment, Provenance, RecipeLedger, SessionStory } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { TopBar } from "@/components/shell/app-shell";
import { Stamp } from "@/components/ui/stamp";
import { SAMPLE_SESSION } from "@/lib/health";
import { NOTE_ICON } from "./live";

const at = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

type Filter = "all" | "cook" | "svaad" | "thinking" | "camera";
const inFilter = (m: Moment, f: Filter) =>
  f === "all" ||
  (f === "cook" && m.kind === "cook") ||
  (f === "svaad" && m.kind === "svaad") ||
  (f === "thinking" && m.kind === "note") ||
  (f === "camera" && (m.kind === "seen" || m.kind === "looked" || m.kind === "photo"));

/** How every value in the recipe is known: amounts, servings and step times. */
function provenanceCounts(l: RecipeLedger): Record<Provenance, number> {
  const c: Record<Provenance, number> = { said: 0, seen: 0, estimated: 0, missing: 0 };
  for (const i of l.ingredients) c[i.quantity.provenance] += 1;
  for (const s of l.steps) if (s.durationSec || s.durationText || s.durationProvenance !== "missing") c[s.durationProvenance] += 1;
  if (l.servings.count || l.servings.text || l.servings.provenance !== "missing") c[l.servings.provenance] += 1;
  return c;
}

export function Understood({ id }: { id: string }) {
  const { t, b, user } = useApp();
  const book = useLoad(() => client.book(id), [id, user?.id]);
  const story = useLoad(() => client.understanding(id), [id, user?.id]);

  if (book.loading || story.loading)
    return (
      <div className="content" role="status" aria-label={t("Loading", "लोड हो रहा है")}>
        <div className="skeleton" style={{ height: 320 }} />
      </div>
    );
  const ledger = book.data?.ledger;
  const sessions = story.data?.sessions ?? [];
  const counts = ledger ? provenanceCounts(ledger) : null;
  const total = counts ? Object.values(counts).reduce((a, n) => a + n, 0) : 0;
  const all = sessions.flatMap((s) => s.moments);
  const asked = all.filter((m) => m.kind === "note" && (m.note === "asked" || m.note === "quiet")).length;
  const filled = all.filter((m) => m.kind === "note" && (m.note === "filled" || m.note === "answered")).length;
  const fixes = sessions.reduce((n, s) => n + (s.review?.fixes.length ?? 0), 0);
  const minutes = Math.max(1, Math.round(sessions.reduce((n, s) => n + (s.durationSec ?? 0), 0) / 60));

  return (
    <div className="us">
      <TopBar title={t("How Svaad understood it", "Svaad ने कैसे समझा")} back={book.data?.access === "owner" && !book.data.sample ? `/review/${id}` : `/book/${id}`} />
      <header className="us-head">
        <p className="label">{t("Behind the recipe", "रेसिपी के पीछे")}</p>
        <h1 className="display h1">{ledger ? b(ledger.dish.name) || t("Your recipe", "आपकी रेसिपी") : t("Your recipe", "आपकी रेसिपी")}</h1>
        <p className="lede">
          {t(
            "Every value in the recipe comes from a moment of the session: something you said, something the camera saw, or Svaad's second look after the call.",
            "रेसिपी की हर बात सत्र के किसी पल से आई है: आपने जो कहा, कैमरे ने जो देखा, या कॉल के बाद Svaad की दूसरी नज़र।",
          )}
        </p>
      </header>

      {sessions.some((s) => s.sessionId === SAMPLE_SESSION) && (
        <p className="us-sample" role="note">
          {t(
            "Sample book: this walkthrough is rebuilt from the book, step by step. A recipe you record shows the real moments of your session, and Svaad's review after the call.",
            "नमूना किताब: यह झलक किताब से ही, चरण-दर-चरण बनाई गई है। आप जो रेसिपी रिकॉर्ड करेंगी, उसमें आपके सत्र के असली पल और कॉल के बाद Svaad की जाँच दिखेगी।",
          )}
        </p>
      )}

      {sessions.length === 0 ? (
        <section className="card us-empty">
          <p>{story.error ? t("This could not be loaded right now.", "अभी यह खुल नहीं पाया।") : t("There is no recorded session for this recipe yet.", "इस रेसिपी का अभी कोई रिकॉर्ड किया हुआ सत्र नहीं है।")}</p>
          <Link href={`/record/${id}`} className="btn secondary">
            <Mic aria-hidden /> {t("Record with Svaad", "Svaad के साथ रिकॉर्ड करें")}
          </Link>
        </section>
      ) : (
        <>
          <section className="us-stats" aria-label={t("At a glance", "एक नज़र में")}>
            {!sessions.some((s) => s.sessionId === SAMPLE_SESSION) && <Stat n={minutes} en="minutes recorded" hi="मिनट रिकॉर्ड" />}
            <Stat n={all.filter((m) => m.kind === "cook").length} en="things you said" hi="बातें आपने कहीं" />
            <Stat n={asked} en="questions Svaad held" hi="सवाल Svaad ने रखे" />
            <Stat n={filled} en="values filled" hi="मात्राएँ भरीं" />
            <Stat n={all.filter((m) => m.kind === "photo").length} en="pictures kept" hi="फ़ोटो रखीं" />
            <Stat n={fixes} en="fixes after the call" hi="कॉल के बाद सुधार" />
          </section>

          {counts && total > 0 && (
            <section className="card us-prov" aria-label={t("Where the values came from", "मात्राएँ कहाँ से आईं")}>
              <h2 className="display h3">{t("Where the values came from", "मात्राएँ कहाँ से आईं")}</h2>
              <div className="us-prov-bar" role="img" aria-label={(Object.keys(counts) as Provenance[]).map((p) => `${p} ${counts[p]}`).join(", ")}>
                {(Object.keys(counts) as Provenance[]).map((p) =>
                  counts[p] ? <span key={p} className={"us-seg " + p} style={{ flexGrow: counts[p] }} title={`${counts[p]}`} /> : null,
                )}
              </div>
              <ul className="us-prov-legend">
                {(Object.keys(counts) as Provenance[]).map((p) => (
                  <li key={p}>
                    <Stamp p={p} /> <strong>{counts[p]}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {[...sessions].reverse().map((s, i) => (
            <SessionBlock key={s.sessionId} s={s} index={sessions.length - i} many={sessions.length > 1} />
          ))}
        </>
      )}
    </div>
  );
}

function Stat({ n, en, hi }: { n: number; en: string; hi: string }) {
  const { t } = useApp();
  return (
    <div className="us-stat">
      <strong>{n}</strong>
      <span>{t(en, hi)}</span>
    </div>
  );
}

function SessionBlock({ s, index, many }: { s: SessionStory; index: number; many: boolean }) {
  const { t, lang } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState(false);
  const shown = useMemo(() => s.moments.filter((m) => inFilter(m, filter)), [s.moments, filter]);
  const LIMIT = 60;
  const list = open ? shown : shown.slice(0, LIMIT);
  const when = s.startedAt
    ? new Date(s.startedAt).toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";
  const filters: [Filter, string, string][] = [
    ["all", "Everything", "सब"],
    ["cook", "You", "आप"],
    ["svaad", "Svaad", "Svaad"],
    ["thinking", "Thinking", "सोच"],
    ["camera", "Camera", "कैमरा"],
  ];

  return (
    <section className="card us-session">
      <header className="us-session-head">
        <h2 className="display h3">
          {s.sessionId === SAMPLE_SESSION ? t("Step by step", "चरण-दर-चरण") : many ? t(`Session ${index}`, `सत्र ${index}`) : t("The session", "सत्र")}
          {when && <small> · {when}</small>}
          {s.durationSec ? <small> · {at(s.durationSec)}</small> : null}
        </h2>
        <div className="us-filters" role="tablist" aria-label={t("Show", "दिखाएँ")}>
          {filters.map(([f, en, hi]) => (
            <button key={f} role="tab" aria-selected={filter === f} className="chip" onClick={() => setFilter(f)}>
              {t(en, hi)}
            </button>
          ))}
        </div>
      </header>

      <ol className="us-line">
        {list.map((m, i) => (
          <MomentRow key={i} m={m} />
        ))}
      </ol>
      {shown.length > LIMIT && (
        <button className="btn quiet" onClick={() => setOpen((o) => !o)}>
          {open ? t("Show less", "कम दिखाएँ") : t(`Show all ${shown.length}`, `सभी ${shown.length} दिखाएँ`)}
        </button>
      )}

      {s.review && <AfterCall r={s.review} />}
    </section>
  );
}

function MomentRow({ m }: { m: Moment }) {
  const { t, lang } = useApp();
  const text = lang === "hi" && m.hi ? m.hi : m.text;
  const NoteIcon = m.note && m.note in NOTE_ICON ? NOTE_ICON[m.note as keyof typeof NOTE_ICON] : Sparkles;
  const Icon = { cook: Mic, svaad: MessageCircle, note: NoteIcon, seen: Eye, looked: Search, photo: Camera }[m.kind];
  const who = { cook: t("You", "आप"), svaad: "Svaad", note: t("Thinking", "सोच"), seen: t("Camera", "कैमरा"), looked: t("Second look", "दूसरी नज़र"), photo: t("Picture", "फ़ोटो") }[m.kind];
  return (
    <li className={"us-m " + m.kind}>
      <time className="us-t">{at(m.t)}</time>
      <span className="us-dot" aria-hidden>
        <Icon size={14} />
      </span>
      <div className="us-body">
        <span className="us-who">{who}</span>
        <p className="us-text">{m.kind === "cook" ? `“${text}”` : text}</p>
        {m.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.imageUrl} alt={text} className={m.kind === "photo" ? "us-photo" : "us-frame"} loading="lazy" />
        )}
      </div>
    </li>
  );
}

function AfterCall({ r }: { r: NonNullable<SessionStory["review"]> }) {
  const { t } = useApp();
  return (
    <div className="us-after">
      <h3 className="display">
        <ShieldCheck aria-hidden /> {t("After the call: Svaad's second look", "कॉल के बाद: Svaad की दूसरी नज़र")}
      </h3>
      <p className="muted">
        {r.status === "running"
          ? t("Running now: an investigator re-reads the whole session and an auditor checks every claim against the moment it cites.", "अभी चल रहा है: एक जाँचकर्ता पूरा सत्र दोबारा पढ़ता है और एक परखने वाला हर बात को उसके पल से मिलाता है।")
          : t("An investigator re-read the whole session; an auditor checked every claim against the moment it cites, round after round until it passed.", "एक जाँचकर्ता ने पूरा सत्र दोबारा पढ़ा; एक परखने वाले ने हर बात को उसके पल से मिलाया, जब तक सब सही न हुआ।")}
      </p>
      {r.rounds.length > 0 && (
        <ol className="us-rounds">
          {r.rounds.map((x) => (
            <li key={x.round} className={x.passed ? "pass" : "fail"}>
              <span className="us-round-n">{t(`Round ${x.round}`, `दौर ${x.round}`)}</span>
              <span>
                <ImageIcon aria-hidden size={14} /> {t(`${x.looks} second look${x.looks === 1 ? "" : "s"}`, `${x.looks} बार दोबारा देखा`)}
              </span>
              <span>
                <Search aria-hidden size={14} /> {t(`${x.issues} doubt${x.issues === 1 ? "" : "s"} raised`, `${x.issues} शंका${x.issues === 1 ? "" : "एँ"}`)}
              </span>
              <span>
                <RefreshCw aria-hidden size={14} /> {t(`${x.repairs} repaired`, `${x.repairs} सुधारे`)}
              </span>
              <span className="us-verdict">
                {x.passed ? <CheckCircle2 aria-hidden size={16} /> : <XCircle aria-hidden size={16} />}
                {x.passed ? t("Passed", "पास") : t("Sent back", "वापस भेजा")}
              </span>
            </li>
          ))}
        </ol>
      )}
      {r.fixes.length > 0 && (
        <>
          <h4>{t("What it fixed", "क्या सुधारा")}</h4>
          <ul className="us-fixes">
            {r.fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </>
      )}
      {r.status === "done" && r.fixes.length === 0 && <p>{t("Nothing needed fixing.", "कुछ सुधारना नहीं पड़ा।")}</p>}
      {r.issues.length > 0 && (
        <details className="us-issues">
          <summary>{t(`Doubt${r.issues.length === 1 ? "" : "s"} in the last round (${r.issues.length})`, `आख़िरी दौर की शंकाएँ (${r.issues.length})`)}</summary>
          <ul>
            {r.issues.map((x, i) => (
              <li key={i}>
                <strong>{x.where}</strong>: {x.problem}
                {x.fix ? <span className="muted"> → {x.fix}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
