/**
 * Drawn plates: an engraved, top-down vessel for every recipe without a
 * photo. Colours come from the dish so a shelf of books reads like a table
 * of food, not a grid of placeholders. Original artwork, drawn in code.
 */
import Image from "next/image";
import { cn } from "@/lib/utils";

type Vessel = "katori" | "thali" | "leaf" | "jar" | "glass" | "tava";
type Garnish = "leaves" | "chilli" | "seeds" | "nuts" | "none" | "lime";
interface Look {
  food: string;
  deep: string;
  fleck: string;
  vessel: Vessel;
  garnish: Garnish;
  /** How many flecks of spice to scatter (default 34); clear drinks get a few bubbles. */
  specks?: number;
}

const looks: Record<string, Look> = {
  dal: { food: "#e2b23c", deep: "#c38a1e", fleck: "#7a3b12", vessel: "katori", garnish: "chilli" },
  rasam: { food: "#c8532c", deep: "#9c3a1c", fleck: "#2f2a1a", vessel: "katori", garnish: "leaves" },
  sambar: { food: "#c9792e", deep: "#9a5418", fleck: "#4d6b2a", vessel: "katori", garnish: "leaves" },
  khichdi: { food: "#e7c36a", deep: "#c79c3c", fleck: "#5f7d3a", vessel: "thali", garnish: "seeds" },
  poha: { food: "#efd27a", deep: "#d4ad45", fleck: "#4f7a32", vessel: "thali", garnish: "lime" },
  kheer: { food: "#f3e6c8", deep: "#dcc69a", fleck: "#9b6b2a", vessel: "katori", garnish: "nuts" },
  halwa: { food: "#c9852f", deep: "#9c5d1a", fleck: "#6b3c12", vessel: "katori", garnish: "nuts" },
  laddoo: { food: "#e0a53a", deep: "#b97a18", fleck: "#8a4d12", vessel: "thali", garnish: "nuts" },
  curry: { food: "#b8562a", deep: "#8a3a17", fleck: "#3f5f2a", vessel: "katori", garnish: "leaves" },
  sabzi: { food: "#7d8c3a", deep: "#5a6a24", fleck: "#c58a2a", vessel: "thali", garnish: "seeds" },
  thoran: { food: "#8aa04a", deep: "#647a2c", fleck: "#f1e2b4", vessel: "leaf", garnish: "seeds" },
  rajma: { food: "#8c3a22", deep: "#5f2414", fleck: "#e0b04a", vessel: "katori", garnish: "leaves" },
  chole: { food: "#a8642a", deep: "#7a4318", fleck: "#e8d6a0", vessel: "katori", garnish: "lime" },
  rice: { food: "#f4eedd", deep: "#ddd2b4", fleck: "#c9b88a", vessel: "thali", garnish: "none" },
  biryani: { food: "#e8b75a", deep: "#c2862a", fleck: "#f7efdc", vessel: "thali", garnish: "leaves" },
  bread: { food: "#d9a85a", deep: "#b07a30", fleck: "#6b3c14", vessel: "tava", garnish: "none" },
  paratha: { food: "#d9a85a", deep: "#b07a30", fleck: "#6b3c14", vessel: "tava", garnish: "none" },
  chutney: { food: "#5f8a3a", deep: "#3f6424", fleck: "#e9e0c0", vessel: "katori", garnish: "none" },
  raita: { food: "#f2efe4", deep: "#d8d2bd", fleck: "#6a8a3a", vessel: "katori", garnish: "leaves" },
  pickle: { food: "#c9792a", deep: "#9a4d14", fleck: "#5a2a10", vessel: "jar", garnish: "chilli" },
  achar: { food: "#c9792a", deep: "#9a4d14", fleck: "#5a2a10", vessel: "jar", garnish: "chilli" },
  drink: { food: "#c69a6a", deep: "#9c7040", fleck: "#f3e7d2", vessel: "glass", garnish: "none" },
  chai: { food: "#c69a6a", deep: "#9c7040", fleck: "#f3e7d2", vessel: "glass", garnish: "none" },
  sweet: { food: "#ecc76c", deep: "#c99a34", fleck: "#7a9a3a", vessel: "thali", garnish: "nuts" },
  snack: { food: "#d8a246", deep: "#a8711e", fleck: "#5b7a2c", vessel: "thali", garnish: "chilli" },
  breakfast: { food: "#e9c46e", deep: "#c79a3c", fleck: "#4f7a32", vessel: "thali", garnish: "leaves" },
  fish: { food: "#c46a2a", deep: "#8e4416", fleck: "#4f7a32", vessel: "leaf", garnish: "lime" },
  egg: { food: "#f0c24a", deep: "#d29a1e", fleck: "#4f7a32", vessel: "tava", garnish: "leaves" },
  haak: { food: "#3f6a2e", deep: "#284a1c", fleck: "#9a2a14", vessel: "katori", garnish: "chilli" },
  water: { food: "#dcecf0", deep: "#b4d3dc", fleck: "#ffffff", vessel: "glass", garnish: "none", specks: 8 },
  coffee: { food: "#7a4a2a", deep: "#4f2c16", fleck: "#e8d2b0", vessel: "glass", garnish: "none", specks: 10 },
  milk: { food: "#f7f2e6", deep: "#e6dcc4", fleck: "#ffffff", vessel: "glass", garnish: "none", specks: 6 },
  lassi: { food: "#f6efdd", deep: "#e2d4b0", fleck: "#c9a25a", vessel: "glass", garnish: "none", specks: 12 },
  juice: { food: "#f2c64a", deep: "#d99a1e", fleck: "#fff6d0", vessel: "glass", garnish: "lime", specks: 10 },
  noodles: { food: "#e9c46a", deep: "#c99a34", fleck: "#b8432a", vessel: "katori", garnish: "leaves" },
  /** Anything Svaad cannot place yet: a plain thali, not someone else's dish. */
  plain: { food: "#eee3c9", deep: "#dccaa2", fleck: "#c4ad7c", vessel: "thali", garnish: "none", specks: 12 },
  solkadhi: { food: "#e7a3b4", deep: "#c97a8f", fleck: "#4f7a32", vessel: "glass", garnish: "leaves" },
  gatte: { food: "#d9902e", deep: "#a8641a", fleck: "#f2d9a0", vessel: "katori", garnish: "leaves" },
};

const photoArt = new Set(["dal", "dosa", "achar", "kitchen", "leela", "poha-simple", "rasam", "thoran", "gatte", "haak", "tenga", "khatti-dal", "sol-kadhi", "gajar-halwa", "lehsuni-dal", "simple-dal", "nimbu-pani"]);
const illustratedArt = new Set(["poha", "khichuri", "paratha"]);

/* Rounded trig: engines differ in the last bits of cos/sin, which breaks hydration. */
const cos = (x: number) => Math.round(Math.cos(x) * 1e4) / 1e4;
const sin = (x: number) => Math.round(Math.sin(x) * 1e4) / 1e4;

function seeded(key: string) {
  let s = [...key].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5381);
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function Plate({ dish, className, title }: { dish: string; className?: string; title?: string }) {
  const key = dish.replace(/^plate:/, "");
  const look = looks[key] || looks.plain;
  const r = seeded(key);
  const specks = Array.from({ length: look.specks ?? 34 }, () => {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 62;
    return { x: 160 + cos(a) * d, y: 160 + sin(a) * d, s: 1.2 + r() * 2.4, o: 0.35 + r() * 0.5 };
  });
  const hatch = Array.from({ length: 22 }, (_, i) => i);
  const id = "p" + key;
  const rim =
    look.vessel === "leaf"
      ? "#4e6b35"
      : look.vessel === "thali"
        ? "#b7b4aa"
        : look.vessel === "tava"
          ? "#3a3630"
          : "#b08a3e";
  const rimLight =
    look.vessel === "thali" ? "#e4e1d8" : look.vessel === "leaf" ? "#7d9a52" : look.vessel === "tava" ? "#6a645a" : "#dcbf7a";
  const foodR = look.vessel === "thali" ? 70 : look.vessel === "jar" ? 74 : 82;
  if (look.vessel === "glass") return <Glass id={id} seed={key} look={look} className={className} title={title} />;
  return (
    <svg
      viewBox="0 0 320 320"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("plate", className)}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <radialGradient id={id + "f"} cx="45%" cy="40%" r="65%">
          <stop offset="0" stopColor={look.food} />
          <stop offset="1" stopColor={look.deep} />
        </radialGradient>
        <radialGradient id={id + "r"} cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor={rimLight} />
          <stop offset="1" stopColor={rim} />
        </radialGradient>
        <pattern id={id + "cloth"} width="16" height="16" patternUnits="userSpaceOnUse">
          <rect width="16" height="16" fill="#efe4cc" />
          <path d="M0 8h16M8 0v16" stroke="#e2d3b2" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="320" height="320" fill={`url(#${id}cloth)`} />
      <ellipse cx="166" cy="170" rx="128" ry="126" fill="rgb(60 40 10 / 0.14)" />
      {look.vessel === "leaf" ? (
        <path
          d="M160 26c78 18 130 70 134 134-4 72-62 122-134 134C82 280 30 226 26 160 30 92 84 40 160 26z"
          fill={`url(#${id}r)`}
          stroke="#3d5528"
          strokeWidth="1.5"
        />
      ) : (
        <circle cx="160" cy="160" r={look.vessel === "jar" ? 118 : 128} fill={`url(#${id}r)`} stroke="rgb(40 30 10 / 0.35)" strokeWidth="1.2" />
      )}
      {look.vessel === "leaf" && <path d="M160 30v260" stroke="#3d5528" strokeWidth="1.2" opacity=".55" />}
      {look.vessel !== "leaf" &&
        hatch.map((i) => (
          <path
            key={i}
            d={`M${160 + cos((i / 22) * Math.PI * 2) * 104} ${160 + sin((i / 22) * Math.PI * 2) * 104} L${160 + cos((i / 22) * Math.PI * 2) * 122} ${160 + sin((i / 22) * Math.PI * 2) * 122}`}
            stroke="rgb(40 30 10 / 0.18)"
            strokeWidth="1"
          />
        ))}
      <circle cx="160" cy="160" r={foodR + 10} fill="none" stroke="rgb(40 30 10 / 0.28)" strokeWidth="1" />
      <circle cx="160" cy="160" r={foodR} fill={`url(#${id}f)`} />
      <circle cx="160" cy="160" r={foodR} fill="none" stroke="rgb(40 20 0 / 0.25)" strokeWidth="2" />
      {look.vessel === "tava" && (
        <g stroke={look.fleck} strokeWidth="2" fill="none" opacity=".55">
          {[0, 1, 2].map((i) => (
            <circle key={i} cx="160" cy="160" r={20 + i * 20} strokeDasharray="4 10" />
          ))}
        </g>
      )}
      {specks.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.s} fill={look.fleck} opacity={s.o} />
      ))}
      {look.garnish === "chilli" && (
        <g>
          <path d="M126 150c10-22 34-30 52-22-18 2-34 12-46 28z" fill="#8f1d12" />
          <path d="M178 128c4-4 10-4 12 2" stroke="#3d5528" strokeWidth="3" fill="none" />
          <path d="M170 196c18-10 36-6 44 6-14-6-30-6-44 2z" fill="#a1241a" />
        </g>
      )}
      {(look.garnish === "leaves" || look.garnish === "lime") && (
        <g fill="#3f6b2c" stroke="#24401a" strokeWidth=".8">
          {[0, 1, 2, 3, 4].map((i) => {
            const a = r() * Math.PI * 2;
            const d = 20 + r() * 34;
            const x = 160 + cos(a) * d;
            const y = 160 + sin(a) * d;
            return (
              <path
                key={i}
                transform={`rotate(${r() * 360} ${x} ${y})`}
                d={`M${x - 9} ${y}c4-6 14-6 18 0-4 6-14 6-18 0z`}
              />
            );
          })}
        </g>
      )}
      {look.garnish === "lime" && (
        <g transform="translate(206 112)">
          <circle r="18" fill="#c9d65a" stroke="#6b7a1e" strokeWidth="2" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <path key={i} d={`M0 0L${cos((i * Math.PI) / 3) * 15} ${sin((i * Math.PI) / 3) * 15}`} stroke="#e8eeb0" strokeWidth="1.5" />
          ))}
        </g>
      )}
      {look.garnish === "nuts" && (
        <g fill="#d9b98a" stroke="#8a6a3a" strokeWidth=".8">
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const a = r() * Math.PI * 2;
            const d = 10 + r() * 40;
            return <ellipse key={i} cx={160 + cos(a) * d} cy={160 + sin(a) * d} rx="6" ry="3.5" transform={`rotate(${r() * 180} ${160 + cos(a) * d} ${160 + sin(a) * d})`} />;
          })}
        </g>
      )}
      {look.garnish === "seeds" && (
        <g fill="#2b2214">
          {Array.from({ length: 26 }, (_, i) => {
            const a = r() * Math.PI * 2;
            const d = Math.sqrt(r()) * 60;
            return <circle key={i} cx={160 + cos(a) * d} cy={160 + sin(a) * d} r="1.8" />;
          })}
        </g>
      )}
      <path d="M118 96c20-14 46-20 70-16" stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity=".22" fill="none" />
    </svg>
  );
}

/** A drink seen from the side: a tumbler on the kitchen cloth, never a plate. */
function Glass({ id, seed, look, className, title }: { id: string; seed: string; look: Look; className?: string; title?: string }) {
  // Its own generator, started from the dish: a component may render more than
  // once (React does so on purpose in development), and every render must draw
  // the same bubbles, on the server and in the browser.
  const r = seeded(seed + ":glass");
  // Tumbler, slightly narrower at the base.
  const body = "M104 78 L122 266 Q160 276 198 266 L216 78 Z";
  const level = 116;
  const bubbles = Array.from({ length: look.specks ?? 8 }, () => ({
    x: 128 + r() * 64,
    y: level + 16 + r() * 128,
    s: 1.5 + r() * 2.5,
    o: 0.3 + r() * 0.5,
  }));
  return (
    <svg
      viewBox="0 0 320 320"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("plate", className)}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={id + "g"} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={look.food} />
          <stop offset="1" stopColor={look.deep} />
        </linearGradient>
        <clipPath id={id + "c"}>
          <path d={body} />
        </clipPath>
        <pattern id={id + "cloth"} width="16" height="16" patternUnits="userSpaceOnUse">
          <rect width="16" height="16" fill="#efe4cc" />
          <path d="M0 8h16M8 0v16" stroke="#e2d3b2" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="320" height="320" fill={`url(#${id}cloth)`} />
      <ellipse cx="164" cy="270" rx="74" ry="12" fill="rgb(60 40 10 / 0.18)" />
      <path d={body} fill="rgb(255 255 255 / 0.35)" />
      <g clipPath={`url(#${id}c)`}>
        <rect x="90" y={level} width="140" height="170" fill={`url(#${id}g)`} />
        <ellipse cx="160" cy={level} rx="56" ry="7" fill={look.fleck} opacity=".55" />
        {bubbles.map((b, i) => (
          <circle key={i} cx={b.x} cy={b.y} r={b.s} fill={look.fleck} opacity={b.o} />
        ))}
        <rect x="112" y="84" width="10" height="176" fill="#fff" opacity=".28" />
      </g>
      <path d={body} fill="none" stroke="rgb(60 50 30 / 0.45)" strokeWidth="2" />
      <ellipse cx="160" cy="78" rx="56" ry="9" fill="none" stroke="rgb(60 50 30 / 0.45)" strokeWidth="2" />
      <path d="M126 262 Q160 270 194 262" stroke="rgb(60 50 30 / 0.3)" strokeWidth="4" fill="none" />
      {look.garnish === "lime" && (
        <g transform="translate(206 80) rotate(-20)">
          <path d="M-22 0 A22 22 0 0 1 22 0 Z" fill="#c9d65a" stroke="#6b7a1e" strokeWidth="2" />
          {[1, 2, 3, 4, 5].map((i) => (
            <path key={i} d={`M0 0L${cos((i * Math.PI) / 6 + Math.PI) * 18} ${sin((i * Math.PI) / 6 + Math.PI) * 18}`} stroke="#e8eeb0" strokeWidth="1.5" />
          ))}
        </g>
      )}
    </svg>
  );
}

/**
 * The picture for a book: a real photo when one exists, then the engraved
 * illustration set, then a drawn plate.
 */
export function Cover({
  art,
  cover,
  alt = "",
  className,
  sizes = "(max-width: 768px) 100vw, 33vw",
  priority,
}: {
  art: string;
  cover?: string;
  alt?: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
}) {
  return (
    <div className={cn("cover", className)}>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt={alt} loading={priority ? "eager" : "lazy"} />
      ) : photoArt.has(art) || illustratedArt.has(art) ? (
        <Image src={`/art/${art}.${illustratedArt.has(art) ? "png" : "webp"}`} alt={alt} fill sizes={sizes} priority={priority} style={{ objectFit: "cover" }} />
      ) : (
        <Plate dish={art} title={alt || undefined} />
      )}
    </div>
  );
}
