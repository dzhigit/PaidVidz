# PaidVidz integration status

PaidVidz creates advertiser orders in the same Turso tables consumed by ZeroMiner's Subway Runner ad feed:

- `ad_videos`
- `ad_orders`
- `ad_order_details`

New submissions are deliberately stored as `ad_videos.status = pending_review` and
`ad_orders.status = pending_payment`. Subway Runner only serves rows where both the
video and order are `active`, so an unreviewed or unpaid campaign cannot go live.

## Required environment

Configure PaidVidz and ZeroMiner against the same Turso database:

- `TURSO_URL`
- `TURSO_AUTH_TOKEN`
- `PAIDVIDZ_PRICE_PER_IMPRESSION_MICRO`: server-side price per impression in token micro-units.
- `PAIDVIDZ_PAYMENT_CURRENCY`: configured token ticker/currency label.

The server calculates the order total. The browser cannot set the price. The API rejects
new orders until the two PaidVidz pricing variables are configured.

## Important launch blockers

1. The current wallet Bridge returns a client-side wallet session. The advertiser API
   currently uses the address supplied by that client to associate pending orders. This
   is not a server-verifiable login and must not be treated as authentication for payment
   settlement or account-sensitive actions.
2. On-chain Altynka payment verification is not implemented here. Do not activate orders
   based on a transaction hash or confirmation count supplied by the browser.
3. Video moderation and refund handling are operational requirements before campaigns
   can be activated.
4. The wallet must explicitly open the PaidVidz origin and allow its Bridge messages.
   The trusted-domain registry was deferred to the Bridge SDK issue.

The demo payment endpoint now returns HTTP 410 and cannot activate campaigns.
