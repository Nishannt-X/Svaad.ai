/**
 * Renders a recipe book to PDF with headless Chromium (puppeteer-core).
 * In AWS Lambda it uses @sparticuz/chromium; locally it uses an installed
 * Chrome (CHROME_PATH or the default macOS/Linux locations).
 */
import type { RecipeLedger } from "@svaad/contracts";
import { existsSync } from "node:fs";
import type { MediaStore } from "../store/media";
import { nutritionFor } from "../health/service";
import { renderBookHtml, type BookLanguage } from "./template";

const LOCAL_CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean) as string[];

async function launch() {
  const puppeteer = (await import("puppeteer-core")).default;
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const chromium = (await import("@sparticuz/chromium")).default;
    return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  }
  const exe = LOCAL_CHROME.find((p) => existsSync(p));
  if (!exe) throw new Error("no Chrome found for PDF rendering; set CHROME_PATH");
  return puppeteer.launch({ executablePath: exe, headless: true, args: ["--no-sandbox", "--font-render-hinting=none"] });
}

/** Loads step photos as data URLs so the PDF renders offline. */
export async function photoDataUrls(media: MediaStore, l: RecipeLedger): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    l.steps.flatMap((s) =>
      s.photos.map(async (p) => {
        const bytes = await media.get(p.key);
        if (bytes) out[p.id] = `data:${p.key.endsWith(".png") ? "image/png" : p.key.endsWith(".webp") ? "image/webp" : "image/jpeg"};base64,${Buffer.from(bytes).toString("base64")}`;
      }),
    ),
  );
  return out;
}

export async function renderBookPdf(html: string): Promise<Uint8Array> {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(async () => {
      await (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready;
    });
    const pdf = await page.pdf({ format: "A5", printBackground: true, preferCSSPageSize: true });
    return new Uint8Array(pdf);
  } finally {
    await browser.close();
  }
}

export async function buildBook(media: MediaStore, l: RecipeLedger, language: BookLanguage) {
  // Nutrition is a bonus page: if it cannot be worked out, the book is made without it.
  const nutrition = await nutritionFor(media, l.id, l).catch(() => null);
  const html = renderBookHtml(l, { language, photos: await photoDataUrls(media, l), nutrition });
  const pdf = await renderBookPdf(html);
  return { html, pdf };
}
