"use client";

import { useState, type ReactNode } from "react";
import type { Utensil } from "@svaad/contracts";
import { pick, type Lang } from "@/lib/model";

type EquipmentKind =
  | "cooker"
  | "tadka-pan"
  | "kadhai"
  | "tava"
  | "ladle"
  | "pot"
  | "sieve"
  | "mortar"
  | "jar"
  | "bowl"
  | "glass"
  | "kettle"
  | "rolling"
  | "grinder"
  | "spoon"
  | "pan"
  | "generic";

function matchEquipmentKind(utensil: Utensil): EquipmentKind {
  const name = `${utensil.name.en} ${utensil.name.hi}`.toLowerCase();
  if (/pressure\s*cooker|कुकर/.test(name)) return "cooker";
  if (/tadka|तड़का/.test(name)) return "tadka-pan";
  if (/kadhai|kadai|wok|कड़ाही|कढ़ाही/.test(name)) return "kadhai";
  if (/tava|tawa|griddle|तवा/.test(name)) return "tava";
  if (/ladle|कलछी/.test(name)) return "ladle";
  if (/mortar|pestle|खल|बट्टा/.test(name)) return "mortar";
  if (/sieve|strainer|छलनी/.test(name)) return "sieve";
  if (/kettle|केतली/.test(name)) return "kettle";
  if (/rolling|chakla|belan|बेलन|चकला/.test(name)) return "rolling";
  if (/jar|जार|बरनी|मर्तबान/.test(name)) return "jar";
  if (/glass|tumbler|गिलास/.test(name)) return "glass";
  if (/mixer|grinder|मिक्सर|ग्राइंडर/.test(name)) return "grinder";
  if (/spoon|whisk|चम्मच|फेंटनी/.test(name)) return "spoon";
  if (/bowl|tiffin|कटोरी|कटोरा|टिफ़िन|प्याला/.test(name)) return "bowl";
  if (/frying\s*pan|skillet|pan|पैन|फ्राई/.test(name)) return "pan";
  if (/pot|vessel|chombu|handi|patila|बर्तन|पतीला|हांडी|चोम्बू/.test(name)) return "pot";
  return "generic";
}

function Callout({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g className="eq-callout">
      <circle cx={x} cy={y} r="11.5" className="eq-callout-bg" />
      <text x={x} y={y + 4.3} textAnchor="middle" className="eq-callout-text">
        {n}
      </text>
    </g>
  );
}

function EquipmentIllustration({ kind, number }: { kind: EquipmentKind; number: number }) {
  let body: ReactNode;
  let badge: [number, number] = [60, 56];

  switch (kind) {
    case "cooker":
      badge = [55, 63];
      body = (
        <>
          <path d="M51 22h8v7h-8z" className="eq-fill-soft" />
          <path d="M48 22h14M55 15v-4M49 17l-2-3M61 17l2-3" />
          <path d="M27 36c0-6 12-9 28-9s28 3 28 9v3H27v-3z" className="eq-fill" />
          <path d="M25 39h60v32c0 6-5 10-11 10H36c-6 0-11-4-11-10V39z" className="eq-fill" />
          <path d="M25 46h60" className="eq-accent" />
          <path d="M85 45h22c4 0 6 3 6 5s-2 4-5 4H85" className="eq-fill-soft" />
          <path d="M83 34h24" strokeWidth="3.5" />
          <path d="M25 48h-7c-3 0-5 2-5 5s2 5 5 5h7" />
        </>
      );
      break;

    case "tadka-pan":
      badge = [42, 55];
      body = (
        <>
          <ellipse cx="41" cy="40" rx="22" ry="7.5" className="eq-fill-soft" />
          <path d="M19 40c0 22 9 32 22 32s22-10 22-32" className="eq-fill" />
          <path d="M62 42l42-19c2-1 5 0 6 2s0 5-2 6L62 49" className="eq-fill-soft" />
          <circle cx="101" cy="28" r="2" className="eq-accent-fill" />
          <path d="M34 25c0-4 3-4 3-8M43 23c0-4 3-4 3-8M52 26c0-4 2-4 2-7" className="eq-accent" />
        </>
      );
      break;

    case "kadhai":
      badge = [60, 56];
      body = (
        <>
          <ellipse cx="60" cy="36" rx="36" ry="9" className="eq-fill-soft" />
          <path d="M24 36c0 28 16 42 36 42s36-14 36-42" className="eq-fill" />
          <path d="M23 38c-9-4-14 2-12 9 1 5 7 6 14 4" />
          <path d="M97 38c9-4 14 2 12 9-1 5-7 6-14 4" />
          <path d="M36 79h48" className="eq-accent" />
        </>
      );
      break;

    case "tava":
      badge = [48, 50];
      body = (
        <>
          <ellipse cx="48" cy="50" rx="36" ry="17" className="eq-fill" />
          <ellipse cx="48" cy="50" rx="29" ry="12" className="eq-fill-soft" />
          <path d="M12 50v6c0 9 16 17 36 17s36-8 36-17v-6" />
          <path d="M81 42l29-14c2-1 5 0 6 2s0 5-2 6L84 51" className="eq-fill-soft" />
          <circle cx="108" cy="33" r="1.8" className="eq-accent-fill" />
        </>
      );
      break;

    case "ladle":
      badge = [46, 65];
      body = (
        <>
          <path d="M62 56L95 16c2-2 6-2 8 0s2 6 0 8L69 62" className="eq-fill-soft" />
          <circle cx="98" cy="21" r="1.8" className="eq-accent-fill" />
          <path d="M20 57c0-7 11-11 26-11s26 4 26 11c0 14-12 23-26 23S20 71 20 57z" className="eq-fill" />
          <ellipse cx="46" cy="56" rx="25" ry="6" className="eq-fill-soft" />
        </>
      );
      break;

    case "pot":
      badge = [60, 56];
      body = (
        <>
          <path d="M52 17h16c0 5-16 5-16 0z" className="eq-fill-soft" />
          <path d="M28 29c0-5 14-9 32-9s32 4 32 9H28z" className="eq-fill-soft" />
          <path d="M26 32h68l-5 8c7 8 8 22 0 32-5 6-14 9-29 9s-24-3-29-9c-8-10-7-24 0-32l-5-8z" className="eq-fill" />
          <path d="M31 40h58" className="eq-accent" />
          <path d="M25 46h-6c-3 0-5 2-5 5s2 5 5 5h6M95 46h6c3 0 5 2 5 5s-2 5-5 5h-6" />
        </>
      );
      break;

    case "sieve":
      badge = [44, 53];
      body = (
        <>
          <path d="M16 40c0 22 12 34 28 34s28-12 28-34" className="eq-fill" />
          <path d="M26 44l36 22M20 52l30 18M38 40l28 17M62 44L26 66M68 52L38 70M50 40L22 57" className="eq-accent" strokeWidth="1.2" />
          <ellipse cx="44" cy="40" rx="28" ry="8" className="eq-fill-soft" />
          <path d="M72 40h34c3 0 5 2 5 4s-2 4-5 4H71" className="eq-fill-soft" />
          <path d="M16 40h-4c-2 0-3 2-3 4s2 3 4 3h4" />
        </>
      );
      break;

    case "mortar":
      badge = [58, 56];
      body = (
        <>
          <path d="M70 43L92 14c3-4 9 0 6 5L76 47" className="eq-fill-soft" />
          <path d="M28 40h60c0 22-11 33-20 35v6H48v-6c-9-2-20-13-20-35z" className="eq-fill" />
          <ellipse cx="58" cy="40" rx="30" ry="7.5" className="eq-fill-soft" />
          <path d="M40 81h36" strokeWidth="2.4" />
        </>
      );
      break;

    case "jar":
      badge = [60, 56];
      body = (
        <>
          <rect x="37" y="13" width="46" height="12" rx="4" className="eq-fill-soft" />
          <path d="M41 25h38l4 8c5 3 7 8 7 15v23c0 6-5 11-11 11H41c-6 0-11-5-11-11V48c0-7 2-12 7-15l4-8z" className="eq-fill" />
          <path d="M38 33h44" className="eq-accent" />
          <path d="M38 45v24" className="eq-accent" strokeWidth="1.6" />
        </>
      );
      break;

    case "bowl":
      badge = [60, 56];
      body = (
        <>
          <ellipse cx="60" cy="39" rx="38" ry="10" className="eq-fill-soft" />
          <path d="M22 39c0 23 14 36 30 39v4h16v-4c16-3 30-16 30-39" className="eq-fill" />
          <path d="M44 82h32" strokeWidth="2.4" />
        </>
      );
      break;

    case "glass":
      badge = [60, 54];
      body = (
        <>
          <path d="M37 22h46l-6 58c-.5 3-3 5-6 5H49c-3 0-5.5-2-6-5L37 22z" className="eq-fill" />
          <ellipse cx="60" cy="22" rx="23" ry="5.5" className="eq-fill-soft" />
          <path d="M41 37c10 4 28 4 38 0" className="eq-accent" />
          <path d="M68 13l14-6" strokeWidth="2.4" />
        </>
      );
      break;

    case "kettle":
      badge = [55, 57];
      body = (
        <>
          <path d="M47 22c0-4 16-4 16 0" />
          <path d="M34 30h42c6 8 9 20 9 34 0 8-4 14-11 14H36c-7 0-11-6-11-14 0-14 3-26 9-34z" className="eq-fill" />
          <path d="M34 30c0-5 10-8 21-8s21 3 21 8" className="eq-fill-soft" />
          <path d="M30 40L15 32c-2-1-2 2 0 6l11 13" className="eq-fill-soft" />
          <path d="M81 37h12c7 0 11 5 11 13v8c0 7-4 12-11 12h-9" />
          <rect x="27" y="78" width="56" height="6" rx="2" className="eq-fill-soft" />
        </>
      );
      break;

    case "rolling":
      badge = [60, 58];
      body = (
        <>
          <rect x="20" y="23" width="80" height="10" rx="5" className="eq-fill-soft" />
          <path d="M20 28H9c-2 0-3-1-3-3s1-3 3-3h11M100 28h11c2 0 3-1 3-3s-1-3-3-3h-11" />
          <ellipse cx="60" cy="59" rx="38" ry="18" className="eq-fill" />
          <path d="M36 78l-3 7M84 78l3 7M60 77v8" />
        </>
      );
      break;

    case "grinder":
      badge = [60, 44];
      body = (
        <>
          <path d="M40 20c0-4 9-6 20-6s20 2 20 6H40z" className="eq-fill-soft" />
          <path d="M38 22h44l-4 38H42L38 22z" className="eq-fill" />
          <path d="M81 30h10c3 0 5 2 5 5v12c0 3-2 5-5 5H79" />
          <path d="M36 60h48l6 22H30l6-22z" className="eq-fill-soft" />
          <circle cx="60" cy="72" r="5" className="eq-accent-fill" />
        </>
      );
      break;

    case "spoon":
      badge = [46, 56];
      body = (
        <>
          <path d="M58 46L93 14c2-2 6-2 8 0s2 6 0 8L66 54" className="eq-fill-soft" />
          <ellipse cx="46" cy="56" rx="22" ry="14" transform="rotate(-32 46 56)" className="eq-fill" />
          <path d="M32 64c6 4 16 2 22-4" className="eq-accent" />
        </>
      );
      break;

    case "pan":
      badge = [48, 53];
      body = (
        <>
          <ellipse cx="48" cy="45" rx="30" ry="11" className="eq-fill-soft" />
          <path d="M18 45v8c0 11 13 18 30 18s30-7 30-18v-8" className="eq-fill" />
          <path d="M77 44l32-12c3-1 5 1 6 3s-1 5-3 6L78 52" className="eq-fill-soft" />
          <circle cx="108" cy="36" r="1.8" className="eq-accent-fill" />
        </>
      );
      break;

    default:
      badge = [60, 56];
      body = (
        <>
          <path d="M26 36h68l-4 32c-1 7-6 12-13 12H43c-7 0-12-5-13-12l-4-32z" className="eq-fill" />
          <path d="M24 36c0-5 16-9 36-9s36 4 36 9H24z" className="eq-fill-soft" />
          <path d="M53 23h14M25 46h-7c-3 0-4 2-4 5s1 5 4 5h7M95 46h7c3 0 4 2 4 5s-1 5-4 5h-7" />
        </>
      );
      break;
  }

  return (
    <svg viewBox="0 0 120 96" className="eq-svg" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {body}
      </g>
      <Callout x={badge[0]} y={badge[1]} n={number} />
    </svg>
  );
}

export function EquipmentPanel({ utensils, lang }: { utensils: Utensil[]; lang: Lang }) {
  const [active, setActive] = useState<number | null>(null);
  if (utensils.length === 0) return null;

  return (
    <section
      className="sheet-equipment"
      aria-label={lang === "hi" ? "बर्तन और उपकरण" : "Equipment needed"}
      data-count={utensils.length}
    >
      <div className="sheet-equipment-list">
        <h2 className="sheet-equipment-heading">
          {lang === "hi" ? "बर्तन" : "Equipment"}
        </h2>
        <ol>
          {utensils.map((utensil, index) => {
            const num = index + 1;
            const isActive = active === index;
            return (
              <li
                key={utensil.id}
                className={isActive ? "is-active" : undefined}
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(null)}
              >
                <button
                  type="button"
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive(null)}
                  onClick={() => setActive(isActive ? null : index)}
                  aria-pressed={isActive}
                >
                  <span className="eq-num" aria-hidden="true">
                    {num}
                  </span>
                  <span className="eq-name">{pick(utensil.name, lang)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="sheet-equipment-drawings">
        {utensils.map((utensil, index) => {
          const num = index + 1;
          const kind = matchEquipmentKind(utensil);
          const isActive = active === index;
          return (
            <button
              key={utensil.id}
              type="button"
              className={"eq-card" + (isActive ? " is-active" : "")}
              onMouseEnter={() => setActive(index)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              onClick={() => setActive(isActive ? null : index)}
              aria-label={`${num}. ${pick(utensil.name, lang)}`}
              title={`${num}. ${pick(utensil.name, lang)}`}
            >
              <EquipmentIllustration kind={kind} number={num} />
            </button>
          );
        })}
      </div>
    </section>
  );
}
