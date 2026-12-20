# Svaad.ai API

The typed source of truth is [`packages/contracts`](../packages/contracts/src)
(TypeScript types and zod schemas). This page explains it. If the two ever
disagree, the code wins and this page has a bug.

- Contract version: **1** (`PROTOCOL_VERSION`). Changes after 17 Dec are additive only.
- Base URL (local): `http://localhost:8787`. Deployed: see `docs/ARCHITECTURE.md`.
- Using it from the web app: add `"@svaad/contracts": "file:../../packages/contracts"`
  to `apps/web/package.json` and list it in `transpilePackages` in `next.config`.
  It ships TypeScript source; it depends only on `zod` (v4).

## Auth

The web app signs users in with Amazon Cognito (user pool + app client; IDs are
in the deployed stack outputs). Every authenticated request sends the Cognito
**ID token**:

- REST: `Authorization: Bearer <idToken>`
- WebSocket: `wss://<host>/v1/realtime?token=<idToken>` (browsers cannot set
  headers on WebSocket upgrades)

Local dev without Cognito: the token `dev:<anyUserId>` is accepted when the
server runs with `AUTH_MODE=dev` (the default locally). Example:
`Authorization: Bearer dev:dadi1`.

### Choosing the sign-in method

`GET /v1/auth/config` (no auth) tells the web app which method the server uses:

```json
{ "mode": "cognito", "cognito": { "region": "us-east-1", "userPoolId": "...", "clientId": "..." } }
{ "mode": "local", "cognito": null }
{ "mode": "dev", "cognito": null }
```

- `cognito`: sign in with Amplify Auth and send the ID token.
- `local`: built-in accounts, for deployments without Cognito.
- `dev`: send `dev:<anyUserId>`.

`cognito` is `null` unless a user pool is configured.

### Built-in accounts (`mode: "local"`)

- `POST /v1/auth/signup` with `{ "email", "password", "displayName", "language"? }`.
  Password is at least 8 characters. Returns `201` with
  `{ "idToken", "expiresAt", "user": UserProfile }`. An email that already exists
  returns `409`.
- `POST /v1/auth/login` with `{ "email", "password" }`. Returns `200` with the same
  shape, or `401` for a wrong email or password.

`idToken` is a signed HS256 JWT valid for 30 days. Send it exactly like a Cognito ID
token (Bearer header for REST, `?token=` for the WebSocket). In `dev` mode the server
also accepts these tokens.

## Recipe ledger

`RecipeLedger` (in `ledger.ts`) is the structured recipe the agent builds while
she talks. Review, book, marketplace and cook-along all read it.

| Field | Notes |
|---|---|
| `id`, `version` | `version` increments on every change. Replace your copy when a higher one arrives. |
| `status` | `draft` or `complete` |
| `dish` | `name {hi,en}`, `region`, `category` (`snack`, `curry`, `dal`, `sweet`...), `diet`, `description` |
| `servings` | `count`, `text` (her words), `provenance` |
| `cook` | `mode` = `unknown` / `named` / `anonymous`, `name`, `addressAs` ("Sharda ji", "aap") |
| `language` | `hi` / `en` / `hinglish`: what she mostly speaks |
| `ingredients[]` | `id`, `name {hi,en}`, `quantity`, `prep`, `optional` |
| `ingredients[].quantity` | `amount`, `unit`, `text` (her words), `provenance`, `note` |
| `utensils[]` | `id`, `name` |
| `steps[]` | `id`, `order` (1-based), `action {hi,en}`, `ingredientIds`, `utensilIds`, `durationSec`, `durationText`, `durationProvenance`, `heat`, `sensoryCues[]`, `photos[]`, `tips[]` |
| `openQuestions[]` | what is still missing; `status` = `open` / `asked` / `answered` / `dismissed`, `askedCount`. A kitchen-sense doubt (something that does not make kitchen sense, such as 3 kg of salt for 4) also carries `check {severity: "ask" \| "note", why, source: "rules" \| "model"}` and an id starting `ks_`. `ask` doubts may be asked during the call at a quiet moment; `note` doubts only show on the review page. Settling one never changes an amount. |
| `tips[]`, `story` | her tips and the family story, bilingual |

**Provenance** is on every quantity, servings and step duration:
`said` (she said it), `seen` (read from the camera), `estimated` ("andaaz se",
"thoda sa", or derived from what she said; `text` keeps her words), `missing`.
A quantity is never invented. Show provenance in the UI (for example a small
badge), and show `text` next to the normalised amount.

Bilingual fields may have one side empty during a live session; the server fills
the other language after each turn and again when the session ends.

## Realtime session (WebSocket)

Endpoint: `GET /v1/realtime?token=...` upgraded to a WebSocket. One socket = one
session.

**Frames**

- Client text frames: JSON `ClientMessage`.
- Client binary frames: microphone audio, raw PCM `pcm_s16le`, mono, **16 kHz**,
  20-100 ms per frame. Stream continuously after `session.ready`; the server does
  voice activity detection and endpointing. (Base64 alternative: `audio.chunk`.)
- Server text frames: JSON `ServerMessage`. The server never sends binary frames.

**Typical capture flow**

```
client                                   server
session.start {mode:"capture"}  ─────▶
                                ◀─────   session.ready {sessionId, recipeId, ledger}
                                ◀─────   agent.say {intent:"greet"} + tts.audio... + tts.end
<binary PCM frames> ...         ─────▶
                                ◀─────   agent.state {listening}
                                ◀─────   stt.partial {text} ... stt.final {text}
                                ◀─────   agent.state {thinking}
                                ◀─────   ledger.update {ledger, changes}
                                ◀─────   agent.say {text, lang} ; agent.state {speaking}
                                ◀─────   tts.audio {seq, data} ... tts.end
                                ◀─────   turn.metrics {totalMs, ...}
                                ◀─────   agent.request_camera {requestId, prompt}
camera.frame {requestId, jpeg}  ─────▶
                                ◀─────   ledger.update (e.g. quantity provenance "seen")
                                ◀─────   agent.capture_photo {requestId, stepId}
camera.frame {reason:"photo"}   ─────▶
                                ◀─────   photo.saved {photo}
session.end                     ─────▶
                                ◀─────   session.ended {recipeId, ledger}
```

### Client → server

| type | fields | notes |
|---|---|---|
| `session.start` | `lang` (`hi`/`en`/`hinglish`/`auto`), `mode` (`capture`/`guide`), `recipeId?`, `audio?`, `tts?` | First message. `recipeId` continues a draft (capture) or picks the recipe to cook (guide, required). `tts:false` gives text only. |
| binary frame | PCM 16 kHz s16le mono | Microphone. |
| `audio.chunk` | `data` (base64 PCM) | Same as a binary frame. |
| `text.input` | `text` | Typed turn, handled like a final transcript. For tests, the walkthrough and accessibility. |
| `camera.frame` | `jpeg` (base64, no `data:` prefix), `requestId?`, `reason` (`requested`/`photo`/`cook`), `stepId?` | Reply to `agent.request_camera` or `agent.capture_photo`, or the cook tapped capture. Keep it ≤ ~400 KB (1024 px long edge). |
| `camera.unavailable` | `requestId?` | Camera off or declined; the agent moves on without it. |
| `client.interrupt` | | Barge-in by tap. Server stops TTS and listens. |
| `client.activity` | | The cook is typing or using the browser's speech engine. Send at most every 1.5 s while the answer is being written, so Svaad keeps waiting for it. |
| `client.playback` | `utteranceId`, `state` (`started`/`ended`/`stopped`) | Report playback so the server can ignore its own voice (echo) and time turn-taking. |
| `timer.done` | `timerId`, `cancelled?` | Report expiry once, or send `cancelled: true` on removal to allow a restart. |
| `guide.control` | `action` (`next`/`previous`/`repeat`/`goto`), `stepIndex?` | Cook-along buttons; voice does the same. |
| `session.end` | `clarify?` | In capture mode, `clarify: true` gives Svaad time to ask essential recipe questions by voice before saving. Keep the mic and audio playback active while it asks. Omit `clarify` or set it to `false` to save immediately. |
| `ping` | `t?` | Keep-alive; answered by `pong`. Send every 20 s. |

### Server → client

| type | fields | notes |
|---|---|---|
| `session.ready` | `sessionId`, `recipeId`, `mode`, `ledger`, `providers {stt,tts,llm}`, `protocol` | |
| `stt.partial` | `utteranceId`, `text` | Live caption, replaced by later partials. |
| `stt.final` | `utteranceId`, `text`, `lang` | Final caption for that utterance. |
| `agent.state` | `state` = `idle`/`listening`/`thinking`/`speaking`/`watching` | Drive the presence animation. |
| `agent.say` | `utteranceId`, `text`, `lang`, `intent` | Caption of what the agent says. Arrives before its audio. `intent`: `greet`, `ask`, `acknowledge`, `confirm`, `camera`, `wrap_up`, `guide`, `answer`. |
| `tts.audio` | `utteranceId`, `seq`, `data` (base64), `encoding` (`pcm_s16le`/`mp3`/`wav`), `sampleRate` | Play in `seq` order. For `pcm_s16le`, use the given `sampleRate`. |
| `tts.end` | `utteranceId` | Last chunk sent. |
| `tts.stop` | `utteranceId` | Barge-in: stop playback now and drop queued chunks. |
| `agent.request_camera` | `requestId`, `reason`, `prompt`, `stepId` | Show the camera prompt; reply with `camera.frame {requestId}` or `camera.unavailable`. |
| `agent.capture_photo` | `requestId`, `stepId`, `caption` | Grab a frame now and send `camera.frame {reason:"photo", requestId}`. |
| `photo.saved` | `photo` | Stored in S3 and attached to the step. |
| `ledger.update` | `ledger` (full), `changes[]` | Full ledger every time; `changes` is a human list for toasts. |
| `timer.set` | `timerId`, `seconds`, `label {hi,en}`, `stepId` | Start a visible countdown; send `timer.done` when it ends. |
| `timer.cancel` | `timerId` | |
| `guide.step` | `stepIndex` (0-based), `totalSteps`, `step` | Cook-along: the current step. |
| `turn.metrics` | `turnId`, `sttFinalMs`, `llmMs`, `ttsFirstAudioMs`, `totalMs`, `model` | Latency per turn (debug overlay). |
| `agent.note` | `id`, `kind`, `text {en,hi}` | A chip for the live "thinking" strip. `kind: "memory"` = Svaad used or saved a fact from cook memory. |
| `session.clarifying` | | The capture session is asking its final voice questions. Offer **Finish now** to save immediately. |
| `session.ended` | `recipeId`, `ledger` | Saved ledger. Background reconciliation may update the draft. |
| `error` | `code`, `message`, `retryable` | Codes: `bad_message`, `unauthorized`, `not_found`, `stt_unavailable`, `tts_unavailable`, `llm_timeout`, `llm_error`, `internal`. |
| `pong` | `t?` | |

**Client audio tips.** Use `getUserMedia({audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true}})`,
an AudioWorklet that downsamples to 16 kHz and converts Float32 → Int16 LE, and send
frames of ~40 ms (1280 bytes). On `tts.stop`, stop the playing node and clear the queue.

### Cook-along (`mode: "guide"`)

Cook Along uses its own Bedrock streaming client and connection pool.
`GUIDE_MODEL`, `GUIDE_VISION_MODEL` and `GUIDE_TIMEOUT_MS` select its dialogue
model, photo model and timeout independently from capture. Both guide models
default to Kimi K2.5. Using the same model and region can still share AWS quotas.
Changing these settings does not modify capture prompts, history or model IDs.

Send `session.start {mode:"guide", recipeId, guideStep?}`. The optional zero-based
step resumes the lesson. Signed-in sample books use `recipeId: "sample:" + ledger.id`
and `sampleLedger` (up to 100,000 serialized characters). Samples are ephemeral.
The service never signs or reads sample media keys. Stored books require recipe access.

The first reply greets the learner and gives one action. Compound instructions
pause for confirmation between actions. The session tracks confirmed actions,
step IDs, unresolved checks and timers separately from the recent transcript.
Interrupt by speaking. The microphone stays live through playback. Cook Along
waits for a final transcript before stopping the guide, filtering noise markers
and verbatim multiword speaker echoes. Speech onset alone does not stop playback.
Ask a question directly or say “check this” to open
the camera. A clarification does not by itself complete a step. Confirm starting
a timed step with “yes” or “हाँ”. The device runs the countdown and reports expiry.
During the first wait of five minutes or longer the guide offers nutrition. A yes
answers that offer only. Estimates use known ingredient quantities and state the
serving basis. The guide asks for confirmation after expiry instead of assuming
the food is done. A spoken “next” allows parallel steps. Keep the tab open for live timers.

Visual checks use `agent.request_camera` after a timed cue or confirmation of an
untimed visual step. The learner may decline with `camera.unavailable`, or send a
manual `camera.frame` with `reason: "cook"` at any step. Send the current `stepId`.
Only a shutter tap sends the learner image. Vision gets the current instruction,
cues, caption and an available stored reference JPEG. A photo never advances
the lesson. Offline mode offers recipe cues without image analysis.

## REST

All paths are under `/v1`. JSON in and out. Errors: `{ "error": { "code", "message", "hi"? } }`
with codes `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `internal`,
`guardrail_blocked`. `hi` is the same message in Hindi, when the server has one.
Lists: `{ "items": [...], "nextCursor": string | null }`.

| Method & path | Auth | Body → Response |
|---|---|---|
| `GET /v1/health` | public | → `Health` |
| `GET /v1/me` | user | → `UserProfile` (created on first call) |
| `PATCH /v1/me` | user | `UpdateProfileRequest` → `UserProfile` |
| `GET /v1/recipes` | user | → `RecipeList` (mine, newest first) |
| `POST /v1/recipes` | user | `CreateRecipeRequest` → `Recipe` (empty draft) |
| `GET /v1/recipes/:id` | owner, buyer, or anyone if public/unlisted and free | → `Recipe` |
| `GET /v1/recipes/:id/nutrition` | same as `GET /v1/recipes/:id` | → `Nutrition` (per serving as low–high ranges; computed once per ledger version) |
| `GET /v1/recipes/:id/understanding` | owner | → `Understanding` (each session in order: the cook's words, Svaad's lines and notes, camera readings, kept pictures, and the after-call review rounds and fixes) |
| `PATCH /v1/recipes/:id` | owner | `UpdateRecipeRequest` (`ledger.version` = current, else 409) → `Recipe` |
| `DELETE /v1/recipes/:id` | owner | → 204 |
| `POST /v1/recipes/:id/photos/upload-url` | owner | `PhotoUploadRequest` → `PhotoUploadResponse` (then `PUT` bytes to `uploadUrl`) |
| `POST /v1/recipes/:id/book` | owner or buyer | `BookRequest` → 202 `BookResponse` |
| `GET /v1/recipes/:id/book` | owner or buyer | → `BookResponse` (poll while `pending`) |
| `POST /v1/recipes/:id/publish` | owner | `PublishRequest` → `Listing`. With Amazon Bedrock Guardrails configured, the public title and description are checked first; a blocked text → 400 `guardrail_blocked` (bilingual message: remove contact details, health claims or anything unkind) and nothing is listed |
| `GET /v1/marketplace/listings` | public | query `ListingQuery` → `ListingList`. `health=high_protein\|light\|low_salt\|high_fibre` keeps only recipes that earned that tag per serving; each `Listing` carries `nutrition` (the card line: kcal and protein ranges, tags) |
| `GET /v1/marketplace/listings/:listingId` | public (token optional, sets `unlocked`) | → `ListingDetail` |
| `POST /v1/marketplace/listings/:listingId/purchase` | user | → `Purchase` (demo, no payment; idempotent) |
| `GET /v1/cooks/:cookId` | public | → `CookPage` |
| `GET /v1/purchases` | user | → `PurchaseList` |
| `GET /v1/me/earnings` | user | → `Earnings` |
| `GET /v1/me/memory` | user | → `CookMemory` `{ items: CookFact[] }`: what Svaad remembers about me, oldest first, with `source.frameUrl` presigned for camera measurements |
| `DELETE /v1/me/memory/:id` | owner of the fact | → 204; 404 when the signed-in cook has no fact with that id |
| `POST /v1/me/measures/calibrate` | user | `CalibrateRequest` `{ unit: "katori"\|"chammach"\|"glass"\|"cup", image }` (JPEG base64, ≤ 2 MB) → `CalibrateResponse`: `{ ok: true, estimate: VesselEstimate, fact: CookFact }` (saved) or `{ ok: false, reason: "no_reference"\|"no_vessel"\|"implausible"\|"failed", message {en,hi} }` (nothing saved) |

Notes:
- Photos: S3 keys are private; the API returns short-lived presigned URLs in
  `Photo.url`, `Listing.coverPhotoUrl` and `BookResponse.url`.
- Publish with `visibility: "private"` to unpublish. `unlisted` = reachable by
  link but not in search.
- Purchase is a demo transaction recorded in DynamoDB; the cook's earnings
  dashboard reads from it.

### Cook memory

`CookFact` (in `rest.ts`) is one durable fact about a cook, kept across sessions:
`id`, `kind` (`measure`, `household`, `habit`, `preference`, `diet`, `other`),
`text {hi,en}`, `value` (for a measure: `unit`, `ml {lo,hi}`, `how` = `camera` or
`said`), `source {sessionId, t, words, frameKey, frameUrl?}` and `at`. Only what she
said or showed is kept: `source.words` quotes her, or `frameKey` names the
picture a camera measurement was read from. Facts are never inferred.

- Facts are extracted once at the end of a capture session (one scribe-model call,
  every quote checked against her transcript), and a measurement is saved as soon as
  it is made. On the same topic the newer fact wins.
- In a capture session the brain is given these facts to avoid re-asking and to
  suggest ("pichli baar 4 logon ke liye?"), never to fill an amount. When a reply uses
  one, the server sends `agent.note` with `kind: "memory"` ("Remembered: her katori
  holds about 150 ml").
- The first time she measures in a katori, chammach or glass Svaad does not know,
  the server asks once with `agent.request_camera` (`reason: "measure katori"`) to see
  it next to a ₹10 coin. `camera.unavailable` drops it for the rest of the session.
- `GET /v1/recipes/:id/nutrition` counts katori, chammach (an unspecified spoon),
  glass and cup with the recipe owner's measured range when she has one, and its
  `why` says so ("her katori ≈ 140–170 ml, measured on camera").
- Demo mode (no service) has no memory: `memory()` returns an empty list and
  measuring explains that it needs the service.

## Cook-along feedback

- Authenticated readers can send `POST /v1/recipes/:id/feedback` with a kind, optional step or ingredient ID, note and reaction tags. New reports return 201. A repeated report within an hour returns 200. Each account can submit 20 distinct reports per recipe per hour.
- Owners can read `GET /v1/recipes/:id/feedback/digest` for grouped questions, example excerpts and reaction counts. Buyer IDs and session IDs are excluded.
- Owners can send `POST /v1/recipes/:id/feedback/themes/:themeId` with status `answered` and an answer, or `dismissed`. Set `quantity` only when giving an ingredient amount. The response is the updated digest.

## Fridge discovery

See [Fridge discovery](FRIDGE.md) for the authenticated JPEG scan endpoint, ingredient confirmation and recipe matching requests.

## Instamart

See [Missing ingredients from Swiggy Instamart](INSTAMART.md) for `/v1/instamart/*`: linking Swiggy (OAuth callback), pack suggestions, adding to the Instamart cart, checkout and UPI payment state. Shapes are in `packages/contracts/src/instamart.ts`.
