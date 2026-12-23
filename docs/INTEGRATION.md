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
- `PAIDVIDZ_PRICE_PER_1000_IMPRESSIONS_USD_CENTS`: server-side list price in USD cents per 1,000 impressions; set to `100` for $1.00.
- `PAIDVIDZ_PAYMENT_CURRENCY`: currently `USD` for the displayed order quote. The Altynka token amount must be calculated from a trusted exchange rate when on-chain settlement is implemented.

The server calculates the order total proportionally. At the initial rate of $1.00 per 1,000 impressions, 2,500 impressions cost $2.50 and 10,000 cost $10.00. The browser cannot set the price. The API rejects new orders until the pricing variables are configured.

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
