/**
 * Book generation jobs. Deployed: the API puts a message on SQS and the book
 * Lambda (src/book/lambda.ts) renders the PDF. Locally (no BOOK_QUEUE_URL):
 * renders in-process in the background.
 */
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getApp } from "../app/context";
import { config } from "../config";
import { log } from "../metrics";
import { buildBook } from "./render";
import type { BookLanguage } from "./template";

let sqs: SQSClient | null = null;

export async function requestBook(recipeId: string, language: BookLanguage) {
  if (config.bookQueueUrl) {
    sqs ??= new SQSClient({ region: config.awsRegion });
    await sqs.send(new SendMessageCommand({ QueueUrl: config.bookQueueUrl, MessageBody: JSON.stringify({ recipeId, language }) }));
    return;
  }
  void generateBook(recipeId, language);
}

/** Renders and stores the book, updating the recipe's book status. Shared by local mode and the Lambda. */
export async function generateBook(recipeId: string, language: BookLanguage) {
  const { store, media } = getApp();
  const t0 = performance.now();
  const r = await store.getRecipe(recipeId);
  if (!r) return;
  try {
    const { html, pdf } = await buildBook(media, r.ledger, language);
    const base = `recipes/${recipeId}/book/${r.ledger.version}-${language}`;
    await media.put(`${base}.html`, new TextEncoder().encode(html), "text/html; charset=utf-8");
    await media.put(`${base}.pdf`, pdf, "application/pdf");
    const fresh = (await store.getRecipe(recipeId)) ?? r;
    await store.putRecipe({ ...fresh, bookStatus: "ready", bookKey: `${base}.pdf`, bookError: null, bookGeneratedAt: new Date().toISOString() });
    log("book_ready", { recipeId, ms: Math.round(performance.now() - t0), bytes: pdf.length });
  } catch (e) {
    log("book_failed", { recipeId, error: String(e) });
    const fresh = (await store.getRecipe(recipeId)) ?? r;
    await store.putRecipe({ ...fresh, bookStatus: "failed", bookError: e instanceof Error ? e.message : String(e) });
  }
}
