// Quick latency/availability probe for candidate Bedrock models (forced tool call, streaming).
import { BedrockRuntimeClient, ConverseStreamCommand } from "@aws-sdk/client-bedrock-runtime";

const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "ap-southeast-2" });
const models = (process.argv[2] ?? "us.amazon.nova-2-lite-v1:0,us.anthropic.claude-haiku-5-5,us.anthropic.claude-sonnet-5-5").split(",");

const tool = {
  toolSpec: {
    name: "decide",
    description: "Decide the reply",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          heard: { type: "string" },
          say: { type: "string" },
          dish_en: { type: "string" },
          cook_declined_name: { type: "boolean" },
        },
        required: ["heard", "say", "dish_en", "cook_declined_name"],
      },
    },
  },
};

for (const modelId of models) {
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    let first = 0, sayDone = 0, out = "";
    try {
      const res = await client.send(new ConverseStreamCommand({
        modelId,
        system: [{ text: "You are a warm Hindi-speaking cooking assistant interviewing a home cook. You just asked her name." }],
        messages: [{ role: "user", content: [{ text: "Cook said: \"नाम की जरूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।\"" }] }],
        toolConfig: { tools: [tool], toolChoice: { tool: { name: "decide" } } },
        inferenceConfig: { maxTokens: 300, temperature: 0.2 },
      }));
      for await (const ev of res.stream!) {
        const d = ev.contentBlockDelta?.delta;
        const piece = d?.toolUse?.input ?? d?.text ?? "";
        if (piece && !first) first = performance.now() - t0;
        out += piece;
        if (!sayDone && /"say"\s*:\s*"(?:[^"\\]|\\.)*"/.test(out)) sayDone = performance.now() - t0;
      }
      console.log(modelId, `first=${first.toFixed(0)} say=${sayDone.toFixed(0)} total=${(performance.now() - t0).toFixed(0)}`, i === 0 ? out.slice(0, 300) : "");
    } catch (e: any) {
      console.log(modelId, "ERR", e.name, e.message?.slice(0, 200));
      break;
    }
  }
}
