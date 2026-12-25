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
- `PAIDVIDZ_MODERATOR_WALLETS`: comma-, semicolon- or newline-separated exact operator identities in `Chain:network:address` format. Operators authenticate through the same AltynZ wallet challenge flow as advertisers.
- `PAIDVIDZ_APP_ORIGIN`: the primary exact HTTPS origin of this deployment.
- `PAIDVIDZ_ALLOWED_APP_ORIGINS`: optional comma-, semicolon- or newline-separated exact HTTPS aliases.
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
5. The backend verifies the secp256k1 signature, derives the address from the public key using the configured ZeroChain network prefix, atomically consumes the nonce and issues a 30-day HttpOnly, Secure, SameSite=Lax session cookie. Authenticated API activity renews it at most once per 24 hours; passive session checks do not extend the session.

The private key never leaves AltynZ Wallet. Challenge signing is not a transaction and does not incur a network fee. Client-supplied wallet addresses are never used as authentication proof.

## Campaign lifecycle

New submissions are stored in the shared advertising database:

- `ad_videos` → `pending_review`
- `ad_orders` → `pending_review`
- `ad_order_details` → `payment_status = pending`

Subway Runner serves only rows where both the creative and order are active. Approval alone leaves the order at `pending_payment`, so it is not eligible for delivery. The current cabinet does not settle Altynka payments or activate campaigns.

## Operator moderation

The advertiser cabinet exposes a moderation workspace only to an authenticated AltynZ wallet whose exact identity is listed in `PAIDVIDZ_MODERATOR_WALLETS`.

- Configure one identity per comma-, semicolon- or newline-separated entry: `ZeroChain:mainnet:<address>`.
- The browser uses the normal HttpOnly wallet session. No moderator token or private credential is shipped to the frontend.
- `GET /api/advertiser/moderation/session` reports whether the current wallet is allowlisted.
- `GET /api/advertiser/moderation/queue` returns pending campaigns to an allowlisted operator.
- `POST /api/advertiser/moderation/orders/:orderId/review` accepts `{ "decision": "approve" }` or `{ "decision": "reject", "reason": "..." }`.
- Review actions require the exact configured `Origin`, an authenticated wallet session and an allowlisted wallet identity. Audit events record the operator's chain and wallet address.
- Approval moves an order only to `pending_payment`; it does not activate delivery. Rejection requires a reason and is visible in the advertiser's event history.

## Pricing

The server calculates price from the configured USD-cent rate. At $1.00 per 1,000 impressions:

- 1,000 impressions = $1.00
- 2,500 impressions = $2.50
- 5,000 impressions = $5.00
- 10,000 impressions = $10.00

The browser cannot set the unit price or total.

## Remaining production work

- Verify Altynka payments on-chain (sender, recipient, token, amount, network and confirmations).
- Add payment reconciliation, refunds and campaign activation controls.
- Add rate limiting and operational monitoring for public challenge issuance.
- Publish and integrate `@altynz/bridge@0.2.0` after its SDK PR is reviewed and validated.
