/** Runtime configuration from environment variables (see .env.example). */
const env = (k: string, d?: string) => process.env[k] ?? d;

export const config = {
  port: Number(env("PORT", "8787")),
  stage: env("STAGE", "local")!,
  awsRegion: env("AWS_REGION", "us-east-1")!,
  bedrockRegion: env("BEDROCK_REGION", env("AWS_REGION", "us-east-1"))!,
  /** Fast model that talks to the cook on every turn. */
  turnModel: env("TURN_MODEL", "us.amazon.nova-2-lite-v1:0")!,
  /** Careful model for the background scribe (reconcile, translations, book text). */
  scribeModel: env("SCRIBE_MODEL", "amazon.nova-pro-v1:0")!,
  /** Vision model for camera frames (must accept images). */
  visionModel: env("VISION_MODEL", "us.amazon.nova-2-lite-v1:0")!,
  turnTimeoutMs: Number(env("TURN_TIMEOUT_MS", "9000")),

  authMode: env("AUTH_MODE", "dev") as "dev" | "cognito",
  cognitoUserPoolId: env("COGNITO_USER_POOL_ID", ""),
  cognitoClientId: env("COGNITO_CLIENT_ID", ""),

  /** "memory" for local dev without AWS tables, "dynamo" for real tables. */
  store: env("STORE", "memory") as "memory" | "dynamo",
  tablePrefix: env("TABLE_PREFIX", "svaad-dev"),
  mediaBucket: env("MEDIA_BUCKET", ""),
  bookQueueUrl: env("BOOK_QUEUE_URL", ""),

  sttProvider: env("STT_PROVIDER", "auto") as "auto" | "gnani" | "sarvam" | "none",
  ttsProvider: env("TTS_PROVIDER", "auto") as "auto" | "gnani" | "sarvam" | "none",
  gnaniApiKey: env("GNANI_API_KEY", ""),
  sarvamApiKey: env("SARVAM_API_KEY", ""),

  metricsNamespace: env("METRICS_NAMESPACE", "Svaad"),
  emitMetrics: env("EMIT_METRICS", "false") === "true",
};
