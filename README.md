# PaidVidz

PaidVidz is the advertising platform for the AltynZ ecosystem. Advertisers connect securely with AltynZ Wallet, submit YouTube video campaigns, choose an impression package and track campaign delivery.

## Local setup

```bash
npm install
cp .env.example .env
```

Configure the required values in `.env`:

- `TURSO_URL` and `TURSO_AUTH_TOKEN`: the shared Turso database used by the advertising delivery service.
- `PAIDVIDZ_SESSION_SECRET`: at least 32 random characters (for example, `openssl rand -hex 32`).
- `PAIDVIDZ_MODERATOR_TOKEN`: at least 32 random characters for server-to-server moderation requests. Never put this token in frontend code or expose it to advertisers.
- `PAIDVIDZ_MODERATOR_ID`: optional audit identity recorded for moderation actions.
- `PAIDVIDZ_APP_ORIGIN`: the exact HTTPS origin of this deployment.
- `PAIDVIDZ_PRICE_PER_1000_IMPRESSIONS_USD_CENTS=100`: $1.00 per 1,000 impressions.
- `PAIDVIDZ_PAYMENT_CURRENCY=USD`.

There is no local SQLite/demo fallback. Without shared Turso and a session secret, authentication and order creation fail closed.

Run the API and Vite development server:

```bash
npm run dev
```

Open the Vite URL for local UI work. `npm start` runs the API only on port 3001; the Vite dev server serves the UI and proxies `/api`. Wallet signing requires the exact HTTPS origin configured in the wallet host and in `PAIDVIDZ_APP_ORIGIN`.

Production checks:

```bash
npm run typecheck
npm test
npm run build
```

Vercel serves the Vite `dist` output and routes `/api/*` through `api/[...path].ts` to the shared Express application. Configure the required environment variables in the Vercel project. `npm start` is for running the API separately outside Vercel.

## Wallet authentication

1. PaidVidz requests the public wallet session through AltynZ Bridge v1.
2. The advertiser explicitly approves the connection in the wallet.
3. PaidVidz asks its backend for a short-lived, one-time challenge.
4. The wallet displays a separate sign-in confirmation and signs the canonical `ALTYNZ_WALLET_AUTH/v1` message.
5. The backend verifies the secp256k1 signature, derives the address from the public key using the configured ZeroChain network prefix, atomically consumes the nonce and issues an HttpOnly, Secure, SameSite=Lax session cookie.

The private key never leaves AltynZ Wallet. Challenge signing is not a transaction and does not incur a network fee. Client-supplied wallet addresses are never used as authentication proof.

## Campaign lifecycle

New submissions are stored in the shared advertising database:

- `ad_videos` → `pending_review`
- `ad_orders` → `pending_review`
- `ad_order_details` → `payment_status = pending`

Subway Runner serves only rows where both the creative and order are active. Approval alone leaves the order at `pending_payment`, so it is not eligible for delivery. The current cabinet does not settle Altynka payments or activate campaigns.

## Moderation API

The server exposes a token-protected moderation queue and review action under `/api/advertiser/moderation`:

- `GET /api/advertiser/moderation/queue` lists campaigns awaiting review.
- `POST /api/advertiser/moderation/orders/:orderId/review` accepts `{ "decision": "approve" }` or `{ "decision": "reject", "reason": "..." }`.
- Send `Authorization: Bearer <PAIDVIDZ_MODERATOR_TOKEN>` and the exact configured `Origin` header.
- Approval activates the creative but moves the order only to `pending_payment`. Rejection marks both creative and order rejected. Every decision is transactional and appended to the campaign event history.
- Do not place the moderator token in the browser, wallet bridge, or public client bundle. A dedicated operator UI/session flow is still to be built.

## Pricing

The server calculates price from the configured USD-cent rate. At $1.00 per 1,000 impressions:

- 1,000 impressions = $1.00
- 2,500 impressions = $2.50
- 5,000 impressions = $5.00
- 10,000 impressions = $10.00

The browser cannot set the unit price or total.

## Remaining production work

- Verify Altynka payments on-chain (sender, recipient, token, amount, network and confirmations).
- Add moderation, refunds and campaign activation controls.
- Add rate limiting and operational monitoring for public challenge issuance.
- Publish and integrate `@altynz/bridge@0.2.0` after its SDK PR is reviewed and validated.
