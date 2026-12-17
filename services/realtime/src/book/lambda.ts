/** AWS Lambda handler: SQS messages {recipeId, language} → PDF recipe book in S3. */
import { generateBook } from "./jobs";
import type { BookLanguage } from "./template";

interface SqsEvent {
  Records: { body: string; messageId: string }[];
}

export async function handler(event: SqsEvent) {
  const failures: { itemIdentifier: string }[] = [];
  for (const rec of event.Records) {
    try {
      const { recipeId, language } = JSON.parse(rec.body) as { recipeId: string; language?: BookLanguage };
      await generateBook(recipeId, language ?? "bilingual");
    } catch (e) {
      console.error("book job failed", rec.messageId, e);
      failures.push({ itemIdentifier: rec.messageId });
    }
  }
  return { batchItemFailures: failures };
}
