/**
 * Makes the recipe book from a workflow run (scripts/analyze-video.ts): the
 * investigator's report becomes a ledger, each step gets a real frame from the
 * video at the moment the investigator chose, and the book is rendered to HTML
 * and PDF with the same template the app uses.
 *
 *   bun scripts/book-from-video.ts <video> <outDir>
 */
import { join } from "node:path";
import { renderBookHtml } from "../src/book/template";
import { renderBookPdf } from "../src/book/render";
import { frameAt } from "../src/perception/media";
import { reportToLedger } from "../src/perception/to-ledger";

const [video, outDir] = process.argv.slice(2);
if (!video || !outDir) throw new Error("usage: bun scripts/book-from-video.ts <video> <outDir>");
const run = await Bun.file(join(outDir, "workflow.json")).json();
if (!run.report) throw new Error("the workflow produced no report");

const shots = new Map<string, number>();
const ledger = reportToLedger(run.report, {
  id: "rec_video",
  photoKeyAt: (t) => {
    const key = `book_${t.toFixed(1)}s.jpg`;
    shots.set(key, t);
    return key;
  },
});
const photos: Record<string, string> = {};
for (const s of ledger.steps)
  for (const p of s.photos) {
    const file = await frameAt(video, shots.get(p.key)!, join(outDir, "frames", p.key), 960);
    photos[p.id] = `data:image/jpeg;base64,${Buffer.from(await Bun.file(file).arrayBuffer()).toString("base64")}`;
  }
const html = renderBookHtml(ledger, { language: "bilingual", photos });
await Bun.write(join(outDir, "book.html"), html);
await Bun.write(join(outDir, "book.pdf"), await renderBookPdf(html));
console.log(`book: ${join(outDir, "book.pdf")} (${ledger.steps.length} steps, ${Object.keys(photos).length} photos, ${ledger.openQuestions.length} open questions)`);
