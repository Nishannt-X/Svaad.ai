"use client";
import Image from "next/image";
import Link from "next/link";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Info, Loader2, ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app";
import { client, type AuthMode } from "@/lib/api";
import { cooks } from "@/lib/seeds";
import type { Lang, Role } from "@/lib/model";
import { Button } from "@/components/ui/button";
import { LanguagePicker, RolePicker } from "./roles";
import { serviceSessions } from "@/lib/session/link";

/** Only same-site paths are accepted as a return address. */
function safeNext(raw: string | null) {
  return raw && raw.startsWith("/") && !raw.startsWith("//") && !/[\\\u0000-\u001f]/.test(raw) ? raw : null;
}

export function AuthScreen() {
  return (
    <Suspense fallback={<div className="au-wrap" />}>
      <Auth />
    </Suspense>
  );
}

function Auth() {
  const { t, lang, setLang, setUser, user } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [mode, setMode] = useState<"signin" | "signup">(params.get("mode") === "signup" ? "signup" : "signin");
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [role, setRole] = useState<Role>("cook");
  const [elderName, setElderName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [code, setCode] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    client.authMode().then(setAuthMode, () => setAuthMode(null));
  }, []);

  const needsConsent = mode === "signup" && role !== "learner";

  function go(path: string) {
    router.push(next || path);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    if (recovering) {
      setBusy("form");
      try {
        if (resetSent) {
          await client.resetPassword!(email.trim(), code.trim(), password);
          setRecovering(false);
          setResetSent(false);
          setPassword("");
          setCode("");
          setNotice(t("Password updated. You can sign in now.", "पासवर्ड बदल गया है। अब लॉग इन करें।"));
        } else {
          await client.forgotPassword!(email.trim());
          setResetSent(true);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally { setBusy(null); }
      return;
    }
    if (mode === "signup" && !confirming && !name.trim()) {
      setError(t("Please enter your name.", "कृपया अपना नाम लिखें।"));
      return;
    }
    if (needsConsent && !consent) {
      setError(t("Please confirm the recording note first.", "कृपया पहले रिकॉर्डिंग वाली बात पर सहमति दें।"));
      return;
    }
    setBusy("form");
    try {
      if (confirming) {
        await client.confirmEmail?.(email.trim(), code.trim());
        const u = await client.signIn(email.trim(), password);
        setUser(u);
        go(u.onboarded === false ? "/onboard" : "/kitchen");
        return;
      }
      if (mode === "signup") {
        const u = await client.signUp({
          email: email.trim(),
          password,
          name: name.trim() || email.split("@")[0],
          lang,
          role,
          elderName: role === "family" ? elderName.trim() : undefined,
        });
        setUser(u);
        go("/onboard");
      } else {
        const u = await client.signIn(email.trim(), password);
        setUser(u);
        go(u.onboarded === false ? "/onboard" : "/kitchen");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "CONFIRM_EMAIL") {
        setConfirming(true);
        setError("");
      } else setError(msg);
    } finally {
      setBusy(null);
    }
  }

  async function resendCode() {
    if (busy) return;
    setBusy("resend");
    setError("");
    setNotice("");
    try {
      await client.resendConfirmation!(email.trim());
      setNotice(t("A new code has been sent. Check your email.", "नया कोड भेज दिया गया है। अपना ईमेल देखें।"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(null); }
  }

  async function resendResetCode() {
    if (busy) return;
    setBusy("resend");
    setError("");
    setNotice("");
    try {
      await client.forgotPassword!(email.trim());
      setNotice(t("A new code has been sent. Check your email.", "नया कोड भेज दिया गया है। अपना ईमेल देखें।"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(null); }
  }

  async function asCook(id: string) {
    setBusy(id);
    setError("");
    try {
      const u = await client.signInAsCook(id);
      setUser(u);
      go("/kitchen");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  const modeHint =
    authMode === "demo"
      ? t("Demo mode: accounts stay in this browser only.", "डेमो मोड: खाते सिर्फ़ इसी ब्राउज़र में रहते हैं।")
      : authMode === "cognito"
        ? t("Secure sign-in with Amazon Cognito.", "Amazon Cognito से सुरक्षित लॉग इन।")
        : authMode === "local"
          ? t("Signed in with the Svaad service.", "Svaad सेवा से लॉग इन।")
          : authMode === "dev"
            ? t("Development service: any password works.", "डेवलपमेंट सेवा: कोई भी पासवर्ड चलेगा।")
            : "";

  return (
    <div className="au-wrap">
      <aside className="au-art" aria-hidden>
        <Image src="/art/leela.webp" alt="" fill sizes="(min-width: 960px) 42vw, 0px" style={{ objectFit: "cover" }} />
        <div className="au-art-quote">
          <p className="display">&ldquo;{t(cooks[0].quote.en, cooks[0].quote.hi)}&rdquo;</p>
          <span>{t("Leela, a sample cook", "लीला, एक नमूना रसोइया")}</span>
        </div>
      </aside>

      <div className="au-panel">
        {user && !confirming ? (
          <div className="au-signed">
            <h1 className="display h2">{t(`You're signed in as ${user.name}`, `आप ${user.name} के नाम से लॉग इन हैं`)}</h1>
            <div className="au-actions">
              <Button size="big" onClick={() => go("/kitchen")}>
                {t("Go to my kitchen", "मेरी रसोई चलें")} <ArrowRight aria-hidden />
              </Button>
              <Button
                variant="secondary"
                size="big"
                onClick={() => {
                  client.signOut();
                  setUser(null);
                }}
              >
                {t("Use another account", "दूसरे खाते से")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="seg au-tabs" aria-label={t("Sign in or sign up", "लॉग इन या साइन अप")}>
              <button
                type="button"
                aria-pressed={mode === "signin" && !confirming}
                disabled={!!busy}
                onClick={() => {
                  setMode("signin");
                  setConfirming(false);
                  setRecovering(false);
                  setNotice("");
                  setError("");
                }}
              >
                {t("Sign in", "लॉग इन")}
              </button>
              <button
                type="button"
                aria-pressed={mode === "signup"}
                disabled={!!busy}
                onClick={() => {
                  setMode("signup");
                  setConfirming(false);
                  setRecovering(false);
                  setNotice("");
                  setError("");
                }}
              >
                {t("Create account", "खाता बनाएँ")}
              </button>
            </div>

            <h1 className="display h2 au-title">
              {recovering ? t("Reset your password", "अपना पासवर्ड बदलें") : confirming
                ? t("Check your email", "अपना ईमेल देखें")
                : mode === "signup"
                  ? t("Welcome to the kitchen", "रसोई में स्वागत है")
                  : t("Welcome back", "फिर से स्वागत है")}
            </h1>
            <p className="au-intro muted">
              {recovering ? t("We'll email you a code to reset your password.", "पासवर्ड बदलने के लिए हम आपको ईमेल पर कोड भेजेंगे।") : confirming ? t("Enter the code to finish creating your account.", "खाता बनाने के लिए कोड लिखें।") : mode === "signup" ? t("Save your recipes and return to them whenever you like.", "अपनी विधियाँ सहेजें और जब चाहें वापस आएँ।") : t("Sign in to return to your kitchen.", "अपनी रसोई में वापस जाने के लिए लॉग इन करें।")}
            </p>
            {!confirming && !recovering && <p className="au-fine au-explore"><Link href="/record" className="lp-link">{serviceSessions ? t("Explore recording", "रिकॉर्डिंग के बारे में जानें") : t("Try a sample session without an account", "बिना खाते के नमूना सत्र देखें")}</Link></p>}
            {modeHint && (
              <p className="au-hint" role="status">
                <Info aria-hidden size={16} /> {modeHint}
              </p>
            )}

            <form className="au-form" onSubmit={submit} onChange={() => error && setError("")}>
              {recovering ? (
                <>
                  <label className="field"><span>{t("Email", "ईमेल")}</span><input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={resetSent} required /></label>
                  {resetSent && <>
                    <label className="field"><span>{t("Email code", "ईमेल कोड")}</span><input className="input" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /></label>
                    <label className="field"><span>{t("New password", "नया पासवर्ड")}</span><input className="input" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /><small className="faint">{t("At least 8 characters", "कम से कम 8 अक्षर")}</small></label>
                    <button type="button" className="lp-link" disabled={!!busy} onClick={resendResetCode}>{t("Resend reset code", "रीसेट कोड फिर भेजें")}</button>
                  </>}
                </>
              ) : confirming ? (
                <>
                  <p className="muted">
                    {t(`Check ${email} for your code, or request a new one.`, `${email} पर कोड देखें, या नया कोड मँगाएँ।`)}
                  </p>
                  <label className="field">
                    <span>{t("Code", "कोड")}</span>
                    <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
                  </label>
                  <button type="button" className="lp-link" disabled={!!busy} onClick={resendCode}>{t("Resend code", "कोड फिर भेजें")}</button>
                </>
              ) : (
                <>
                  {mode === "signup" && (
                      <label className="field">
                        <span>{t("Your name", "आपका नाम")}</span>
                        <input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
                      </label>
                  )}
                  <label className="field">
                    <span>{t("Email", "ईमेल")}</span>
                    <input className="input" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  </label>
                  <label className="field">
                    <span>{t("Password", "पासवर्ड")}</span>
                    <span className="au-password">
                    <input
                      className="input"
                      type={showPassword ? "text" : "password"}
                      autoComplete={mode === "signup" ? "new-password" : "current-password"}
                      minLength={mode === "signup" ? 8 : undefined}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button type="button" className="au-password-toggle" onClick={() => setShowPassword((show) => !show)} aria-label={showPassword ? t("Hide password", "पासवर्ड छिपाएँ") : t("Show password", "पासवर्ड दिखाएँ")} aria-pressed={showPassword}>
                      {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    </button>
                    </span>
                    {mode === "signup" && <small className="faint">{t("At least 8 characters", "कम से कम 8 अक्षर")}</small>}
                  </label>
                  {mode === "signin" && authMode === "cognito" && <button type="button" className="lp-link" onClick={() => { setRecovering(true); setResetSent(false); setError(""); setNotice(""); setPassword(""); }}>{t("Forgot password?", "पासवर्ड भूल गए?")}</button>}
                  {mode === "signup" && (
                    <details className="au-preferences">
                      <summary>{t("Language and how you'll use Svaad", "भाषा और आप Svaad कैसे इस्तेमाल करेंगे")}
                        <small>{role === "family" ? t("Recording for someone", "किसी और के लिए रिकॉर्डिंग") : role === "learner" ? t("Learning to cook", "खाना बनाना सीखना") : t("Cooking for myself", "अपने लिए पकाना")}</small>
                      </summary>
                      <div className="au-preferences-content">
                      <fieldset className="au-group">
                        <legend>{t("Language", "भाषा")}</legend>
                        <LanguagePicker value={lang} onChange={(l: Lang) => setLang(l)} />
                      </fieldset>
                      <fieldset className="au-group">
                        <legend>{t("What brings you here", "आप किसलिए आए हैं")}</legend>
                        <RolePicker value={role} onChange={(nextRole) => { setRole(nextRole); setConsent(false); }} />
                      </fieldset>
                      {role === "family" && (
                        <label className="field">
                          <span>{t("Whose recipes are these?", "ये किसकी विधियाँ हैं?")}</span>
                          <input
                            className="input"
                            value={elderName}
                            onChange={(e) => setElderName(e.target.value)}
                            placeholder={t("For example, Dadi or Kamla Devi", "जैसे, दादी या कमला देवी")}
                          />
                        </label>
                      )}
                      </div>
                    </details>
                  )}
                  {needsConsent && (
                    <label className="au-consent">
                      <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                      <span>
                        <ShieldCheck aria-hidden />
                        {role === "family"
                          ? t(
                              "They know they are being recorded and agree. Their voice, photos and recipes stay in this account, and they decide what is shared.",
                              "उन्हें पता है कि रिकॉर्डिंग हो रही है और वे सहमत हैं। उनकी आवाज़, फ़ोटो और विधियाँ इसी खाते में रहती हैं, और क्या बाँटना है यह वे तय करती हैं।",
                            )
                          : t(
                              "I agree to be recorded while I cook. My voice, photos and recipes stay in my account, and I decide what is shared.",
                              "मैं पकाते समय रिकॉर्ड होने के लिए सहमत हूँ। मेरी आवाज़, फ़ोटो और विधियाँ मेरे खाते में रहती हैं, और क्या बाँटना है यह मैं तय करती/करता हूँ।",
                            )}
                      </span>
                    </label>
                  )}
                </>
              )}

              {error && (
                <p className="au-error" role="alert">
                  {error}
                </p>
              )}
              {notice && <p className="au-hint" role="status">{notice}</p>}

              <Button type="submit" size="big" block disabled={!!busy}>
                {busy === "form" && <Loader2 className="au-spin" aria-hidden />}
                {recovering ? (resetSent ? t("Reset password", "पासवर्ड बदलें") : t("Send reset code", "रीसेट कोड भेजें")) : confirming
                  ? t("Confirm and sign in", "पुष्टि करें और लॉग इन करें")
                  : mode === "signup"
                    ? t("Create my account", "मेरा खाता बनाएँ")
                    : t("Sign in", "लॉग इन")}
              </Button>
              {recovering && <button type="button" className="lp-link" disabled={!!busy} onClick={() => { setRecovering(false); setResetSent(false); setCode(""); setError(""); }}>{t("Back to sign in", "लॉग इन पर वापस जाएँ")}</button>}
            </form>

            {authMode === "demo" && <div className="au-samples">
              <h2>{t("Just looking? Explore as a sample cook", "सिर्फ़ देखना है? किसी नमूना रसोइये के रूप में देखें")}</h2>
              <div className="au-sample-row">
                {cooks.slice(0, 3).map((c) => (
                  <button key={c.id} type="button" className="au-sample" onClick={() => asCook(c.id)} disabled={!!busy}>
                    <span className="au-sample-initial display" aria-hidden>
                      {t(c.name.en, c.name.hi).slice(0, 1)}
                    </span>
                    <span>
                      <b>{t(c.name.en, c.name.hi)}</b>
                      <small>{t(c.place.en, c.place.hi)}</small>
                    </span>
                    {busy === c.id && <Loader2 className="au-spin" aria-hidden />}
                  </button>
                ))}
              </div>
              <p className="faint au-fine">
                {t("Sample cooks are fictional. Their books and sales are demo data.", "नमूना रसोइये काल्पनिक हैं। उनकी किताबें और बिक्री डेमो डेटा है।")}
              </p>
            </div>}
          </>
        )}
      </div>
    </div>
  );
}
