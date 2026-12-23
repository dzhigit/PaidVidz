# PaidVidz campaign lifecycle

This document defines the advertiser-order lifecycle against the shared ZeroMiner
Turso schema. It deliberately keeps moderation, payment and delivery as separate
gates; one status must never imply that another gate has passed.

## Existing shared records

- `ad_videos.status` is the creative/moderation gate.
- `ad_order_details.payment_status` is the settlement gate.
- `ad_orders.status` is the delivery/serving gate.
- `ad_orders.impressions_ordered` is the purchased quantity.
- `ad_orders.impressions_served` is the delivery counter maintained by the ad
  impression pipeline.

The Subway Runner serving path must continue to require both the video and order
to be active. A video approved by moderation is not sufficient to serve an ad
while its order is unpaid.

## State dimensions

### Creative review (`ad_videos.status`)

| State | Meaning |
| --- | --- |
| `pending_review` | Submitted and waiting for moderation |
| `active` | Approved creative; still not necessarily eligible to serve |
| `rejected` | Rejected by moderation; never serve |

### Payment (`ad_order_details.payment_status`)

| State | Meaning |
| --- | --- |
| `pending` | No verified settlement |
| `confirmed` | Exact payment verified by the server |
| `failed` | Payment attempt failed or expired |
| `refunded` | Funds were returned; order must not serve |

The current database uses `paid` for the existing in-game coin payment path.
PaidVidz's external AltynZ settlement must use one canonical value consistently
after compatibility with the shared consumers is checked. Do not silently treat
`paid` and `confirmed` as interchangeable.

### Delivery (`ad_orders.status`)

| State | Meaning |
| --- | --- |
| `pending_review` | Waiting for creative approval |
| `pending_payment` | Creative approved, waiting for verified payment |
| `active` | Eligible for serving only when creative and payment gates pass |
| `paused` | Temporarily not serving |
| `completed` | Ordered impression quantity delivered |
| `rejected` | Moderation rejected the campaign |
| `cancelled` | Cancelled before completion |

## Allowed progression

1. Submission creates a video in `pending_review`, an order in
   `pending_review`, and payment details in `pending`.
2. Moderation approval changes the video to `active`. If payment is still
   pending, the order becomes `pending_payment`.
3. Moderation rejection changes the video and order to `rejected`. It must
   never be activated, even if a payment arrives later; any confirmed funds
   require an explicit refund workflow.
4. Verified payment changes payment state to the canonical confirmed value.
   If the video is already approved, the order may become `active`; otherwise
   it remains `pending_review`.
5. An order becomes `active` only when both moderation and payment gates pass.
6. Delivery completes the order when `impressions_served >= impressions_ordered`.
7. Pausing and resuming are server-side transitions. Resume must re-check both
   gates and remaining impressions.
8. Failed/refunded payments, rejected creatives and cancelled orders are never
   eligible to serve.

## Invariants

- The server derives advertiser identity from the verified AltynZ session.
- The server calculates the quote; client totals and client status fields are
  ignored.
- Payment confirmation requires an independently verified transaction on the
  configured network, with the expected asset, recipient, sender policy,
  exact amount and required confirmations.
- A transaction reference is unique and payment processing is idempotent.
- A callback/retry cannot confirm twice, activate twice or create duplicate
  ledger events.
- An order is serveable only when `ad_videos.status = 'active'`,
  `ad_orders.status = 'active'`, and payment is confirmed using the canonical
  value accepted by the serving contract.
- Ordered, paid, served and billable impressions remain separate metrics.
  Order value is not reported as spend until settlement is verified.
- Every moderation, payment and delivery state change must append an immutable
  event record in the same database transaction as the state change.

## Implementation sequence

1. Add a campaign event table and append the initial submission event in the
   existing order-creation transaction.
2. Add authenticated advertiser order details and event-history reads.
3. Add a separately authenticated moderation interface and strict transition
   service; do not expose moderation mutations to advertiser sessions.
4. Confirm the actual AltynZ payment API/transaction-verification contract.
   Only then implement settlement verification and its idempotent event path.
5. Add pause/resume/cancel and delivery-completion transitions, then tests for
   race conditions, invalid transitions, duplicate callbacks and accounting.

No production activation, live payment handling or multi-chain wallet work is
part of this lifecycle specification.
