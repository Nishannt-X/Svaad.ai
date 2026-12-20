# Missing ingredients from Swiggy Instamart

On **What can I make?** ([FRIDGE.md](FRIDGE.md)), any match that is missing ingredients shows **Get N missing on Instamart**. The cook links her Swiggy account once, checks the packs Svaad suggests, and adds them to her Instamart cart in one tap. Then she either pays in Svaad (UPI opens her UPI app on a phone) or taps **Finish in Instamart app**: the link opens Instamart. Verify the same account, address and items there. Orders are simulated in demo mode.

Decided 20 Dec 2026: this mix (Svaad does the ingredient-to-pack work and the cart; payment and tracking can happen in the Instamart app). Swiggy's docs say the MCP cart is her Swiggy cart ("the user may have edited in the Swiggy app between turns"). The link that opens the app (`https://www.swiggy.com/instamart`, handed to the app by Android and iOS) is not yet tested on a phone.

## Why the MCP server, not the developer portal

`developers.swiggy.com` documents partner APIs for restaurants, POS systems and Instamart suppliers (menu sync, order relay, purchase orders). It has no consumer cart or checkout. Swiggy offers consumer ordering to third parties through its **Builders Club MCP servers**: Instamart is `https://mcp.swiggy.com/im` (16 tools), with OAuth 2.1 + PKCE and Streamable HTTP. Svaad's service calls those tools directly as a deterministic sequence. It does not run them through an LLM agent loop, because a checkout must happen only on an explicit tap.

Reference: <https://mcp.swiggy.com/builders/docs/> (the `.md` twins of each page are readable without JavaScript).

## Flow

| Step | Svaad route | Swiggy tools |
| --- | --- | --- |
| Link Swiggy | `POST /v1/instamart/connect` → Swiggy sign-in page → `GET /v1/instamart/callback` → `POST /v1/instamart/link {state, code}` | `/auth/register` (once), `/auth/authorize`, `/auth/token` |
| Suggest packs | `POST /v1/instamart/quote {missing}` | `get_addresses`, then `search_products` per ingredient (three at a time) |
| Add to cart | `POST /v1/instamart/cart {addressId, items}` | `get_cart`, `update_cart`, `get_cart`, `get_payment_options` |
| Pay | `POST /v1/instamart/checkout {addressId, payment, reviewedToPay, reviewedItems}` | `get_cart`, `checkout` |
| UPI result | `GET /v1/instamart/payment?paasId&orderId` | `check_payment_status`, read only, returns `needs_confirmation` for an unconfirmed successful payment |
| UPI needs confirmation or window ended | `POST /v1/instamart/payment/finalize {paasId, orderId}` (once per payment) | Check status again. Only call `confirm_order` on successful payment without auto-confirmation. Ambiguous responses direct the cook to Swiggy. |

Also `GET /v1/instamart/status`, `GET /v1/instamart/cart` and `DELETE /v1/instamart/connection` (revokes the Swiggy session). Shapes live in `packages/contracts/src/instamart.ts`. The same flow functions run in the service against the real MCP server and in the browser against the demo store.

- **Packs.** For each missing ingredient, Svaad searches its English name with notes removed ("Paneer (cubed)" → "Paneer") at her default address. It offers up to three in-stock products in Swiggy's order, with promoted listings last. Each product is shown as its cheapest in-stock pack, which is usually the smallest. She can switch packs, change the quantity (1 to 10, within Swiggy's limit) or skip an ingredient. Up to 12 ingredients per request.
- **Her existing cart is kept.** `update_cart` replaces the whole cart, so Svaad sends back what was already there. A pack in both keeps the larger quantity, never the sum. If her cart holds items for another address, Svaad leaves it untouched and asks her to resolve the address in Instamart. Every list from Swiggy is read item by item, and if any cart item cannot be read, Svaad does not touch the cart (`cart_unreadable`) and points her to the Instamart app.
- **Checkout rules (Swiggy's).** Payment buttons appear only after the items, the "to pay" total and the delivery address are on screen. Tapping a method is the confirmation. If the packs, total or address changed since she saw them, nothing is ordered and the new bill is shown (`cart_changed`).
- **Never two orders.** `checkout` and `confirm_order` are never sent twice by Svaad: not after a lost MCP session, not after a token refresh, not after a JSON-RPC `-32001` (which can also mean a timeout). Only a clear refusal (minimum order, unserviceable, out of stock, balance) comes back with the payment buttons. Anything else after a checkout call, including Swiggy messages about timeouts, processing or duplicates and any reply Svaad cannot read, is `checkout_unknown`: she checks her orders in the Swiggy app, with no retry. The service runs one checkout per account at a time, plus an 8-second pause after each (`checkout_busy`). Swiggy's success message is shown as is. Cancellation is by Swiggy customer care (080-67466729). Swiggy caps the cart value for MCP checkout and sends larger orders to its app, and Instamart has a ₹99 minimum. Its messages for these are shown verbatim.
- **Payment.** Phones get UPI apps, computers get a scan-QR option, and both also get Cash on delivery and Swiggy Money when Swiggy offers them. UPI opens Swiggy's own payment page (`bridgeUrl`). Svaad never asks for a UPI ID and never handles payment details. The browser polls the payment state at Swiggy's interval, up to Swiggy's time limit.

## Accounts and tokens

- Svaad registers itself as an OAuth client (RFC 7591) with redirect URI `PUBLIC_BASE_URL/v1/instamart/callback`, or uses `INSTAMART_CLIENT_ID`. The registered client id is kept in the store, so restarts reuse it. The cook enters her phone number and OTP on Swiggy's page. Svaad never sees them.
- **Only the account that started linking can finish it.** The callback holds no Svaad token and does not finish the link. It hands `state` and `code` to the Svaad window that opened it, posting only to `WEB_ORIGINS` and the service's own origin. That window, signed in, sends them to `POST /v1/instamart/link`, and the server accepts them only from the account the `state` belongs to. When the sign-in tab has no opener (a blocked popup opened as a plain tab, some phones and in-app browsers), the callback page sends `state` and `code` in the URL fragment to the web app's `/instamart/linked` page instead. That page strips them from the address bar at once, finishes the link the same way, and tells the Svaad tab over a `BroadcastChannel` (with a `localStorage` fallback). A sign-in link sent to someone else cannot attach their Swiggy account to the sender's Svaad account. `state` is one per account, lasts 10 minutes, is single use and lives in a single process. The PKCE verifier never leaves the server. The fridge screen keeps its state because Swiggy opens in a popup.
- Access and refresh tokens are sealed with AES-256-GCM, bound to the account id, with the key from `INSTAMART_TOKEN_KEY` or else `AUTH_SECRET`. Live and staging refuse to start with the development secret. Tokens are kept per account (`swiggy#{userId}` in DynamoDB, `swiggy/{userId}.json` in S3) and refreshed five minutes before expiry. The refresh token rotates, refreshes per account are serialized, and a refresh never writes back a link she has just disconnected. Only a refused grant (`invalid_grant` and similar) removes the link. Outages, 429s and proxy errors keep it. Tokens never reach the browser or the logs.
- A missing Svaad sign-in is HTTP 401 (`signed_out`), so the browser renews it. A lapsed Swiggy link is 409 `reconnect`, never 401.

## Modes

`INSTAMART_MODE` on the service:

| Mode | What happens |
| --- | --- |
| `demo` (default) | A pretend store (`packages/contracts/src/instamart-demo.ts`): made-up products and prices, one saved address, and payments that succeed on the second check. Linking is one tap. Every screen shows **Demo store: simulated, no real order or payment**. The web app without a service uses the same store in the page. |
| `staging` | `https://mcp-staging.swiggy.com/im`, seeded data, no real orders. Needs the redirect URI allowlisted by Swiggy. |
| `live` | `https://mcp.swiggy.com/im`. Real orders and payments. Needs `INSTAMART_TOKEN_KEY` (or a real `AUTH_SECRET`). Until Swiggy allowlists an HTTPS callback, only a service on `http://localhost` can be used (see below). |
| `off` | Routes answer 403 `off`. |

`INSTAMART_MCP_URL` overrides the server URL.

## Live access status

The Sydney ECS task pins `INSTAMART_MODE=demo` pending review. OAuth registration accepted both redirects below on 20 Dec 2026 and redirected to Swiggy sign-in. No real account link, cart or payment was verified.

- Local testing uses `http://localhost:3002` with `NEXT_PUBLIC_SVAAD_API_URL=http://localhost:8788`. Set the service's `WEB_ORIGINS` to the web origin and `PUBLIC_BASE_URL=http://localhost:8788`. Register `http://localhost:8788/v1/instamart/callback`. Use local authentication with separate strong AUTH_SECRET and INSTAMART_TOKEN_KEY values. Live mode can incur real charges.
- Requested production redirect for the application is `https://d2bvw9z98x50on.cloudfront.net/v1/instamart/callback`. Before enabling live mode, confirm Swiggy approval, set the public base URL and web origin to that CloudFront origin, and inject a dedicated persistent token key through Secrets Manager.
- The finalization cache runs in one process. Cross-process deduplication and recovery after restarts require durable storage before production rollout.

## Trying live Instamart before Swiggy approves Svaad

Svaad has applied for Swiggy MCP access and is not approved yet (20 Dec 2026). Until then, the deployed stack stays in demo mode, and the real flow runs only from a laptop. The workaround relies on Swiggy accepting a `localhost` callback during registration, which it did for `http://localhost:8788/v1/instamart/callback` on 20 Dec 2026. These steps follow Nishant's local setup.

> [!WARNING]
> Live mode uses your real Swiggy account. Adding to the cart changes your real Instamart cart, and paying places a real order with real money. To cancel an order, call Swiggy customer care at 080-67466729. Instamart's minimum order is ₹99.

1. **Service settings.** Put these in `services/realtime/.env.local`, which is gitignored. Never commit it or overwrite an existing one.

   ```
   INSTAMART_MODE=live
   PORT=8788
   PUBLIC_BASE_URL=http://localhost:8788
   WEB_ORIGINS=http://localhost:3002
   AUTH_MODE=local
   AUTH_SECRET=<long random string>
   INSTAMART_TOKEN_KEY=<a different long random string>
   ```

   - The service refuses to link real accounts with the development secret, so set both secrets.
   - Fridge photo scans also need AWS credentials for Bedrock (for example `AWS_PROFILE`). Without them, type the ingredients.

2. **Start the service:** run `bun run dev` in `services/realtime`.
3. **Start the web app on port 3002,** pointed at that service. Run this in `apps/web`:

   ```
   NEXT_PUBLIC_SVAAD_API_URL=http://localhost:8788 bunx next dev -p 3002
   ```

4. **Connect Swiggy.** Open `http://localhost:3002`, create a local account and go to **What can I make?**. Tap **Get N missing on Instamart**, then **Connect Swiggy**. On first use, Svaad registers `http://localhost:8788/v1/instamart/callback` with Swiggy by itself, then opens Swiggy's sign-in page. Sign in there with your phone number and OTP.
5. **Use it on a phone (optional).** Connect the phone over USB debugging and run:

   ```
   adb reverse tcp:3002 tcp:3002
   adb reverse tcp:8788 tcp:8788
   ```

   - Then open `http://localhost:3002` in Chrome on the phone. The phone's `localhost` now reaches the laptop, so the Swiggy callback works there too, and the camera is allowed on `localhost`.
   - **Finish in Instamart app** opens `https://www.swiggy.com/instamart`. That is a verified app link for the Swiggy Android app, so it opens the app on Instamart rather than a browser; this was checked on 20 Dec 2026.

**Not verified yet:**
- A real Swiggy sign-in completing and returning to Svaad.
- Items added by Svaad appearing in the Instamart app's cart.
- A real checkout.
- The `adb reverse` route end to end.

Record results here when they are tested.

## Getting real access

Swiggy MCP production access is invite-based. Apply at <https://mcp.swiggy.com/builders/access/> with the integration name, redirect URIs (HTTPS, exact match; `http://localhost` is allowed for development), servers (`instamart`), expected volume, a one-paragraph use case and a technical contact. Swiggy asks for a short screen recording of the working flow, which demo mode provides. Staging comes first; production timing depends on Swiggy review. Send questions to builders@swiggy.in.

Swiggy can revoke access for scraping, bulk catalogue export or token abuse. Svaad searches only the ingredients a cook asked for, at most 40 quote requests per account per hour per process.

## Limits

- Product choice is by name, so a search can surface a near miss ("cream" may list cream biscuits). The cook sees and confirms every pack before anything is added.
- OAuth `state`, MCP sessions and the demo stores live in one service process. A multi-instance deployment would need them in a shared store.
- Tracking (`track_order`, `get_delivery_status`) is left to the Swiggy app.
