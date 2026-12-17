/**
 * CloudWatch metrics.
 * - METRICS_MODE=emf (ECS): one Embedded Metric Format JSON log line per event;
 *   the awslogs driver ships stdout to CloudWatch Logs, which extracts metrics.
 * - METRICS_MODE=api (hosts without a log agent): values are buffered and sent
 *   with PutMetricData every 60 s (raw values, so p50/p95 work).
 * - otherwise: off (LOG_METRICS=true prints them).
 */
import { CloudWatchClient, PutMetricDataCommand, type MetricDatum } from "@aws-sdk/client-cloudwatch";
import { config } from "./config";

const mode = process.env.METRICS_MODE ?? (config.emitMetrics ? "emf" : "off");
const buffer = new Map<string, { name: string; dims: Record<string, string>; values: number[] }>();
let cw: CloudWatchClient | null = null;

async function flush() {
  if (!buffer.size) return;
  const data: MetricDatum[] = [];
  for (const b of buffer.values()) {
    data.push({
      MetricName: b.name,
      Dimensions: Object.entries(b.dims).map(([Name, Value]) => ({ Name, Value })),
      Values: b.values.slice(0, 150),
      Unit: b.name.endsWith("Ms") ? "Milliseconds" : "Count",
    });
  }
  buffer.clear();
  cw ??= new CloudWatchClient({ region: config.awsRegion });
  for (let i = 0; i < data.length; i += 20) {
    await cw.send(new PutMetricDataCommand({ Namespace: config.metricsNamespace, MetricData: data.slice(i, i + 20) })).catch((e) => console.warn(JSON.stringify({ event: "metrics_flush_failed", error: String(e).slice(0, 200) })));
  }
}
if (mode === "api") setInterval(() => void flush(), 60_000).unref?.();

export function metric(name: string, values: Record<string, number | null | undefined>, dims: Record<string, string> = {}) {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number>;
  if (!Object.keys(clean).length) return;
  const d = { Stage: config.stage, ...dims };
  if (mode === "api") {
    for (const [k, v] of Object.entries(clean)) {
      const key = `${k}|${JSON.stringify(d)}`;
      const b = buffer.get(key) ?? { name: k, dims: d, values: [] as number[] };
      b.values.push(v);
      buffer.set(key, b);
    }
    return;
  }
  if (mode !== "emf") {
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
