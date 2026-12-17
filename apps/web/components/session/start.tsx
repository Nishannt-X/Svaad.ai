"use client";
/**
 * Before the stove: one big button, a language choice and a plain promise
 * about the microphone and camera. Drafts can be continued by voice.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Camera, CameraOff, ChevronRight, Mic, ShieldCheck } from "lucide-react";
import { client } from "@/lib/api";
import { load, save } from "@/lib/api/store";
import { useApp, useLoad } from "@/lib/app";
import { serviceSessions } from "@/lib/session/link";
import { TopBar } from "@/components/shell/app-shell";
import { Cover } from "@/components/ui/plate";

type SessionLang = "hi" | "hinglish" | "en";

export function RecordStart() {
  const { t, b, lang, user } = useApp();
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
  const drafts = useLoad(
    async () => (await client.myBooks()).filter((x) => x.ledger.status === "draft"),
    [user?.id],
  );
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
      <TopBar title={t("Record a recipe", "रेसिपी रिकॉर्ड करें")} />
      <section className="rs-hero">
        <div className="rs-hero-art" aria-hidden>
          <Cover art="kitchen" className="rs-hero-cover" priority sizes="(max-width: 900px) 100vw, 50vw" />
        </div>
        <div className="rs-hero-text">
          <p className="label">{serviceSessions ? t("Live kitchen", "लाइव रसोई") : t("Demo kitchen · a sample conversation plays", "डेमो रसोई · एक नमूना बातचीत चलेगी")}</p>
          <h1 className="display h1">{t("Cook as you always do. Just talk.", "जैसे हमेशा बनाती हैं, वैसे बनाइए। बस बोलती जाइए।")}</h1>
          <p className="lede">
            {t(
              "Svaad listens, writes the recipe in your words, and asks only for what is missing. No typing.",
              "Svaad सुनता है, आपके शब्दों में रेसिपी लिखता है, और सिर्फ़ वही पूछता है जो छूट गया। कुछ टाइप नहीं करना।",
            )}
          </p>
        </div>
      </section>

      <section className="rs-panel card">
        <h2 className="rs-q">{t("Which language will you speak?", "आप किस भाषा में बोलेंगी?")}</h2>
        <div className="rs-langs" role="radiogroup" aria-label={t("Speaking language", "बोलने की भाषा")}>
          {langs.map((l) => (
            <button key={l.id} role="radio" aria-checked={speech === l.id} className="rs-lang" onClick={() => setSpeech(l.id)}>
              <span className="rs-lang-name">{l.label}</span>
              <span className="rs-lang-note">{l.note}</span>
            </button>
          ))}
        </div>

        <button className="rs-cam" role="switch" aria-checked={camera} onClick={() => setCamera(!camera)}>
          {camera ? <Camera aria-hidden /> : <CameraOff aria-hidden />}
          <span>
            <b>{camera ? t("Camera allowed when Svaad asks", "Svaad पूछे तो कैमरा चलेगा") : t("Camera off", "कैमरा बंद")}</b>
            <small>{t("Svaad asks before every look. You can always say not now.", "हर बार पहले पूछेगा। आप कभी भी मना कर सकती हैं।")}</small>
          </span>
          <span className="rs-switch" aria-hidden />
        </button>

        {needsSignIn ? (
          <Link href="/auth?next=/record" className="btn primary big block">
            {t("Sign in to start a live session", "लाइव सत्र के लिए लॉग इन करें")}
          </Link>
        ) : (
          <button className="btn primary big block rs-go" onClick={() => go("new")} data-tour="record-start">
            <Mic aria-hidden />
            {t("Start cooking", "खाना बनाना शुरू करें")}
          </button>
        )}
        <p className="rs-consent">
          <ShieldCheck aria-hidden size={18} />
          <span>
            {serviceSessions
              ? t(
                  "The microphone is on only while the session runs. The recipe belongs to you, and it stays private until you choose to share it.",
                  "माइक सिर्फ़ सत्र के दौरान चालू रहता है। रेसिपी आपकी है, और जब तक आप न चाहें, निजी रहती है।",
                )
              : t(
                  "This demo plays a recorded sample conversation. Your microphone stays off. The recipe it makes is saved only in this browser.",
                  "यह डेमो एक रिकॉर्ड की हुई नमूना बातचीत चलाता है। आपका माइक बंद रहता है। रेसिपी सिर्फ़ इसी ब्राउज़र में रहती है।",
                )}
          </span>
        </p>
      </section>

      {!!drafts.data?.length && (
        <section className="rs-drafts">
          <h2 className="display h3">{t("Continue where you stopped", "जहाँ रुकी थीं, वहीं से")}</h2>
          <ul>
            {drafts.data.map((d) => {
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
    </div>
  );
}
