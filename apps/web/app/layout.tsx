import type { Metadata, Viewport } from "next";
import { Outfit, Mukta, Tiro_Devanagari_Hindi } from "next/font/google";
import { AppProvider } from "@/lib/app";
import "./globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
});
const mukta = Mukta({
  subsets: ["latin", "devanagari"],
  weight: ["400", "500", "600"],
  variable: "--font-mukta",
  display: "swap",
});
const tiro = Tiro_Devanagari_Hindi({
  subsets: ["devanagari", "latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-tiro",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Svaad.ai · Family recipes, in the cook's own voice", template: "%s · Svaad.ai" },
  description:
    "Cook and talk. Svaad listens, asks only what is missing, and turns a family recipe into a bilingual book the cook can keep, share or sell.",
};

export const viewport: Viewport = {
  themeColor: "#fafafa",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const restoreTheme = `
try {
  const theme = localStorage.getItem("svaad2.theme") ?? localStorage.getItem("svaad2.landing-theme");
  if (theme === '"dark"') document.documentElement.dataset.theme = "dark";
} catch {}
`;

const restoreIntro = `
try {
  if (sessionStorage.getItem("svaad.chiliIntroSeen.v1") && new URLSearchParams(location.search).get("intro") !== "1") document.documentElement.dataset.chiliIntroSeen = "true";
} catch {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${outfit.variable} ${mukta.variable} ${tiro.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: restoreTheme }} />
        <script dangerouslySetInnerHTML={{ __html: restoreIntro }} />
      </head>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
