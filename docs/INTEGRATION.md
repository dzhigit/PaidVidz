# PaidVidz integration status

PaidVidz writes advertiser orders into the same Turso tables consumed by ZeroMiner's Subway Runner ad feed:

- `ad_videos`
- `ad_orders`
- `ad_order_details`

New submissions are stored as `ad_videos.status = pending_review` and
`ad_orders.status = pending_payment`. Subway Runner must only serve rows where
both the video and order are `active`.

## Authentication implemented

The wallet login uses **Challenge–Response Authentication**:

1. PaidVidz requests a public ZeroChain session using Bridge v1 `getSession`.
2. The user explicitly approves the connection in AltynZ Wallet.
3. PaidVidz calls `POST /api/auth/challenge`; the server generates a 32-byte random nonce, stores only its SHA-256 hash, and returns a five-minute challenge.
4. The wallet validates the exact origin, opener window, wallet address, network and expiry. It shows a separate confirmation and signs the canonical `ALTYNZ_WALLET_AUTH/v1` message.
5. PaidVidz calls `POST /api/auth/verify`; the server selects a verifier by `chain`, validates the network/address and signature with that chain adapter, atomically marks the nonce consumed, and issues a 30-day HttpOnly/Secure/SameSite=Lax cookie. Valid authenticated API activity renews the cookie at most once every 24 hours; passive session polling does not extend it. ZeroChain's original secp256k1 verifier remains the default.

The server never trusts a browser-supplied address as proof of identity. Private keys remain inside the wallet. The signature is for login only; it does not build or broadcast a transaction. Future Solana/EVM/TON/Litecoin verifiers register through the chain-adapter interface; unsupported chains fail closed until their verifier is registered.

## Required environment

- `TURSO_URL` and `TURSO_AUTH_TOKEN`: same shared database used by ZeroMiner.
- `PAIDVIDZ_SESSION_SECRET`: random secret of at least 32 characters.
- `PAIDVIDZ_APP_ORIGIN`: primary exact HTTPS origin, currently `https://paid-vidz.vercel.app`.
- `PAIDVIDZ_ALLOWED_APP_ORIGINS`: additional exact production aliases, currently `https://adz.altynz.cc`.
- `PAIDVIDZ_PRICE_PER_1000_IMPRESSIONS_USD_CENTS=100`: $1.00 per 1,000 impressions.
- `PAIDVIDZ_PAYMENT_CURRENCY=USD`.

There is no local file database or seeded demo data. Missing shared Turso credentials or session secret causes the relevant routes to fail closed.

## Campaign and payment lifecycle

- Order creation is authenticated by the server-issued session cookie.
- The advertiser address is taken from the verified server session, never from the request body.
- The server calculates the price; the browser cannot set it.
- Orders stay `pending_review` and `pending_payment`.
- The demo payment endpoint and demo database have been removed.
- No campaign is activated based on a browser-supplied transaction hash or confirmation count.

## Remaining launch blockers

1. Implement on-chain Altynka settlement verification: correct network, token, sender, recipient, exact amount and required confirmations.
2. Add moderation, refunds and admin campaign activation.
3. Add rate limiting and monitoring for challenge issuance.
4. Publish `@altynz/bridge@0.2.0` after SDK review; the current PaidVidz branch speaks the same Bridge v1 message contract directly until that version is available.
