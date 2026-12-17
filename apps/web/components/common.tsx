"use client";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  ChefHat,
  Mic,
  Play,
} from "lucide-react";
import { apiUrl } from "@/lib/api";
import { useKitchen } from "@/lib/kitchen-context";
import { seeds, type Recipe } from "@/lib/recipes";
export function Art({
  r,
  priority = false,
}: {
  r: Recipe;
  priority?: boolean;
}) {
  const url =
    r.cover || r.photos[0] || "/art/" + (r.art || "kitchen") + ".webp";
  return (
    <Image
      unoptimized
      src={url}
      width={900}
      height={600}
      alt=""
      priority={priority}
      className="food-art"
    />
  );
}
export function Brand() {
  return (
    <Link href="/" aria-label="Svaad.ai" className="brand">
      <span className="brandmark">
        <AudioLines size={25} />
      </span>
      Svaad<span>.ai</span>
    </Link>
  );
}
export function Cards({ recipes }: { recipes: Recipe[] }) {
  const { t, p } = useKitchen();
  return (
    <div className="cards">
      {recipes.map((r) => (
        <Link
          className="recipe-card"
          key={r.id}
          href={"/" + (r.draft ? "review" : "detail") + "/" + r.id}
        >
          <div className="card-art">
            <Art r={r} />
            <span className="price">
              {r.draft
                ? t("Draft", "ड्राफ़्ट")
                : r.price
                  ? "₹" + r.price
                  : t("Free", "मुफ़्त")}
            </span>
          </div>
          <div className="card-meta">
            {p(r.region)} <span> / </span> {p(r.category)}
          </div>
          <h3>{p(r.title) || t("Untitled recipe", "बिना नाम की रेसिपी")}</h3>
          <p>
            {p(r.cook) || t("Home cook", "घरेलू रसोइया")}{" "}
            <ArrowUpRight size={18} />
          </p>
        </Link>
      ))}
    </div>
  );
}
export function Heading({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="page-heading">
      <small>{kicker}</small>
      <h1>{title}</h1>
      {children}
    </header>
  );
}
export function Wave() {
  return (
    <span className="wave" aria-hidden>
      {[
        8, 14, 9, 22, 35, 20, 13, 30, 42, 25, 12, 20, 33, 17, 9, 21, 29, 14, 7,
      ].map((h, i) => (
        <i key={i} style={{ height: h }} />
      ))}
    </span>
  );
}
export function Landing() {
  const { t, shelf, p } = useKitchen();
  const feature = apiUrl
    ? shelf.recipes.find((r) => r.visibility === "public")
    : seeds[0];
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <small>
            <i className="dot" />{" "}
            {t("The family recipe archive", "परिवार की रेसिपी का संग्रह")}
          </small>
          <h1>
            {t("A cookbook,", "एक रसोई की किताब,")}
            <br />
            <em>{t("in her voice.", "उनकी आवाज़ में।")}</em>
          </h1>
          <p>
            {t(
              "Turn the recipes she carries in her head into a bilingual cookbook. She cooks and talks. Svaad listens.",
              "उनके मन में बसी रेसिपियों की हिंदी और अंग्रेज़ी किताब बनाएँ। वे पकाएँ और बोलें, स्वाद सुनेगा।",
            )}
          </p>
          <div className="actions">
            <Link className="btn primary" href="/session">
              <Mic size={19} />
              {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
            </Link>
            <Link className="btn secondary" href="/tour">
              <Play size={16} />
              {t("Take a tour", "सैर करें")}
            </Link>
          </div>
        </div>
        <Link
          href={feature ? "/detail/" + feature.id : "/tour"}
          className="feature"
        >
          <div className="feature-top">
            <span>✳</span> {t("From the family archives", "परिवार के संग्रह से")}{" "}
            <span>№ 01</span>
          </div>
          <Art r={feature || seeds[0]} priority />
          <div className="feature-bottom">
            <div>
              <small>
                {feature
                  ? p(feature.cook) + " · " + p(feature.region)
                  : t("Family cookbook", "परिवार की रसोई")}
              </small>
              <h2>
                {feature && feature.id !== "dal"
                  ? p(feature.title)
                  : t("Dal tadka", "दाल तड़का")}
              </h2>
            </div>
            <ArrowUpRight />
          </div>
        </Link>
      </section>
      <section className="steps-band">
        {(
          [
            [Mic, "Speak as you cook", "पकाते हुए बोलें"],
            [BookOpen, "Keep a bilingual book", "दो भाषाओं में किताब पाएँ"],
            [ChefHat, "Share or sell your recipe", "रेसिपी बाँटें या बेचें"],
          ] as const
        ).map(([Icon, en, hi], i) => (
          <div key={en}>
            <Icon />
            <span>
              <small>
                {t("Step", "चरण")} 0{i + 1}
              </small>
              <strong>{t(en, hi)}</strong>
            </span>
          </div>
        ))}
      </section>
      <section className="section">
        <div className="section-head">
          <div>
            <small>{t("The marketplace", "बाज़ार")}</small>
            <h2>{t("From home kitchens", "घर की रसोइयों से")}</h2>
          </div>
          <Link className="text-link" href="/market">
            {t("Explore all", "सभी देखें")} <ArrowUpRight size={17} />
          </Link>
        </div>
        <Cards
          recipes={shelf.recipes
            .filter((r) => r.visibility === "public")
            .slice(0, 3)}
        />
      </section>
    </>
  );
}
