/** Runtime configuration from environment variables (see .env.example). */
const env = (k: string, d?: string) => process.env[k] ?? d;

export const config = {
  port: Number(env("PORT", "8787")),
  /** Interface to listen on. Loopback by default: dev tokens must not be reachable from the LAN. */
  host: env("HOST", "127.0.0.1")!,
  stage: env("STAGE", "local")!,
  awsRegion: env("AWS_REGION", "ap-southeast-2")!,
  bedrockRegion: env("BEDROCK_REGION", env("AWS_REGION", "ap-southeast-2"))!,
  /** Fast model that talks to the cook on every turn. */
  turnModel: env("TURN_MODEL", "moonshotai.kimi-k2.5")!,
  /** Careful model for the background scribe (reconcile, translations, book text). */
  scribeModel: env("SCRIBE_MODEL", "moonshotai.kimi-k2.5")!,
  /** Vision model for camera frames (must accept images). */
  visionModel: env("VISION_MODEL", "moonshotai.kimi-k2.5")!,
  // Guide overrides never change capture, scribe or recording vision.
  guideModel: env("GUIDE_MODEL", "moonshotai.kimi-k2.5")!,
  guideVisionModel: env("GUIDE_VISION_MODEL", "moonshotai.kimi-k2.5")!,
  guideTimeoutMs: Number(env("GUIDE_TIMEOUT_MS", "12000")),
  turnTimeoutMs: Number(env("TURN_TIMEOUT_MS", "9000")),
  /**
   * Amazon Bedrock Guardrails for what the cook or learner says, Svaad's
   * replies and public marketplace text. Empty = off (local dev and tests).
   */
  guardrailId: env("GUARDRAIL_ID", "")!,
  guardrailVersion: env("GUARDRAIL_VERSION", "")!,

  authMode: env("AUTH_MODE", "dev") as "dev" | "cognito" | "local",
  /** HMAC secret for built-in (local) auth tokens. */
  authSecret: env("AUTH_SECRET", "") || (env("AUTH_MODE", "dev") === "dev" ? "dev-only-insecure-secret" : ""),
  cognitoUserPoolId: env("COGNITO_USER_POOL_ID", ""),
  cognitoClientId: env("COGNITO_CLIENT_ID", ""),

  /** "memory" for local dev without AWS tables, "dynamo" for real tables. */
  store: env("STORE", "memory") as "memory" | "dynamo" | "s3",
  dataBucket: env("DATA_BUCKET", env("MEDIA_BUCKET", "")),
  tablePrefix: env("TABLE_PREFIX", "svaad-dev"),
  mediaBucket: env("MEDIA_BUCKET", ""),
  bookQueueUrl: env("BOOK_QUEUE_URL", ""),

  sttProvider: env("STT_PROVIDER", "auto") as "auto" | "gnani" | "sarvam" | "none",
  ttsProvider: env("TTS_PROVIDER", "auto") as "auto" | "gnani" | "sarvam" | "none",
  gnaniApiKey: env("GNANI_API_KEY", ""),
  /** "ws" keeps one warm TTS socket per session (SSE stays as the fallback); "sse" uses SSE only. */
  gnaniTtsTransport: env("GNANI_TTS_TRANSPORT", "ws") as "ws" | "sse",
  /** Silence that ends an utterance in the STT VAD. Lower = faster replies, more split sentences (merged by the session). */
  sttMinSilenceMs: Number(env("STT_MIN_SILENCE_MS", "350")),
  /** After she pauses, hold a ready reply this long if she starts talking again before it plays. */
  speechHoldMs: Number(env("SPEECH_HOLD_MS", "1800")),
  /** Silence after which Svaad uses the pause to ask an open doubt. */
  quietAskMs: Number(env("QUIET_ASK_MS", "20000")),
  /** Shorter silence after which Svaad asks about an amount it did not get or did not understand. */
  clarifyAskMs: Number(env("CLARIFY_ASK_MS", "8000")),
  sarvamApiKey: env("SARVAM_API_KEY", ""),

  /**
   * The after-session review (investigator ⇄ auditor). "inline" runs it in this
   * process (local dev); with REVIEW_STATE_MACHINE_ARN set it runs on AWS Step
   * Functions instead; "off" disables it.
   */
  reviewMode: env("REVIEW_MODE", "inline") as "inline" | "off",
  reviewStateMachineArn: env("REVIEW_STATE_MACHINE_ARN", ""),
  /** Sessions shorter than this have too little to review. */
  reviewMinSec: Number(env("REVIEW_MIN_SEC", "120")),
  reviewMaxRounds: Number(env("REVIEW_MAX_ROUNDS", "3")),

  metricsNamespace: env("METRICS_NAMESPACE", "Svaad"),
  emitMetrics: env("EMIT_METRICS", "false") === "true",

  /** Where Svaad's own API is reached from the internet (OAuth callbacks, local media links). */
  publicBaseUrl: env("PUBLIC_BASE_URL", `http://localhost:${env("PORT", "8787")}`)!,

  // Swiggy Instamart: order missing fridge ingredients (docs/INSTAMART.md).
  /**
   * "demo" runs a pretend store (no Swiggy account, nothing is ordered),
   * "staging" and "live" use Swiggy's Instamart MCP server once Swiggy has
   * allowlisted PUBLIC_BASE_URL/v1/instamart/callback, "off" hides it.
   */
  instamartMode: env("INSTAMART_MODE", "demo") as "live" | "staging" | "demo" | "off",
  instamartMcpUrl: env("INSTAMART_MCP_URL", "") ||
    (env("INSTAMART_MODE", "demo") === "staging" ? "https://mcp-staging.swiggy.com/im" : "https://mcp.swiggy.com/im"),
  /** Browser origins of the Svaad web app (the Swiggy callback page hands the sign-in code only to these). */
  webOrigins: env("WEB_ORIGINS", "http://localhost:3000")!.split(",").map(s => s.trim()).filter(Boolean),
  /** OAuth client id from Swiggy. Empty = register once at start-up of linking (Dynamic Client Registration). */
  instamartClientId: env("INSTAMART_CLIENT_ID", "")!,
  /** Secret that seals Swiggy tokens at rest. Falls back to AUTH_SECRET. */
  instamartTokenKey: env("INSTAMART_TOKEN_KEY", "") || env("AUTH_SECRET", "") || (env("AUTH_MODE", "dev") === "dev" ? "dev-only-insecure-secret" : ""),

  // Cook memory (facts about a cook kept across sessions).
  /** Amazon Bedrock AgentCore Memory id. Empty = keep cook facts in the app store instead. */
  memoryId: env("MEMORY_ID", ""),
  /** Region of the AgentCore Memory resource. */
  memoryRegion: env("MEMORY_REGION", env("AWS_REGION", "ap-southeast-2"))!,
};
