# Missing ingredients from Swiggy Instamart

On **What can I make?** ([FRIDGE.md](FRIDGE.md)), any match that is missing ingredients shows **Get N missing on Instamart**. The cook links her Swiggy account once, checks the packs Svaad suggests, and adds them to her Instamart cart in one tap. Then she either pays in Svaad (UPI opens her UPI app on a phone) or taps **Finish in Instamart app**: Svaad fills the same Swiggy cart her Instamart app shows, so the items are waiting there. Either way the order is a real Instamart order in her Swiggy app.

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
| UPI result | `GET /v1/instamart/payment?paasId&orderId` | `check_payment_status`, then `confirm_order` only if Swiggy has not confirmed |
| UPI window ended, still pending | `POST /v1/instamart/payment/finalize {paasId, orderId}` (once per payment) | `confirm_order` once: Swiggy finishes or fails the order |

Also `GET /v1/instamart/status`, `GET /v1/instamart/cart` and `DELETE /v1/instamart/connection` (revokes the Swiggy session). Shapes live in `packages/contracts/src/instamart.ts`. The same flow functions run in the service against the real MCP server and in the browser against the demo store.

- **Packs.** For each missing ingredient, Svaad searches its English name with notes removed ("Paneer (cubed)" → "Paneer") at her default address. It offers up to three in-stock products in Swiggy's order, with promoted listings last. Each product is shown as its cheapest in-stock pack, which is usually the smallest. She can switch packs, change the quantity (1 to 10, within Swiggy's limit) or skip an ingredient. Up to 12 ingredients per request.
- **Her existing cart is kept.** `update_cart` replaces the whole cart, so Svaad sends back what was already there. A pack in both keeps the larger quantity, never the sum. If her cart holds items for another address, nothing changes until she agrees to replace them. Every list from Swiggy is read item by item, and if any cart item cannot be read, Svaad does not touch the cart (`cart_unreadable`) and points her to the Instamart app.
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

## Live access status (open question for the maintainer)

As of 20 Dec 2026:

- **Staging is not available.** `mcp-staging.swiggy.com` does not resolve publicly, and Swiggy enables staging only after reviewing an application.
- **Live from a deployed HTTPS address needs Swiggy's approval.** The callback must exactly match an allowlisted redirect URI.
- **Live from `http://localhost` probably works without approval.** This is an inference, not a tested fact. Swiggy tells any user to connect through `mcp-remote`, which uses a localhost callback, and only custom app schemes need allowlisting. So `INSTAMART_MODE=live` with the service at `http://localhost:8787` (laptop browser at phone width, COD or UPI QR) is the expected way to show a real order before approval. Orders and money are real. Instamart's minimum order is ₹99, and Swiggy customer care cancels on 080-67466729.
- Not yet verified: that registration accepts the localhost redirect, that the sign-in page returns to it, and that items added through Svaad appear in the Instamart app's cart.

Agents reviewing or merging changes to this feature must raise this as a question to the maintainer (see `CLAUDE.md`).

## Getting real access

Swiggy MCP production access is invite-based. Apply at <https://mcp.swiggy.com/builders/access/> with the integration name, redirect URIs (HTTPS, exact match; `http://localhost` is allowed for development), servers (`instamart`), expected volume, a one-paragraph use case and a technical contact. Swiggy asks for a short screen recording of the working flow, which demo mode provides. Staging comes first; production follows after 48 hours of green staging. Send questions to builders@swiggy.in.

Swiggy can revoke access for scraping, bulk catalogue export or token abuse. Svaad searches only the ingredients a cook asked for, at most 40 quote requests per account per hour per process.

## Limits

- Product choice is by name, so a search can surface a near miss ("cream" may list cream biscuits). The cook sees and confirms every pack before anything is added.
- OAuth `state`, MCP sessions and the demo stores live in one service process. A multi-instance deployment would need them in a shared store.
- Tracking (`track_order`, `get_delivery_status`) is left to the Swiggy app.
