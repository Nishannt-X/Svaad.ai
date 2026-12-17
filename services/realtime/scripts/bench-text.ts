// Latency probe, plain text streaming with a JSON reply (no tools). Measures time until "say" is complete.
import { BedrockRuntimeClient, ConverseStreamCommand } from "@aws-sdk/client-bedrock-runtime";
const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "ap-southeast-2" });
const models = process.argv[2]!.split(",");
const runs = Number(process.argv[3] ?? 2);
for (const modelId of models) {
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    let first = 0, sayDone = 0, out = "";
    try {
      const res = await client.send(new ConverseStreamCommand({
        modelId,
        system: [{ text: "You are a warm Hindi-speaking cooking assistant interviewing a home cook. You just asked her name. Reply ONLY with one JSON object, keys in this order: {\"heard\": short English gist, \"say\": your short spoken reply in her language, \"dish_en\": string|null, \"cook_declined_name\": boolean}. No markdown." }],
        messages: [{ role: "user", content: [{ text: "Cook said: \"नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।\"" }] }],
        inferenceConfig: { maxTokens: 400, temperature: 0.2 },
      }));
      for await (const ev of res.stream!) {
        const piece = ev.contentBlockDelta?.delta?.text ?? "";
        if (piece && !first) first = performance.now() - t0;
        out += piece;
        if (!sayDone && /"say"\s*:\s*"(?:[^"\\]|\\.)*"/.test(out)) sayDone = performance.now() - t0;
      }
      console.log(modelId, `first=${first.toFixed(0)} say=${sayDone.toFixed(0)} total=${(performance.now() - t0).toFixed(0)}`, i === 0 ? out.replace(/\s+/g, " ").slice(0, 260) : "");
    } catch (e: any) { console.log(modelId, "ERR", e.name, e.message?.slice(0, 140)); break; }
  }
}
