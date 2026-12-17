/**
 * CloudWatch metrics via Embedded Metric Format: one JSON log line per event.
 * On ECS the awslogs driver ships stdout to CloudWatch Logs, which extracts
 * the metrics automatically (no API calls on the hot path).
 */
import { config } from "./config";

export function metric(name: string, values: Record<string, number | null | undefined>, dims: Record<string, string> = {}) {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number>;
  if (!Object.keys(clean).length) return;
  const d = { Stage: config.stage, ...dims };
  if (!config.emitMetrics) {
    if (process.env.LOG_METRICS === "true") console.log(`[metric] ${name}`, clean, d);
    return;
  }
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: config.metricsNamespace,
            Dimensions: [Object.keys(d)],
            Metrics: Object.keys(clean).map((k) => ({ Name: k, Unit: k.endsWith("Ms") ? "Milliseconds" : "Count" })),
          },
        ],
      },
      event: name,
      ...d,
      ...clean,
    }),
  );
}

export function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
}
