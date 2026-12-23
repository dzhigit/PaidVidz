import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { createClient } from '@libsql/client';

export const paidVidzRouter = Router();

const db = createClient({
  url: process.env.TURSO_URL ?? 'file:./data/ads-demo.db',
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const IMPRESSION_PLANS = new Set([1000, 2500, 5000, 10000]);

function clean(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function youtubeId(value: string): string | null {
  if (VIDEO_ID.test(value)) return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return null;
    const fromQuery = url.searchParams.get('v');
    if (fromQuery && VIDEO_ID.test(fromQuery)) return fromQuery;
    const match = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/);
    if (match) return match[1];
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      if (id && VIDEO_ID.test(id)) return id;
    }
  } catch {
    return null;
  }
  return null;
}

function orderDto(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    videoId: String(row.video_id),
    title: String(row.title),
    videoUrl: String(row.video_url),
    providerVideoId: String(row.provider_video_id ?? ''),
    placement: String(row.placement),
    impressionsOrdered: Number(row.impressions_ordered),
    impressionsServed: Number(row.impressions_served),
    orderStatus: String(row.order_status),
    videoStatus: String(row.video_status),
    paymentStatus: String(row.payment_status),
    priceMinor: Number(row.price_minor),
    currency: String(row.currency),
    createdAt: Number(row.created_at),
  };
}

// This endpoint accepts a wallet address supplied by the Bridge client.
// It is intentionally limited to draft/pending orders: production payment
// settlement must add a server-verifiable wallet session before activation.
paidVidzRouter.get('/orders', async (req, res) => {
  const address = clean(req.query.address, 128);
  if (!address) return res.status(400).json({ error: 'wallet_address_required' });
  try {
    const result = await db.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.placement, v.status AS video_status, v.created_at,
          o.id, o.impressions_ordered, o.impressions_served, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v
        INNER JOIN ad_orders o ON o.video_id = v.id
        LEFT JOIN ad_order_details d ON d.order_id = o.id
        WHERE o.advertiser_user_id = ?
        ORDER BY o.created_at DESC LIMIT 100`,
      args: [address],
    });
    return res.json({ orders: result.rows.map((row) => orderDto(row as Record<string, unknown>)) });
  } catch (error) {
    console.error('[paidvidz orders] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});

paidVidzRouter.post('/orders', async (req, res) => {
  const address = clean(req.body?.advertiserAddress, 128);
  const title = clean(req.body?.title, 80);
  const videoUrl = clean(req.body?.videoUrl, 500);
  const impressions = Number(req.body?.impressions);
  const idempotencyKey = clean(req.body?.idempotencyKey, 128);
  const videoId = youtubeId(videoUrl);
  const pricePerThousandUsdCents = Number(process.env.PAIDVIDZ_PRICE_PER_1000_IMPRESSIONS_USD_CENTS);
  const currency = clean(process.env.PAIDVIDZ_PAYMENT_CURRENCY, 16);

  if (!address || address.length !== 35) return res.status(400).json({ error: 'invalid_wallet_address' });
  if (!title) return res.status(400).json({ error: 'title_required' });
  if (!videoId) return res.status(400).json({ error: 'valid_youtube_url_required' });
  if (!IMPRESSION_PLANS.has(impressions)) return res.status(400).json({ error: 'unsupported_impression_plan' });
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ error: 'valid_idempotency_key_required' });
  if (!Number.isSafeInteger(pricePerThousandUsdCents) || pricePerThousandUsdCents <= 0 || !currency) {
    return res.status(503).json({ error: 'advertising_price_not_configured' });
  }

  const priceMinor = (impressions * pricePerThousandUsdCents) / 1000;
  if (!Number.isSafeInteger(priceMinor)) return res.status(400).json({ error: 'price_overflow' });

  const tx = await db.transaction('write');
  const now = Date.now();
  const videoRecordId = randomUUID();
  const orderId = randomUUID();
  try {
    const existing = await tx.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.placement, v.status AS video_status, v.created_at,
          o.id, o.impressions_ordered, o.impressions_served, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v INNER JOIN ad_orders o ON o.video_id = v.id
        INNER JOIN ad_order_details d ON d.order_id = o.id
        WHERE d.idempotency_key = ? LIMIT 1`,
      args: [idempotencyKey],
    });
    if (existing.rows.length) {
      await tx.commit();
      return res.json({ order: orderDto(existing.rows[0] as Record<string, unknown>), reused: true });
    }

    await tx.execute({
      sql: `INSERT INTO ad_videos
        (id, title, video_url, provider, provider_video_id, author_user_id,
         author_name, advertiser_user_id, placement, status, created_at, updated_at)
        VALUES (?, ?, ?, 'youtube', ?, ?, ?, ?, 'runner_top', 'pending_review', ?, ?)`,
      args: [videoRecordId, title, `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoId}&playsinline=1&rel=0`,
        videoId, address, address.slice(0, 8) + '…' + address.slice(-6), address, now, now],
    });
    await tx.execute({
      sql: `INSERT INTO ad_orders
        (id, video_id, advertiser_user_id, impressions_ordered, impressions_served,
         starts_at, ends_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, NULL, NULL, 'pending_payment', ?, ?)`,
      args: [orderId, videoRecordId, address, impressions, now, now],
    });
    await tx.execute({
      sql: `INSERT INTO ad_order_details
        (order_id, payment_method, currency, price_minor, payment_status,
         idempotency_key, payment_ref, paid_at, created_at)
        VALUES (?, 'zerochain', ?, ?, 'pending', ?, NULL, NULL, ?)`,
      args: [orderId, currency, priceMinor, idempotencyKey, now],
    });

    const created = await tx.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.placement, v.status AS video_status, v.created_at,
          o.id, o.impressions_ordered, o.impressions_served, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v INNER JOIN ad_orders o ON o.video_id = v.id
        INNER JOIN ad_order_details d ON d.order_id = o.id
        WHERE o.id = ?`,
      args: [orderId],
    });
    await tx.commit();
    return res.status(201).json({ order: orderDto(created.rows[0] as Record<string, unknown>), reused: false });
  } catch (error) {
    await tx.rollback();
    console.error('[paidvidz create order] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});
