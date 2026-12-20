"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * Before the stove: one big button, a language choice and a plain promise
 * about the microphone and camera. Drafts can be continued by voice.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Camera, CameraOff, ChevronRight, CookingPot, FilePenLine, Mic, Play, ShieldCheck, ShoppingBasket } from "lucide-react";
import { client } from "@/lib/api";
import { load, save } from "@/lib/api/store";
import { useApp, useLoad } from "@/lib/app";
import { samples } from "@/lib/seeds";
import { serviceSessions } from "@/lib/session/link";
import { TopBar } from "@/components/shell/app-shell";
import { ButtonLink } from "@/components/ui/button";
import { Cover } from "@/components/ui/plate";

type SessionLang = "hi" | "hinglish" | "en";

export function RecordStart() {
  const { t, b, lang, user, ready } = useApp();
  const router = useRouter();
  const [speech, setSpeech] = useState<SessionLang>("hinglish");
  const [camera, setCamera] = useState(true);
  useEffect(() => {
    // Remember the last choice on this device.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSpeech(load<SessionLang>("session.lang", lang === "en" ? "en" : "hinglish"));
    setCamera(load<boolean>("session.camera", true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const mine = useLoad(() => client.myBooks(), [user?.id]);
  const bought = useLoad(() => client.purchases(), [user?.id]);
  const draftsList = mine.data?.filter((x) => x.ledger.status === "draft") ?? [];
  const booksList = mine.data?.filter((x) => x.ledger.status !== "draft") ?? [];
  const personal = user || draftsList.length || booksList.length || bought.data?.length;
  const shortcuts = personal ? [
    { href: "/shelf?tab=drafts", icon: FilePenLine, title: t("Drafts", "ड्राफ़्ट"), note: t("Finish a recipe", "रेसिपी पूरी करें"), count: mine.data && draftsList.length },
    { href: "/shelf", icon: BookOpen, title: t("My books", "मेरी किताबें"), note: t("Read, share or sell", "पढ़ें, बाँटें या बेचें"), count: mine.data && booksList.length },
    { href: "/shelf?tab=bought", icon: CookingPot, title: t("Purchased", "खरीदी हुई"), note: t("Cook with a guide", "गाइड के साथ पकाएँ"), count: bought.data?.length },
  ] : [
    { href: `/book/${samples[0].id}`, icon: BookOpen, title: t("Open a sample book", "नमूना किताब खोलें"), note: t("Leela’s dal tadka in Hindi and English", "लीला की दाल तड़का हिन्दी और अंग्रेज़ी में") },
    { href: "/market", icon: ShoppingBasket, title: t("Browse the market", "बाज़ार देखें"), note: t("Find recipes from other kitchens", "दूसरी रसोइयों की रेसिपी खोजें") },
  ];
  const needsSignIn = serviceSessions && !user?.token;

  const go = (id: string) => {
    save("session.lang", speech);
    save("session.camera", camera);
    router.push(`/record/${id}?lang=${speech}&cam=${camera ? 1 : 0}`);
  };

  const langs: { id: SessionLang; label: string; note: string }[] = [
    { id: "hi", label: "हिन्दी", note: t("Hindi", "हिन्दी") },
    { id: "hinglish", label: "Hinglish", note: t("Hindi and English mixed", "हिन्दी-अंग्रेज़ी मिलाकर") },
    { id: "en", label: "English", note: t("English", "अंग्रेज़ी") },
  ];

  return (
    <div className="rs">
      <TopBar title={serviceSessions ? t("Record a recipe", "रेसिपी रिकॉर्ड करें") : t("Try a sample session", "नमूना सत्र देखें")} />
      <section className="rs-hero">
        <div className="rs-hero-art" aria-hidden>
          <Cover art="kitchen" className="rs-hero-cover" priority sizes="(max-width: 900px) 100vw, 50vw" />
        </div>
        <div className="rs-hero-text">
          <p className="label">{serviceSessions ? t("Live kitchen", "लाइव रसोई") : t("Sample conversation", "नमूना बातचीत")}</p>
          <h1 className="display h1">{serviceSessions ? t("Cook as you always do. Just talk.", "जैसे हमेशा बनाती हैं, वैसे बनाइए। बस बोलती जाइए।") : t("Masala Maggi, step by step", "मसाला मैगी, एक-एक चरण")}</h1>
          <p className="lede">
            {serviceSessions ? t(
              "Svaad listens, writes the recipe in your words, and asks only for what is missing. No typing.",
              "Svaad सुनता है, आपके शब्दों में रेसिपी लिखता है, और सिर्फ़ वही पूछता है जो छूट गया। कुछ टाइप नहीं करना।",
            ) : t("Follow a cook and Svaad as their conversation becomes a recipe. Your microphone and camera stay off during the sample.", "देखिए कैसे रसोइए और Svaad की बातचीत से रेसिपी बनती है। नमूना चलते समय आपका माइक और कैमरा बंद रहेंगे।")}
          </p>
        </div>
      </section>

      <section className="rs-panel card">
        <h2 className="rs-q">{serviceSessions ? t("Which language will you speak?", "आप किस भाषा में बोलेंगी?") : t("Choose Svaad’s voice language", "Svaad की आवाज़ की भाषा चुनें")}</h2>
        <div className="rs-langs" role="radiogroup" aria-label={t("Speaking language", "बोलने की भाषा")}>
          {langs.map((l) => (
            <button key={l.id} role="radio" aria-checked={speech === l.id} className="rs-lang" onClick={() => setSpeech(l.id)}>
              <span className="rs-lang-name">{l.label}</span>
              <span className="rs-lang-note">{l.note}</span>
            </button>
          ))}
        </div>

        {serviceSessions && <button className="rs-cam" role="switch" aria-checked={camera} onClick={() => setCamera(!camera)}>
          {camera ? <Camera aria-hidden /> : <CameraOff aria-hidden />}
          <span>
            <b>{camera ? t("Short camera clips allowed", "छोटी कैमरा वीडियो की अनुमति") : t("Camera off", "कैमरा बंद")}</b>
            <small>
              {t(
                "At key moments Svaad says so, records a few seconds and turns the camera off. You can always say not now.",
                "ज़रूरी पल पर Svaad बताकर कुछ सेकंड की वीडियो लेगा, फिर कैमरा बंद। आप कभी भी मना कर सकती हैं।",
              )}
            </small>
          </span>
          <span className="rs-switch" aria-hidden />
        </button>}

        {needsSignIn ? (
          <Link href="/auth?next=/record" className="btn primary big block">
            {t("Sign in to start a live session", "लाइव सत्र के लिए लॉग इन करें")}
          </Link>
        ) : (
          <button className="btn primary big block rs-go" onClick={() => go("new")} data-tour="record-start">
            {serviceSessions ? <Mic aria-hidden /> : <Play aria-hidden />}
            {serviceSessions ? t("Start cooking", "खाना बनाना शुरू करें") : t("Play sample session", "नमूना सत्र चलाएँ")}
          </button>
        )}
        {!serviceSessions && <Link href="/book/leela-dal-tadka" className="btn secondary block"><BookOpen aria-hidden />{t("Read a sample book · Dal Tadka", "नमूना किताब पढ़ें · दाल तड़का")}</Link>}
        <p className="rs-consent">
          <ShieldCheck aria-hidden size={18} />
          <span>
            {serviceSessions
              ? t(
                  "The microphone is on only while the session runs. The recipe belongs to you, and it stays private until you choose to share it.",
                  "माइक सिर्फ़ सत्र के दौरान चालू रहता है। रेसिपी आपकी है, और जब तक आप न चाहें, निजी रहती है।",
                )
              : t(
                  "The sample recipe is saved in this browser.",
                  "नमूना रेसिपी इसी ब्राउज़र में सहेजी जाती है।",
                )}
          </span>
        </p>
      </section>

      {!!draftsList.length && (
        <section className="rs-drafts">
          <h2 className="display h3">{t("Continue where you stopped", "जहाँ रुकी थीं, वहीं से")}</h2>
          <ul>
            {draftsList.map((d) => {
              const missing = d.ledger.ingredients.filter((i) => i.quantity.provenance === "missing").length;
              return (
                <li key={d.id}>
                  <button className="rs-draft card" onClick={() => go(d.id)}>
                    <Cover art={d.art} cover={d.cover} className="rs-draft-art" />
                    <span className="rs-draft-text">
                      <b>{b(d.ledger.dish.name) || t("Untitled recipe", "बिना नाम की रेसिपी")}</b>
                      <small>
                        {missing
                          ? t(`${missing} thing${missing > 1 ? "s" : ""} Svaad still needs`, `${missing} चीज़ें अभी बाकी हैं`)
                          : t(`${d.ledger.steps.length} steps so far`, `अब तक ${d.ledger.steps.length} चरण`)}
                      </small>
                    </span>
                    <ChevronRight aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="rs-kitchen-extras">
        {ready && (
          <nav className="kitchen-links" aria-label={t("Recipe shortcuts", "रेसिपी के शॉर्टकट")}>
            {shortcuts.map(({ href, icon: Icon, title, note, ...item }) => (
              <Link key={href} href={href}>
                <Icon aria-hidden />
                <span><strong>{title}{"count" in item && item.count != null && ` (${item.count})`}</strong><small>{note}</small></span>
                <ChevronRight aria-hidden size={18} />
              </Link>
            ))}
          </nav>
        )}

        {!!bought.data?.length && (
          <section aria-labelledby="rs-cook-title">
            <div className="section-head">
              <h2 id="rs-cook-title" className="display h3">{t("Cook along", "साथ में पकाएँ")}</h2>
              <Link href="/shelf?tab=bought">{t("All purchases", "सभी खरीदारी")}</Link>
            </div>
            <div className="draft-list">
              {bought.data.slice(0, 3).map((purchase) => (
                <div key={purchase.id} className="kitchen-purchase">
                  <Link href={`/book/${purchase.bookId}`}>{b(purchase.title)}</Link>
                  <ButtonLink href={`/guide/${purchase.bookId}`} variant="leaf">
                    <CookingPot aria-hidden />{t("Start cooking", "पकाना शुरू करें")}
                  </ButtonLink>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
