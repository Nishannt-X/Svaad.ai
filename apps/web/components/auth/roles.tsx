"use client";
import { CookingPot, GraduationCap, HeartHandshake } from "lucide-react";
import { useApp } from "@/lib/app";
import type { Lang, Role } from "@/lib/model";

export const roles: { id: Role; icon: typeof CookingPot; en: string; hi: string; noteEn: string; noteHi: string }[] = [
  {
    id: "cook",
    icon: CookingPot,
    en: "I cook",
    hi: "मैं खाना बनाती/बनाता हूँ",
    noteEn: "Record my recipes and make my book",
    noteHi: "अपनी विधियाँ रिकॉर्ड करूँ और अपनी किताब बनाऊँ",
  },
  {
    id: "learner",
    icon: GraduationCap,
    en: "I want to learn",
    hi: "मैं सीखना चाहता/चाहती हूँ",
    noteEn: "Find family recipes and cook along",
    noteHi: "घर की विधियाँ खोजूँ और साथ में पकाऊँ",
  },
  {
    id: "family",
    icon: HeartHandshake,
    en: "I'm recording for an elder",
    hi: "मैं घर के किसी बड़े के लिए रिकॉर्ड कर रहा/रही हूँ",
    noteEn: "Dadi or nani cooks, I hold the phone",
    noteHi: "दादी या नानी पकाएँ, फ़ोन मैं पकड़ूँ",
  },
];

/** Big, tappable role cards. */
export function RolePicker({ value, onChange }: { value: Role; onChange: (r: Role) => void }) {
  const { t } = useApp();
  return (
    <div className="au-roles" role="radiogroup" aria-label={t("What brings you here", "आप किसलिए आए हैं")}>
      {roles.map((r) => (
        <button
          key={r.id}
          type="button"
          role="radio"
          aria-checked={value === r.id}
          className="au-role"
          onClick={() => onChange(r.id)}
        >
          <r.icon aria-hidden />
          <span>
            <b>{t(r.en, r.hi)}</b>
            <small>{t(r.noteEn, r.noteHi)}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Two big language buttons. Each label is written in its own script. */
export function LanguagePicker({ value, onChange }: { value: Lang; onChange: (l: Lang) => void }) {
  const { t } = useApp();
  return (
    <div className="au-langs" role="radiogroup" aria-label={t("Language", "भाषा")}>
      <button type="button" role="radio" aria-checked={value === "hi"} className="au-lang" onClick={() => onChange("hi")} lang="hi">
        <b className="hindi">हिन्दी</b>
        <small>Hindi</small>
      </button>
      <button type="button" role="radio" aria-checked={value === "en"} className="au-lang" onClick={() => onChange("en")} lang="en">
        <b className="display">English</b>
        <small>अंग्रेज़ी</small>
      </button>
    </div>
  );
}
