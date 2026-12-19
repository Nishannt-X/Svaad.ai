"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, CircleHelp, LogOut, Server, Wallet } from "lucide-react";
import { useApp } from "@/lib/app";
import { client, serviceMode } from "@/lib/api";
import type { Role } from "@/lib/model";
import { Button, ButtonLink } from "@/components/ui/button";
import { TopBar } from "@/components/shell/app-shell";
import { startTour } from "@/components/tour/tour";
import { LanguagePicker, RolePicker, roles } from "./roles";
import { CookMemory } from "./memory";
import { MealTimesSettings } from "./meal-times";

export function Profile() {
  const { t, lang, setLang, user, setUser, toast, ready } = useApp();
  const router = useRouter();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("cook");
  const [elderName, setElderName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    // Load the form from the signed-in user.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(user.name);
    setRole(user.role || "cook");
    setElderName(user.elderName || "");
  }, [user]);

  if (!ready) return <TopBar title={t("Profile", "प्रोफ़ाइल")} />;

  if (!user)
    return (
      <div className="pf">
        <TopBar title={t("Profile", "प्रोफ़ाइल")} />
        <div className="card pf-guest">
          <h1 className="display h2">{t("You are cooking as a guest", "आप मेहमान के रूप में पका रही हैं")}</h1>
          <p className="muted">
            {t("Sign in to keep your books, sell them and see your earnings.", "किताबें रखने, बेचने और कमाई देखने के लिए लॉग इन करें।")}
          </p>
          <ButtonLink href="/auth?next=/me" size="big">
            {t("Sign in or create an account", "लॉग इन करें या खाता बनाएँ")}
          </ButtonLink>
          <LanguagePicker value={lang} onChange={setLang} />
        </div>
        <MealTimesSettings />
      </div>
    );

  const roleInfo = roles.find((r) => r.id === (user.role || "cook"));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      setUser(
        await client.updateProfile({
          name: name.trim() || user!.name,
          role,
          lang,
          elderName: role === "family" ? elderName.trim() : undefined,
        }),
      );
      toast(t("Saved", "सहेज लिया"), "ok");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pf">
      <TopBar title={t("Profile", "प्रोफ़ाइल")} />
      <div className="card pf-card">
        <span className="pf-avatar" aria-hidden>
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <div>
          <h1 className="display">{user.name}</h1>
          <p className="muted">
            {roleInfo ? t(roleInfo.en, roleInfo.hi) : ""}
            {user.elderName ? " · " + t(`for ${user.elderName}`, `${user.elderName} के लिए`) : ""}
          </p>
          <p className="faint">{user.email}</p>
        </div>
      </div>

      <nav className="card pf-links" aria-label={t("Your kitchen", "आपकी रसोई")}>
        <Link href="/earnings" className="pf-link">
          <Wallet aria-hidden />
          <span>
            {t("Earnings", "कमाई")}
            <small>{t("Sales of your books, 80% to you", "आपकी किताबों की बिक्री, 80% आपका")}</small>
          </span>
          <ChevronRight className="pf-chev" aria-hidden />
        </Link>
        <Link href="/shelf?tab=bought" className="pf-link">
          <BookOpen aria-hidden />
          <span>
            {t("Books I bought", "मेरी खरीदी किताबें")}
            <small>{t("Open them or cook along", "खोलें या साथ में पकाएँ")}</small>
          </span>
          <ChevronRight className="pf-chev" aria-hidden />
        </Link>
        <button type="button" className="pf-link" onClick={() => startTour()}>
          <CircleHelp aria-hidden />
          <span>
            {t("Show me around", "मुझे सब दिखाइए")}
            <small>{t("A spoken walkthrough of the app", "ऐप की बोलकर सैर")}</small>
          </span>
          <ChevronRight className="pf-chev" aria-hidden />
        </button>
      </nav>

      <form className="card pf-section" onSubmit={save}>
        <h2>{t("Your details", "आपकी जानकारी")}</h2>
        <label className="field">
          <span>{t("Name", "नाम")}</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <div className="field">
          <span>{t("Language", "भाषा")}</span>
          <LanguagePicker value={lang} onChange={setLang} />
        </div>
        <div className="field">
          <span>{t("I am here to", "मैं यहाँ हूँ")}</span>
          <RolePicker value={role} onChange={setRole} />
        </div>
        {role === "family" && (
          <label className="field">
            <span>{t("Whose recipes are these?", "ये किसकी विधियाँ हैं?")}</span>
            <input className="input" value={elderName} onChange={(e) => setElderName(e.target.value)} />
          </label>
        )}
        <Button type="submit" variant="leaf" size="big" disabled={saving}>
          {t("Save", "सहेजें")}
        </Button>
      </form>

      <CookMemory />

      <MealTimesSettings />

      <div className="card pf-mode">
        <Server aria-hidden size={18} />
        <p className="muted">
          {serviceMode
            ? t("Connected to the Svaad service. Your books are saved to your account.", "Svaad सेवा से जुड़ा है। आपकी किताबें आपके खाते में सहेजी जाती हैं।")
            : t(
                "Demo mode. Accounts, books and purchases are saved in this browser only, and no money moves.",
                "डेमो मोड। खाते, किताबें और खरीदारी सिर्फ़ इसी ब्राउज़र में रहती हैं, और कोई पैसा नहीं लगता।",
              )}
          {user.demoCookId ? " " + t("You are exploring as a fictional sample cook.", "आप एक काल्पनिक नमूना रसोइये के रूप में देख रहे हैं।") : ""}
        </p>
      </div>

      <Button
        variant="secondary"
        size="big"
        onClick={() => {
          client.signOut();
          setUser(null);
          router.push("/");
        }}
      >
        <LogOut aria-hidden /> {t("Sign out", "लॉग आउट")}
      </Button>
    </div>
  );
}
