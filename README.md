# Ads Cabinet Demo

React + TypeScript + Express + libSQL/Turso demo for an advertising cabinet and a TV feed.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173.

Production build:

```bash
npm run build
npm start
```

Open http://localhost:3001.

By default the app uses a local libSQL file at `data/ads-demo.db` and seeds demo viewers,
videos, three active campaigns, and fake demo payments. For Turso:

```bash
export TURSO_URL="libsql://your-database.turso.io"
export TURSO_AUTH_TOKEN="your-token"
npm start
```

`TURSO_URL`/`TURSO_AUTH_TOKEN` are not committed; `.env` is ignored. Without them the app
starts a local demo database.

## What is implemented

- Advertiser cabinet: create a campaign with a demo video, country targeting, gender targeting,
  and an impression plan.
- Demo crypto gate: submit a fake transaction hash, sender, recipient, amount, and confirmations.
  The server checks the amount against the campaign price and rejects duplicate transaction hashes.
- Orders show campaign status, payment status, targeting, and served/ordered impressions.
- TV tab: choose a demo viewer profile, see eligible ads, play a 25-second demo video, and award
  1 coin per completed unique impression.
- Unique rule: `impressions` has `UNIQUE (viewer_id, video_id)`. The viewer cannot see the same
  video twice in this demo. Ads are filtered server-side by country/gender, campaign status, and
  remaining impressions.
- Payment/tx data is stored in the `payments` table: token, amount, sender, recipient, tx hash,
  confirmations, status, and timestamp. The UI shows the transaction data after a demo payment.

## Current economics

- Price: 0.001 DEMO per impression, so 1,000 impressions = 1 DEMO.
- Viewer reward: 1 coin per completed impression.
- The viewer coin is an internal demo balance; it is not converted to DEMO and is not redeemable.
  This is intentionally a demo, not a token economy.

## Crypto gate / next production step

This is a simulation, not a real on-chain verifier. Before real money or token integration:

1. Verify the token contract, decimals, amount, payer, recipient, and required confirmations.
2. Use a chain indexer or RPC to fetch the transaction; never trust client-only proof.
3. Make payment creation idempotent by tx hash / payment intent id.
4. Persist tx data and confirm only after the required confirmations.
5. Add proper auth for advertisers/viewers (Google/Telegram) and wallet ownership checks.

The demo intentionally stores the supplied tx fields so that indexer integration can be layered
on top without changing the cabinet UI.