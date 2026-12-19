"use client";
import { useEffect, useRef, useState } from "react";
import { Mic, Upload } from "lucide-react";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { formatInr, PAYOUT_SHARE, type EarningsView } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { ButtonLink } from "@/components/ui/button";

export function Earnings() {
  const { t, b, user, lang } = useApp();
  const e = useLoad(() => client.earnings(), [user?.id]);

  if (!user)
    return (
      <div className="narrow market-empty">
        <TopBar title={t("Earnings", "कमाई")} />
        <h1 className="display h2">{t("Sign in to see what your books earn", "अपनी किताबों की कमाई देखने के लिए लॉग इन करें")}</h1>
        <ButtonLink href="/auth?next=/earnings" size="big">{t("Sign in", "लॉग इन")}</ButtonLink>
      </div>
    );
  if (e.loading && !e.data) return <div className="skeleton" style={{ height: 360 }} />;
  if (!e.data) return <div className="narrow market-empty" role="alert"><TopBar title={t("Earnings", "कमाई")} /><h1 className="display h2">{t("Could not load your earnings", "आपकी कमाई लोड नहीं हो सकी")}</h1><button className="btn secondary" onClick={e.reload}>{t("Try again", "फिर कोशिश करें")}</button></div>;
  const d = e.data;
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });

  return (
    <div className="earnings">
      <TopBar title={t("Earnings", "कमाई")} />
      <header>
        <h1 className="display h1">{t("What your recipes earned", "आपकी विधियों की कमाई")}</h1>
        <p className="muted">
          {t(
            `You keep ${PAYOUT_SHARE * 100}% of every sale. Demo transactions; no money moves.`,
            `हर बिक्री का ${PAYOUT_SHARE * 100}% आपका। डेमो लेन-देन, कोई पैसा नहीं चलता।`,
          )}
        </p>
      </header>

      <dl className="earn-totals">
        <div className="earn-hero">
          <dt>{t("Your share", "आपका हिस्सा")}</dt>
          <dd className="display num">{formatInr(d.payoutInr) === "Free" ? "₹0" : formatInr(d.payoutInr)}</dd>
        </div>
        <div>
          <dt>{t("Total sales", "कुल बिक्री")}</dt>
          <dd className="num">{d.totalInr ? formatInr(d.totalInr) : "₹0"}</dd>
        </div>
        <div>
          <dt>{t("Books sold", "बिकी किताबें")}</dt>
          <dd className="num">{d.salesCount}</dd>
        </div>
      </dl>

      {d.salesCount === 0 ? (
        <section className="market-empty earn-empty">
          <h2 className="display h3">{t("No sales yet", "अभी कोई बिक्री नहीं")}</h2>
          <p className="muted">
            {t(
              "Record a recipe, then put it on the market with a price. Sales show up here the same day.",
              "एक विधि रिकॉर्ड करें, फिर दाम लगाकर बाज़ार में रखें। बिक्री उसी दिन यहाँ दिखेगी।",
            )}
          </p>
          <div className="checkout-actions">
            <ButtonLink href="/record" size="big">
              <Mic />
              {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
            </ButtonLink>
            <ButtonLink href="/shelf" variant="secondary" size="big">
              <Upload />
              {t("Publish a book", "किताब बाज़ार में रखें")}
            </ButtonLink>
          </div>
          <p className="faint">
            {t("Want to see a full dashboard? Sign in as a sample cook from the sign-in page.", "पूरा डैशबोर्ड देखना है? लॉग इन पेज से नमूना रसोइया बनकर देखें।")}
          </p>
        </section>
      ) : (
        <>
          <section className="card earn-chart-card">
            <DailyChart daily={d.daily} />
          </section>
          <div className="earn-cols">
            <section>
              <h2 className="section-title">{t("By book", "किताब के हिसाब से")}</h2>
              <table className="earn-table">
                <thead>
                  <tr>
                    <th scope="col">{t("Book", "किताब")}</th>
                    <th scope="col" className="r">{t("Sales", "बिक्री")}</th>
                    <th scope="col" className="r">{t("Your share", "आपका हिस्सा")}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.byBook.map((r) => (
                    <tr key={r.bookId}>
                      <th scope="row">{b(r.title)}</th>
                      <td className="r num">{r.sales}</td>
                      <td className="r num">{formatInr(Math.round(r.total * PAYOUT_SHARE))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section>
              <h2 className="section-title">{t("Recent sales", "हाल की बिक्री")}</h2>
              <ul className="earn-recent">
                {d.recent.slice(0, 8).map((p) => (
                  <li key={p.id}>
                    <span>{b(p.title)}</span>
                    <span className="faint">{date(p.at)}</span>
                    <span className="num">{formatInr(Math.round(p.amount * PAYOUT_SHARE))}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

/** 30 days of her share, one bar per day. Keyboard: arrows inspect, Escape resets. */
function DailyChart({ daily }: { daily: EarningsView["daily"] }) {
  const { t, lang } = useApp();
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const share = daily.map((d) => Math.round(d.total * PAYOUT_SHARE));
  const max = Math.max(...share, 1);
  const step = max <= 100 ? 25 : max <= 400 ? 100 : max <= 1000 ? 250 : 500;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const H = 200, L = 44, B = 24, T = 8;
  const plotW = w - L - 4;
  const bw = plotW / daily.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const fmt = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });
  const period = share.reduce((a, v) => a + v, 0);
  const readout =
    sel === null
      ? t(`Last 30 days: ${formatInr(period) === "Free" ? "₹0" : formatInr(period)}`, `पिछले 30 दिन: ${period ? formatInr(period) : "₹0"}`)
      : `${fmt(daily[sel].day)}: ${share[sel] ? formatInr(share[sel]) : "₹0"} · ${t(`${daily[sel].sales} sales`, `${daily[sel].sales} बिक्री`)}`;

  return (
    <div ref={wrap} className="earn-chart">
      <p className="earn-readout num" aria-live="polite">{readout}</p>
      <svg
        width={w}
        height={H}
        role="img"
        tabIndex={0}
        aria-label={t("Your share per day for the last 30 days. Use arrow keys to inspect a day.", "पिछले 30 दिनों में रोज़ का आपका हिस्सा। किसी दिन को देखने के लिए तीर कुंजियाँ दबाएँ।")}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") setSel((s) => Math.min(daily.length - 1, (s ?? -1) + 1));
          else if (e.key === "ArrowLeft") setSel((s) => Math.max(0, (s ?? daily.length) - 1));
          else if (e.key === "Escape") setSel(null);
          else return;
          e.preventDefault();
        }}
        onPointerLeave={(e) => e.pointerType === "mouse" && setSel(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={w - 4} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className="tick">
              {v ? "₹" + v.toLocaleString("en-IN") : "0"}
            </text>
          </g>
        ))}
        {daily.map((d, i) => {
          const h = (H - T - B) * (share[i] / top);
          return (
            <g key={d.day} onPointerEnter={() => setSel(i)} onPointerDown={() => setSel(i)}>
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" />
              <rect
                x={L + i * bw + bw * 0.18}
                y={y(share[i])}
                width={bw * 0.64}
                height={Math.max(0, h)}
                rx={Math.min(3, bw * 0.2)}
                className={"bar" + (sel === i ? " on" : sel !== null ? " dim" : "")}
              />
            </g>
          );
        })}
        {[0, Math.floor(daily.length / 2), daily.length - 1].map((i) => (
          <text key={i} x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" className="tick">
            {fmt(daily[i].day)}
          </text>
        ))}
      </svg>
      <details className="earn-table-toggle">
        <summary>{t("Show as a table", "तालिका में देखें")}</summary>
        <table className="earn-table">
          <thead>
            <tr>
              <th scope="col">{t("Day", "दिन")}</th>
              <th scope="col" className="r">{t("Sales", "बिक्री")}</th>
              <th scope="col" className="r">{t("Your share", "आपका हिस्सा")}</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((d, i) => (
              <tr key={d.day}>
                <th scope="row">{fmt(d.day)}</th>
                <td className="r num">{d.sales}</td>
                <td className="r num">{share[i] ? formatInr(share[i]) : "₹0"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
