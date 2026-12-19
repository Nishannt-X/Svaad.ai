"use client";

import Link from "next/link";
import { ArrowUp, ArrowUpRight, Headphones } from "lucide-react";
import { BrandMark } from "@/components/shell/brand";
import { useApp } from "@/lib/app";
import { serviceSessions } from "@/lib/session/link";

export function LandingFooter({ sampleId }: { sampleId: string }) {
  const { t, user } = useApp();
  const groups = [
    {
      title: t("Find a recipe", "रेसिपी खोजें"),
      links: [
        ["/fridge", t("What can I make?", "क्या बना सकते हैं?")],
        ["/market", t("Recipe market", "रेसिपी बाज़ार")],
        ["/market?health=high_protein", t("High-protein recipes", "प्रोटीन से भरपूर रेसिपी")],
        [`/guide/${sampleId}`, t("Cook along with Leela", "लीला के साथ पकाएँ")],
      ],
    },
    {
      title: t("Make a book", "किताब बनाएँ"),
      links: [
        ["/record", serviceSessions ? t("Record a recipe", "रेसिपी रिकॉर्ड करें") : t("Try a recording", "नमूना रिकॉर्डिंग देखें")],
        [`/understood/${sampleId}`, t("How Svaad listens", "स्वाद कैसे सुनता है")],
        [`/book/${sampleId}`, t("Read a sample book", "नमूना किताब पढ़ें")],
        ["/shelf?tab=drafts", t("Continue a draft", "ड्राफ़्ट पूरा करें")],
      ],
    },
    {
      title: t("My kitchen", "मेरी रसोई"),
      links: [
        ["/kitchen", t("Kitchen home", "रसोई खोलें")],
        ["/shelf", t("My books", "मेरी किताबें")],
        ["/earnings", t("Sales and earnings", "बिक्री और कमाई")],
        [user ? "/me#mem-title" : "/auth?next=/me", user ? t("Profile and memory", "प्रोफ़ाइल और यादें") : t("Sign in to your profile", "प्रोफ़ाइल में लॉग इन करें")],
      ],
    },
  ];
  return (
    <footer className="lp-foot">
      <div className="lp-foot-inner">
        <div className="lp-foot-intro">
          <a href="#content" className="lp-foot-brand display" aria-label={t("Svaad.ai home", "स्वाद का होम पेज")}>
            <BrandMark /><span>Svaad<i>.ai</i></span>
          </a>
          <p>{t("Family recipes, in the cook’s own words.", "घर की रेसिपी, बनाने वाले के अपने शब्दों में।")}</p>
          <Link className="lp-tour" href="/tour" prefetch={false}>
            <Headphones size={18} aria-hidden />{t("Take the voice tour", "आवाज़ में सैर करें")}<ArrowUpRight size={16} aria-hidden />
          </Link>
        </div>
        {groups.map(({ title, links }) => (
          <nav key={title} aria-label={title}>
            <h2>{title}</h2>
            {links.map(([href, label]) => <Link key={href} href={href} prefetch={false}>{label}</Link>)}
          </nav>
        ))}
        <div className="lp-foot-base">
          <p>{t("Built for WeMakeDevs × AWS WinterHacks", "WeMakeDevs × AWS WinterHacks के लिए बनाया गया")}</p>
          <details>
            <summary>{t("About this demo", "इस डेमो के बारे में")}</summary>
            <p>{t("The illustrations were made for Svaad. Sample cooks, stories and recipes are fictional. Demo purchases use no real money. Nutrition values are estimates.", "चित्र स्वाद के लिए बनाए गए हैं। नमूना रसोइये, कहानियाँ और रेसिपी काल्पनिक हैं। डेमो में असली पैसे नहीं लगते। पोषण के आँकड़े अनुमान हैं।")}</p>
          </details>
          <a href="#content">{t("Back to top", "ऊपर जाएँ")}<ArrowUp size={16} aria-hidden /></a>
        </div>
      </div>
    </footer>
  );
}
