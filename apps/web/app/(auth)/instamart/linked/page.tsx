"use client";
/**
 * Where Swiggy sign-in lands when the callback page has no window to post
 * back to (embedded browsers, some phones and in-app browsers open it in a
 * detached tab). The service sends her here with the sign-in result in the
 * fragment (#state=…&code=…), which never reaches a server log. This tab
 * finishes linking, then tells the Svaad tab that started it, over
 * BroadcastChannel or, failing that, a storage event.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { serviceMode } from "@/lib/api";
import { useApp } from "@/lib/app";
import { instamart, instamartProblem } from "@/lib/instamart";
import { ButtonLink } from "@/components/ui/button";

type Phase = "reading" | "linking" | "done" | "missing" | "signed_out" | "failed";

/** Lets the sheet on the fridge screen know, in whichever way this browser supports. */
function announceLinked() {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("svaad-instamart");
      channel.postMessage({ type: "svaad-instamart-linked" });
      channel.close();
    }
  } catch { /* the storage event below still reaches other tabs */ }
  try {
    localStorage.setItem("svaad-instamart-linked", String(Date.now()));
  } catch { /* storage blocked: the sheet's own window check still works */ }
}

export default function InstamartLinked() {
  const { t, user, ready } = useApp();
  const [phase, setPhase] = useState<Phase>("reading");
  const captured = useRef<{ state: string; code: string } | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Read the one-time sign-in result once, and take it out of the address bar and history.
    if (!captured.current) {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      captured.current = { state: hash.get("state") ?? "", code: hash.get("code") ?? "" };
      if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    if (!ready || started.current) return;
    started.current = true;
    const { state, code } = captured.current;
    void (async () => {
      if (!state || !code) return setPhase("missing");
      if (serviceMode && !user?.token) return setPhase("signed_out");
      setPhase("linking");
      try {
        await instamart.link(state, code);
        announceLinked();
        setPhase("done");
      } catch (e) {
        setPhase(instamartProblem(e).code === "signed_out" ? "signed_out" : "failed");
      }
    })();
  }, [ready, user?.token]);

  return (
    <section className="im-linked card" aria-live="polite">
      {(phase === "reading" || phase === "linking") && (
        <>
          <Loader2 className="im-spin" aria-hidden />
          <h1 className="display h2">{t("Connecting Swiggy…", "Swiggy जुड़ रहा है…")}</h1>
        </>
      )}
      {phase === "done" && (
        <>
          <p className="im-ok"><Check aria-hidden />{t("Swiggy is connected", "Swiggy जुड़ गया")}</p>
          <h1 className="display h2">{t("Go back to your Svaad tab to finish your order.", "ऑर्डर पूरा करने के लिए Svaad वाले टैब पर लौट जाएँ।")}</h1>
          <p className="muted">{t("You can close this tab.", "यह टैब बंद कर सकते हैं।")}</p>
          <ButtonLink href="/fridge" size="big" variant="secondary" block>{t("Open What can I make?", "क्या बना सकते हैं? खोलें")}</ButtonLink>
        </>
      )}
      {phase === "signed_out" && (
        <>
          <h1 className="display h2">{t("Sign in to Svaad first", "पहले Svaad में लॉग इन करें")}</h1>
          <p>{t(
            "This Swiggy sign-in can’t be used without your Svaad account, and it expires soon. Sign in, then connect Swiggy again from What can I make?",
            "Svaad खाते के बिना यह Swiggy साइन-इन काम नहीं करेगा, और जल्द ही इसकी समय-सीमा खत्म हो जाएगी। लॉग इन करें, फिर क्या बना सकते हैं? से Swiggy दोबारा जोड़ें।",
          )}</p>
          <ButtonLink href="/auth?next=/fridge" size="big" block>{t("Sign in", "लॉग इन करें")}</ButtonLink>
        </>
      )}
      {(phase === "failed" || phase === "missing") && (
        <>
          <h1 className="display h2">{t("Swiggy isn’t connected", "Swiggy नहीं जुड़ा")}</h1>
          <p role="alert">{phase === "missing"
            ? t("This page didn’t get a Swiggy sign-in. Connect again from What can I make?", "इस पन्ने तक Swiggy साइन-इन नहीं पहुँचा। क्या बना सकते हैं? से फिर से जोड़ें।")
            : t("Swiggy sign-in expired or was started in another account. Connect again from What can I make?", "Swiggy साइन-इन की समय-सीमा खत्म हो गई या किसी दूसरे खाते से शुरू हुआ था। क्या बना सकते हैं? से फिर से जोड़ें।")}</p>
          <ButtonLink href="/fridge" size="big" block>{t("Open What can I make?", "क्या बना सकते हैं? खोलें")}</ButtonLink>
        </>
      )}
    </section>
  );
}
