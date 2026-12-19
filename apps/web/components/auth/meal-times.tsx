"use client";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { DEFAULT_MEAL_TIMES, validMealTimes, type MealTimes } from "@svaad/contracts/fridge";
import { useApp } from "@/lib/app";
import { getMealTimes, sameMealTimes, setMealTimes, subscribeMealTimes } from "@/lib/meal-times";
import { Button } from "@/components/ui/button";

const FIELDS = [
  { key: "breakfast", en: "Breakfast from", hi: "सुबह का नाश्ता" },
  { key: "lunch", en: "Lunch from", hi: "दोपहर का खाना" },
  { key: "snack", en: "Evening snack from", hi: "शाम का नाश्ता" },
  { key: "dinner", en: "Dinner from", hi: "रात का खाना" },
] as const;

type Form = Omit<MealTimes, "lateNight"> & { lateNight: string; lateNightOn: boolean };

const formOf = (t: MealTimes): Form => ({ ...t, lateNight: t.lateNight ?? DEFAULT_MEAL_TIMES.lateNight!, lateNightOn: t.lateNight !== null });
const timesOf = ({ lateNightOn, ...f }: Form): MealTimes => ({ ...f, lateNight: lateNightOn ? f.lateNight : null });

/**
 * When the user eats, so "What can I make?" picks the right meal from the
 * clock. Saved in this browser. Until the user edits, the form shows the
 * saved times, so a change made in another tab shows up here too.
 */
export function MealTimesSettings() {
  const { t, toast } = useApp();
  const saved = useSyncExternalStore(subscribeMealTimes, getMealTimes, () => DEFAULT_MEAL_TIMES);
  // The edit in progress and the saved times it started from; null while untouched.
  const [draft, setDraft] = useState<{ base: MealTimes; form: Form } | null>(null);
  const [error, setError] = useState("");
  const form = draft?.form ?? formOf(saved);

  function edit(change: Partial<Form>) {
    setError("");
    setDraft({ base: draft?.base ?? saved, form: { ...form, ...change } });
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const next = timesOf(form);
    if (draft && !sameMealTimes(draft.base, saved)) {
      setDraft(null);
      setError(t("Meal times were changed somewhere else. These are the newest; make your change again.", "खाने का समय कहीं और बदला गया। ये सबसे नए हैं; अपना बदलाव फिर से करें।"));
      return;
    }
    const enabled = [...FIELDS.map((f) => form[f.key]), ...(form.lateNightOn ? [form.lateNight] : [])];
    if (enabled.some((v) => !v)) {
      setError(t("Fill in every time.", "हर समय भरें।"));
      return;
    }
    if (!validMealTimes(next)) {
      setError(t(
        "Times must be different and in order: breakfast, lunch, evening snack, dinner, then late night.",
        "समय अलग-अलग और इसी क्रम में हों: सुबह का नाश्ता, दोपहर का खाना, शाम का नाश्ता, रात का खाना, फिर देर रात।",
      ));
      return;
    }
    if (!setMealTimes(next)) {
      setError(t("This browser would not save the times. Check that site storage is allowed.", "यह ब्राउज़र समय सहेज नहीं पाया। साइट स्टोरेज की अनुमति जाँचें।"));
      return;
    }
    setDraft(null);
    setError("");
    toast(t("Meal times saved", "खाने का समय सहेज लिया"), "ok");
  }

  function reset() {
    if (!setMealTimes(null)) {
      setError(t("This browser would not save the times. Check that site storage is allowed.", "यह ब्राउज़र समय सहेज नहीं पाया। साइट स्टोरेज की अनुमति जाँचें।"));
      return;
    }
    setDraft(null);
    setError("");
    toast(t("Back to the usual times", "सामान्य समय पर लौट आए"), "ok");
  }

  return (
    <form id="meal-times" className="card pf-section pf-times" onSubmit={save} noValidate>
      <h2>{t("Meal times", "खाने का समय")}</h2>
      <p className="muted">
        {t(
          "“What can I make?” uses these to suggest breakfast, lunch, snack or dinner dishes. Each meal lasts until the next one starts. Saved on this device.",
          "“क्या बना सकते हैं?” इन्हीं से नाश्ते, दोपहर, शाम या रात के पकवान सुझाता है। हर खाना अगले के शुरू होने तक चलता है। इसी डिवाइस पर सहेजा जाता है।",
        )}
      </p>
      <div className="pf-times-grid">
        {FIELDS.map((f) => (
          <label key={f.key} className="field">
            <span>{t(f.en, f.hi + " से")}</span>
            <input className="input" type="time" required value={form[f.key]} onChange={(e) => edit({ [f.key]: e.target.value })} />
          </label>
        ))}
        <div className="field">
          <label className="pf-check">
            <input type="checkbox" checked={form.lateNightOn} onChange={() => edit({ lateNightOn: !form.lateNightOn })} />
            <span>{t("Late-night snack from", "देर रात का नाश्ता")}</span>
          </label>
          <input className="input" type="time" required={form.lateNightOn} aria-label={t("Late-night snack from", "देर रात का नाश्ता कब से")}
            disabled={!form.lateNightOn} value={form.lateNight} onChange={(e) => edit({ lateNight: e.target.value })} />
        </div>
      </div>
      {!form.lateNightOn && <p className="faint">{t("Dinner runs until breakfast.", "रात का खाना सुबह के नाश्ते तक चलेगा।")}</p>}
      {error && <p role="alert" className="pf-error">{error}</p>}
      <div className="pf-times-actions">
        <Button type="submit" variant="leaf">{t("Save meal times", "समय सहेजें")}</Button>
        <Button type="button" variant="secondary" onClick={reset}>{t("Use usual times", "सामान्य समय")}</Button>
      </div>
    </form>
  );
}
