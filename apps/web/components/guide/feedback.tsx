"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Mic, Square } from "lucide-react";
import { FEEDBACK_TAGS, FEEDBACK_TEXT_MAX, type FeedbackTag } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp } from "@/lib/app";
import { feedbackLabels } from "@/lib/guide/feedback";
import { canListen, listen } from "@/lib/session/media";

export function CookReport({ id, local }: { id: string; local: boolean }) {
  const { t, lang, toast } = useApp();
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [note, setNote] = useState("");
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "sent">("idle");
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const dictate = () => {
    if (listening) {
      stop.current?.();
      setListening(false);
      return;
    }
    setListening(true);
    stop.current = listen(lang, (text, final) => {
      if (!final) return;
      setNote((prev) => [prev, text.trim()].filter(Boolean).join(" ").slice(0, FEEDBACK_TEXT_MAX));
      stop.current?.();
      setListening(false);
    }, () => {
      setListening(false);
      toast(t("Microphone unavailable. You can still choose a reaction.", "माइक उपलब्ध नहीं है। नीचे अपनी राय चुन सकते हैं।"), "error");
    });
  };

  const send = async () => {
    setStatus("saving");
    try {
      await client.leaveFeedback(id, {
        kind: tags.length === 1 && tags[0] === "came_out_well" ? "praise" : "taste",
        tags,
        text: note.trim(),
      });
      setStatus("sent");
    } catch {
      setStatus("idle");
      toast(t("Couldn’t send your feedback. Try again.", "राय नहीं भेज पाए। फिर कोशिश करें।"), "error");
    }
  };

  if (status === "sent") return (
    <p className="g-cooked" role="status">
      <Check aria-hidden />
      {local ? t("Feedback saved in this browser.", "राय इस ब्राउज़र में सहेजी गई।") : t("Feedback sent to the cook.", "राय रसोइए को भेज दी गई।")}
    </p>
  );
  return (
    <section className="g-report" aria-labelledby="report-title">
      <h2 id="report-title" className="display h3">{t("How did it go?", "कैसी बनी?")}</h2>
      <p className="g-dim">
        {local
          ? t("Demo feedback stays in this browser.", "डेमो में आपकी राय इसी ब्राउज़र में रहती है।")
          : t("The cook sees your feedback without your account name. Leave out personal details.", "रसोइए को आपकी राय बिना आपके नाम के मिलेगी। निजी जानकारी न लिखें।")}
      </p>
      <div className="g-report-chips">
        {FEEDBACK_TAGS.map((tag) => (
          <button key={tag} disabled={status === "saving"} aria-pressed={tags.includes(tag)}
            onClick={() => setTags((prev) => prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag])}>
            {t(...feedbackLabels[tag])}
          </button>
        ))}
      </div>
      <div className="g-report-note">
        <textarea className="input" rows={2} value={note} maxLength={FEEDBACK_TEXT_MAX}
          placeholder={t("Add a note (optional)", "कुछ और बताना चाहें तो लिखें")}
          aria-label={t("Note for the cook", "रसोइए के लिए संदेश")}
          disabled={status === "saving"} onChange={(e) => setNote(e.target.value)} />
        {canListen() && (
          <button className="g-round" onClick={dictate} disabled={status === "saving"} aria-pressed={listening}
            aria-label={listening ? t("Stop listening", "सुनना रोकें") : t("Speak a note", "बोलकर संदेश दें")}>
            {listening ? <Square /> : <Mic />}
          </button>
        )}
      </div>
      <button className="btn secondary" onClick={send} disabled={(!tags.length && !note.trim()) || listening || status === "saving"}>
        {listening ? t("Listening…", "सुन रहे हैं…") : status === "saving" ? t("Saving…", "सहेज रहे हैं…") :
          local ? t("Save feedback", "राय सहेजें") : t("Send feedback", "राय भेजें")}
      </button>
    </section>
  );
}
