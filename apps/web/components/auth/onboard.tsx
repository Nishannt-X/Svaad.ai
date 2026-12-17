"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, CircleHelp, Mic, Volume2 } from "lucide-react";
import { useApp } from "@/lib/app";
import { client } from "@/lib/api";
import { hush, openCamera, say, startMic } from "@/lib/session/media";
import type { Lang, Role } from "@/lib/model";
import { Button } from "@/components/ui/button";
import { LanguagePicker, RolePicker } from "./roles";

/** First run for people who are new to apps: four big steps, each can be read aloud. */
export function Onboard() {
  const { t, lang, setLang, user, setUser } = useApp();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [role, setRole] = useState<Role>(user?.role || "cook");
  const [level, setLevel] = useState<number | null>(null);
  const [micOk, setMicOk] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [camOk, setCamOk] = useState(false);
  const [problem, setProblem] = useState("");
  const stopMic = useRef<(() => void) | null>(null);
  const stopCam = useRef<(() => void) | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Hydrate the role once the user loads from storage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (user?.role) setRole(user.role);
  }, [user?.role]);

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  useEffect(
    () => () => {
      stopMic.current?.();
      stopCam.current?.();
      hush();
    },
    [],
  );

  const steps = [
    {
      title: t("Which language feels like home?", "कौन सी भाषा अपनी लगती है?"),
      text: t(
        "Choose the language for buttons and help. You can talk to Svaad in Hindi, Hinglish or English either way.",
        "बटन और मदद के लिए भाषा चुनें। Svaad से आप हिन्दी, हिंग्लिश या अंग्रेज़ी, किसी में भी बात कर सकती हैं।",
      ),
    },
    {
      title: t("Who is cooking?", "कौन पका रहा है?"),
      text: t("This helps Svaad greet the right person.", "इससे Svaad सही व्यक्ति का स्वागत करता है।"),
    },
    {
      title: t("Let Svaad hear and see", "Svaad को सुनने और देखने दें"),
      text: t(
        "Svaad listens while you cook. It turns on the camera only when it asks to see the pan, and you can always say no. Try both here.",
        "आप पकाती हैं तो Svaad सुनता है। कैमरा वह तभी चालू करता है जब कड़ाही देखना हो, और आप हमेशा मना कर सकती हैं। यहाँ दोनों आज़माकर देखें।",
      ),
    },
    {
      title: t("You are ready", "आप तैयार हैं"),
      text: t(
        "Put the pot on and start talking. Svaad will ask only what it needs.",
        "चूल्हा जलाइए और बोलना शुरू कीजिए। Svaad सिर्फ़ ज़रूरी बातें पूछेगा।",
      ),
    },
  ];
  const s = steps[step];

  function stopTests() {
    stopMic.current?.();
    stopMic.current = null;
    setLevel(null);
    stopCam.current?.();
    stopCam.current = null;
    setCamOn(false);
  }

  async function testMic() {
    setProblem("");
    if (stopMic.current) {
      stopMic.current();
      stopMic.current = null;
      setLevel(null);
      return;
    }
    try {
      setLevel(0);
      stopMic.current = await startMic(
        () => {},
        (rms) => {
          const v = Math.min(1, rms * 8);
          setLevel(v);
          if (v > 0.08) setMicOk(true);
        },
      );
    } catch {
      setLevel(null);
      setProblem(t("The microphone is blocked. Allow it in the browser settings.", "माइक बंद है। ब्राउज़र की सेटिंग में इजाज़त दें।"));
    }
  }

  async function testCam() {
    setProblem("");
    if (stopCam.current) {
      stopCam.current();
      stopCam.current = null;
      setCamOn(false);
      return;
    }
    setCamOn(true);
    try {
      await new Promise((r) => requestAnimationFrame(r));
      stopCam.current = await openCamera(video.current!);
      setCamOk(true);
    } catch {
      setCamOn(false);
      setProblem(t("The camera is blocked. You can still record by voice.", "कैमरा बंद है। आप फिर भी आवाज़ से रिकॉर्ड कर सकती हैं।"));
    }
  }

  async function finish(path: string) {
    stopTests();
    if (user) {
      try {
        setUser(await client.updateProfile({ onboarded: true, lang, role }));
      } catch {
        /* keep going; preferences can be changed in the profile */
      }
    }
    router.push(path);
  }

  function go(n: number) {
    hush();
    stopTests();
    setStep(n);
  }

  return (
    <div className="ob">
      <div className="ob-progress" aria-hidden>
        {steps.map((_, i) => (
          <i key={i} data-on={i <= step} />
        ))}
      </div>
      <p className="label">{t(`Step ${step + 1} of ${steps.length}`, `कदम ${step + 1} / ${steps.length}`)}</p>
      <div className="ob-step" key={step}>
        <div className="ob-head">
          <h1 ref={heading} tabIndex={-1} className="display h2">
            {s.title}
          </h1>
          <Button variant="secondary" size="icon" className="ob-speak" onClick={() => say(s.title + ". " + s.text, lang)} aria-label={t("Read this aloud", "यह पढ़कर सुनाएँ")}>
            <Volume2 />
          </Button>
        </div>
        <p className="lede">{s.text}</p>

        <div className="ob-body">
          {step === 0 && <LanguagePicker value={lang} onChange={(l: Lang) => setLang(l)} />}
          {step === 1 && <RolePicker value={role} onChange={setRole} />}
          {step === 2 && (
            <>
              <div className="ob-test">
                <div className="ob-test-head">
                  <b>
                    <Mic aria-hidden size={20} /> {t("Microphone", "माइक")}
                  </b>
                  {micOk && (
                    <span className="ob-ok">
                      <CheckCircle2 size={18} aria-hidden /> {t("I can hear you", "आवाज़ आ रही है")}
                    </span>
                  )}
                  <Button variant="secondary" onClick={testMic}>
                    {level === null ? t("Test microphone", "माइक जाँचें") : t("Stop", "बंद करें")}
                  </Button>
                </div>
                {level !== null && (
                  <>
                    <div className="ob-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} aria-label={t("Voice level", "आवाज़ का स्तर")}>
                      <i style={{ width: `${Math.round(level * 100)}%` }} />
                    </div>
                    <p className="faint" style={{ margin: 0 }}>
                      {t("Say something, like \"aaj dal banayenge\".", "कुछ बोलिए, जैसे \"आज दाल बनाएँगे\"।")}
                    </p>
                  </>
                )}
              </div>
              <div className="ob-test">
                <div className="ob-test-head">
                  <b>
                    <Camera aria-hidden size={20} /> {t("Camera", "कैमरा")}
                  </b>
                  {camOk && (
                    <span className="ob-ok">
                      <CheckCircle2 size={18} aria-hidden /> {t("Camera works", "कैमरा चल रहा है")}
                    </span>
                  )}
                  <Button variant="secondary" onClick={testCam}>
                    {camOn ? t("Stop", "बंद करें") : t("Test camera", "कैमरा जाँचें")}
                  </Button>
                </div>
                {camOn && <video ref={video} className="ob-video" muted playsInline aria-label={t("Camera preview", "कैमरा झलक")} />}
              </div>
              {problem && (
                <p className="au-error" role="alert">
                  {problem}
                </p>
              )}
            </>
          )}
          {step === 3 && (
            <div className="ob-finish">
              <Button size="big" onClick={() => finish("/record")}>
                <Mic aria-hidden /> {t("Record my first recipe", "अपनी पहली विधि रिकॉर्ड करें")}
              </Button>
              <Button variant="secondary" size="big" onClick={() => finish("/kitchen?tour=1")}>
                <CircleHelp aria-hidden /> {t("Show me around first", "पहले सब दिखाइए")}
              </Button>
              <Button variant="quiet" onClick={() => finish("/kitchen")}>
                {t("Go to my kitchen", "मेरी रसोई चलें")}
              </Button>
            </div>
          )}
        </div>

        <div className="ob-nav">
          {step > 0 ? (
            <Button variant="quiet" size="big" onClick={() => go(step - 1)}>
              <ArrowLeft aria-hidden /> {t("Back", "पीछे")}
            </Button>
          ) : (
            <span />
          )}
          {step < steps.length - 1 && (
            <Button variant="leaf" size="big" onClick={() => go(step + 1)}>
              {t("Next", "आगे")} <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
