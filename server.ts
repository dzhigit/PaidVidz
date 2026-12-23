import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { paidVidzRouter } from './server/paidvidz.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, 'data');
await fs.mkdir(dataDir, { recursive: true });

const db: Client = createClient({
  url: process.env.TURSO_URL ?? `file:${path.join(dataDir, 'ads-demo.db')}`,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS viewers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    country TEXT NOT NULL,
    gender INTEGER NOT NULL,
    coins INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    file TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    advertiser_id TEXT NOT NULL,
    title TEXT NOT NULL,
    video_id TEXT NOT NULL,
    target_country TEXT NOT NULL,
    target_gender INTEGER NOT NULL,
    impressions_ordered INTEGER NOT NULL,
    impressions_served INTEGER NOT NULL DEFAULT 0,
    price_token_micro INTEGER NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'pending',
    status TEXT NOT NULL DEFAULT 'pending_payment',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    token TEXT NOT NULL,
    amount_micro INTEGER NOT NULL,
    sender TEXT NOT NULL,
    recipient TEXT NOT NULL,
    tx_hash TEXT NOT NULL UNIQUE,
    confirmations INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS impressions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    viewer_id TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    UNIQUE (viewer_id, video_id)
  )`,
  `CREATE INDEX IF NOT EXISTS campaigns_advertiser_idx ON campaigns(advertiser_id)`,
  `CREATE INDEX IF NOT EXISTS impressions_viewer_idx ON impressions(viewer_id)`,
];

for (const statement of schemaStatements) {
  await db.execute(statement);
}

const now = Date.now();
const advertiserId = 'demo-advertiser';

const viewers = [
  { id: 'viewer-us-male', name: 'Demo US / male', country: 'US', gender: 1, coins: 0 },
  { id: 'viewer-ru-female', name: 'Demo RU / female', country: 'RU', gender: 2, coins: 0 },
  { id: 'viewer-ru-male', name: 'Demo RU / male', country: 'RU', gender: 1, coins: 0 },
];

for (const viewer of viewers) {
  await db.execute({
    sql: `INSERT OR IGNORE INTO viewers (id, name, country, gender, coins)
          VALUES (?, ?, ?, ?, ?)`,
    args: [viewer.id, viewer.name, viewer.country, viewer.gender, viewer.coins],
  });
}

const videos = [
  { id: 'ad-1', title: 'Demo ad 1', file: '/demo-ad-1.mp4' },
  { id: 'ad-2', title: 'Demo ad 2', file: '/demo-ad-2.mp4' },
  { id: 'ad-3', title: 'Demo ad 3', file: '/demo-ad-3.mp4' },
];

for (const video of videos) {
  await db.execute({
    sql: `INSERT OR IGNORE INTO videos (id, title, file) VALUES (?, ?, ?)`,
    args: [video.id, video.title, video.file],
  });
}

const seedCampaigns = [
  {
    id: 'campaign-seed-us',
    title: 'Demo US campaign',
    video_id: 'ad-1',
    target_country: 'US',
    target_gender: 1,
    impressions_ordered: 1000,
    price_token_micro: 1_000_000,
  },
  {
    id: 'campaign-seed-ru',
    title: 'Demo RU campaign',
    video_id: 'ad-2',
    target_country: 'RU',
    target_gender: 0,
    impressions_ordered: 1000,
    price_token_micro: 1_000_000,
  },
  {
    id: 'campaign-seed-all',
    title: 'Demo all countries',
    video_id: 'ad-3',
    target_country: 'ALL',
    target_gender: 0,
    impressions_ordered: 1000,
    price_token_micro: 1_000_000,
  },
];

const seedPayments = [
  {
    id: 'payment-seed-us',
    campaign_id: 'campaign-seed-us',
    tx_hash: 'demo-seed-us-00000000000000000000000000000001',
    amount_micro: 1_000_000,
    sender: '0xDemoSenderUS',
    recipient: '0xDemoRecipientCabinet',
    confirmations: 12,
  },
  {
    id: 'payment-seed-ru',
    campaign_id: 'campaign-seed-ru',
    tx_hash: 'demo-seed-ru-00000000000000000000000000000002',
    amount_micro: 1_000_000,
    sender: '0xDemoSenderRU',
    recipient: '0xDemoRecipientCabinet',
    confirmations: 8,
  },
  {
    id: 'payment-seed-all',
    campaign_id: 'campaign-seed-all',
    tx_hash: 'demo-seed-all-00000000000000000000000000000003',
    amount_micro: 1_000_000,
    sender: '0xDemoSenderALL',
    recipient: '0xDemoRecipientCabinet',
    confirmations: 24,
  },
];

for (const campaign of seedCampaigns) {
  await db.execute({
    sql: `INSERT OR IGNORE INTO campaigns
          (id, advertiser_id, title, video_id, target_country, target_gender,
           impressions_ordered, impressions_served, price_token_micro,
           payment_status, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'paid', 'active', ?, ?)`,
    args: [
      campaign.id,
      advertiserId,
      campaign.title,
      campaign.video_id,
      campaign.target_country,
      campaign.target_gender,
      campaign.impressions_ordered,
      campaign.price_token_micro,
      now,
      now,
    ],
  });
}

for (const payment of seedPayments) {
  await db.execute({
    sql: `INSERT OR IGNORE INTO payments
          (id, campaign_id, token, amount_micro, sender, recipient, tx_hash,
           confirmations, status, created_at)
          VALUES (?, ?, 'DEMO', ?, ?, ?, ?, ?, 'confirmed', ?)`,
    args: [
      payment.id,
      payment.campaign_id,
      payment.amount_micro,
      payment.sender,
      payment.recipient,
      payment.tx_hash,
      payment.confirmations,
      now,
    ],
  });
}

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use('/api/advertiser', paidVidzRouter);

const countries = ['ALL', 'US', 'GB', 'DE', 'FR', 'RU', 'TR', 'KZ', 'UA'];
const genders = [
  { value: 0, label: 'Все' },
  { value: 1, label: 'Мужчины' },
  { value: 2, label: 'Женщины' },
];

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function text(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function rowToCampaign(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    advertiserId: String(row.advertiser_id),
    title: String(row.title),
    videoId: String(row.video_id),
    targetCountry: String(row.target_country),
    targetGender: Number(row.target_gender),
    impressionsOrdered: Number(row.impressions_ordered),
    impressionsServed: Number(row.impressions_served),
    priceTokenMicro: Number(row.price_token_micro),
    paymentStatus: String(row.payment_status),
    status: String(row.status),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, db: process.env.TURSO_URL ? 'turso' : 'local-libsql-demo' });
});

app.get('/api/viewers', async (_req, res) => {
  try {
    const result = await db.execute({
      sql: `SELECT id, name, country, gender, coins FROM viewers ORDER BY name`,
    });
    res.json({
      viewers: result.rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        country: String(row.country),
        gender: Number(row.gender),
        coins: Number(row.coins),
      })),
    });
  } catch (error) {
    console.error('[viewers] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.get('/api/viewers/:id/stats', async (req, res) => {
  try {
    const viewerId = text(req.params.id, 128);
    if (!viewerId) {
      res.status(400).json({ error: 'viewerId is required' });
      return;
    }
    const viewer = await db.execute({
      sql: `SELECT id, name, country, gender, coins FROM viewers WHERE id = ?`,
      args: [viewerId],
    });
    if (viewer.rows.length === 0) {
      res.status(404).json({ error: 'viewer_not_found' });
      return;
    }
    const seen = await db.execute({
      sql: `SELECT COUNT(*) AS total FROM impressions WHERE viewer_id = ?`,
      args: [viewerId],
    });
    const row = viewer.rows[0] as Record<string, unknown>;
    res.json({
      id: String(row.id),
      name: String(row.name),
      country: String(row.country),
      gender: Number(row.gender),
      coins: Number(row.coins),
      impressionsSeen: Number(seen.rows[0]?.total ?? 0),
    });
  } catch (error) {
    console.error('[viewer stats] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.get('/api/campaigns', async (req, res) => {
  try {
    const advertiserId = text(req.query.advertiserId, 128) || 'demo-advertiser';
    const result = await db.execute({
      sql: `SELECT * FROM campaigns WHERE advertiser_id = ? ORDER BY created_at DESC`,
      args: [advertiserId],
    });
    res.json({
      campaigns: result.rows.map((row) => rowToCampaign(row as Record<string, unknown>)),
    });
  } catch (error) {
    console.error('[campaigns] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.get('/api/payments', async (req, res) => {
  try {
    const campaignId = text(req.query.campaignId, 128);
    if (!campaignId) {
      res.status(400).json({ error: 'campaignId is required' });
      return;
    }
    const result = await db.execute({
      sql: `SELECT * FROM payments WHERE campaign_id = ? ORDER BY created_at DESC`,
      args: [campaignId],
    });
    res.json({
      payments: result.rows.map((row) => ({
        id: String(row.id),
        campaignId: String(row.campaign_id),
        token: String(row.token),
        amountMicro: Number(row.amount_micro),
        sender: String(row.sender),
        recipient: String(row.recipient),
        txHash: String(row.tx_hash),
        confirmations: Number(row.confirmations),
        status: String(row.status),
        createdAt: Number(row.created_at),
      })),
    });
  } catch (error) {
    console.error('[payments] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.post('/api/campaigns', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const advertiserId = text(body.advertiserId, 128) || advertiserId;
    const title = text(body.title, 80);
    const videoId = text(body.videoId, 64);
    const targetCountry = text(body.targetCountry, 32).toUpperCase() || 'ALL';
    const targetGender = Math.trunc(number(body.targetGender, 0));
    const impressionsOrdered = Math.trunc(number(body.impressions, 0));

    if (!title) {
      res.status(400).json({ error: 'title is required' });
      return;
    }
    if (!videoId) {
      res.status(400).json({ error: 'videoId is required' });
      return;
    }
    if (!countries.includes(targetCountry)) {
      res.status(400).json({ error: 'unsupported country' });
      return;
    }
    if (!genders.some((item) => item.value === targetGender)) {
      res.status(400).json({ error: 'unsupported gender' });
      return;
    }
    if (![1000, 2500, 5000, 10000].includes(impressionsOrdered)) {
      res.status(400).json({ error: 'impressions must be 1000, 2500, 5000 or 10000' });
      return;
    }

    const video = await db.execute({
      sql: `SELECT id FROM videos WHERE id = ?`,
      args: [videoId],
    });
    if (video.rows.length === 0) {
      res.status(400).json({ error: 'video_not_found' });
      return;
    }

    const id = `camp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timestamp = Date.now();
    const priceTokenMicro = impressionsOrdered * 1000;

    await db.execute({
      sql: `INSERT INTO campaigns
            (id, advertiser_id, title, video_id, target_country, target_gender,
             impressions_ordered, impressions_served, price_token_micro,
             payment_status, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'pending', 'pending_payment', ?, ?)`,
      args: [
        id,
        advertiserId,
        title,
        videoId,
        targetCountry,
        targetGender,
        impressionsOrdered,
        priceTokenMicro,
        timestamp,
        timestamp,
      ],
    });

    const created = await db.execute({
      sql: `SELECT * FROM campaigns WHERE id = ?`,
      args: [id],
    });
    res.status(201).json({ campaign: rowToCampaign(created.rows[0] as Record<string, unknown>) });
  } catch (error) {
    console.error('[campaign create] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.post('/api/payments/demo', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const campaignId = text(body.campaignId, 128);
    const token = text(body.token, 32).toUpperCase();
    const amountMicro = Math.trunc(number(body.amountMicro, 0));
    const sender = text(body.sender, 200);
    const recipient = text(body.recipient, 200);
    const txHash = text(body.txHash, 256);
    const confirmations = Math.trunc(number(body.confirmations, 0));

    if (!campaignId) {
      res.status(400).json({ error: 'campaignId is required' });
      return;
    }
    if (token !== 'DEMO') {
      res.status(400).json({ error: 'only the demo DEMO token is supported' });
      return;
    }
    if (!sender || !recipient) {
      res.status(400).json({ error: 'sender and recipient are required' });
      return;
    }
    if (txHash.length < 8) {
      res.status(400).json({ error: 'txHash is too short' });
      return;
    }
    if (confirmations < 1) {
      res.status(400).json({ error: 'at least 1 confirmation is required' });
      return;
    }

    const campaignResult = await db.execute({
      sql: `SELECT * FROM campaigns WHERE id = ?`,
      args: [campaignId],
    });
    if (campaignResult.rows.length === 0) {
      res.status(404).json({ error: 'campaign_not_found' });
      return;
    }
    const campaign = rowToCampaign(campaignResult.rows[0] as Record<string, unknown>);
    if (campaign.status !== 'pending_payment') {
      res.status(409).json({ error: 'campaign is not awaiting payment' });
      return;
    }
    if (amountMicro < campaign.priceTokenMicro) {
      res.status(400).json({
        error: 'insufficient demo amount',
        requiredMicro: campaign.priceTokenMicro,
      });
      return;
    }

    const duplicate = await db.execute({
      sql: `SELECT id FROM payments WHERE tx_hash = ?`,
      args: [txHash],
    });
    if (duplicate.rows.length > 0) {
      res.status(409).json({ error: 'tx_hash already used' });
      return;
    }

    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const paymentCreatedAt = Date.now();
    await db.execute({
      sql: `INSERT INTO payments
            (id, campaign_id, token, amount_micro, sender, recipient, tx_hash,
             confirmations, status, created_at)
            VALUES (?, ?, 'DEMO', ?, ?, ?, ?, ?, 'confirmed', ?)`,
      args: [paymentId, campaignId, amountMicro, sender, recipient, txHash, confirmations, paymentCreatedAt],
    });

    await db.execute({
      sql: `UPDATE campaigns
             SET payment_status = 'paid', status = 'active', updated_at = ?
             WHERE id = ?`,
      args: [paymentCreatedAt, campaignId],
    });

    const updated = await db.execute({
      sql: `SELECT * FROM campaigns WHERE id = ?`,
      args: [campaignId],
    });
    res.status(201).json({
      campaign: rowToCampaign(updated.rows[0] as Record<string, unknown>),
      payment: {
        id: paymentId,
        campaignId,
        token: 'DEMO',
        amountMicro,
        sender,
        recipient,
        txHash,
        confirmations,
        status: 'confirmed',
        createdAt: now,
      },
    });
  } catch (error) {
    console.error('[demo payment] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.get('/api/ads/active', async (req, res) => {
  try {
    const viewerId = text(req.query.viewerId, 128);
    if (!viewerId) {
      res.status(400).json({ error: 'viewerId is required' });
      return;
    }
    const result = await db.execute({
      sql: `SELECT c.*, v.title AS video_title, v.file AS video_file
             FROM campaigns c
             JOIN videos v ON v.id = c.video_id
             WHERE c.status = 'active'
               AND c.impressions_served < c.impressions_ordered
               AND (c.target_country = 'ALL' OR c.target_country = (
                    SELECT country FROM viewers WHERE id = ?
                  ))
               AND (c.target_gender = 0 OR c.target_gender = (
                    SELECT gender FROM viewers WHERE id = ?
                  ))
               AND NOT EXISTS (
                 SELECT 1 FROM impressions i
                 WHERE i.campaign_id = c.id
                   AND i.video_id = c.video_id
                   AND i.viewer_id = ?
               )
             ORDER BY c.created_at ASC
             LIMIT 20`,
      args: [viewerId, viewerId, viewerId],
    });

    res.json({
      ads: result.rows.map((row) => ({
        campaignId: String(row.id),
        title: String(row.title),
        videoId: String(row.video_id),
        videoTitle: String(row.video_title),
        videoFile: String(row.video_file),
        targetCountry: String(row.target_country),
        targetGender: Number(row.target_gender),
        impressionsOrdered: Number(row.impressions_ordered),
        impressionsServed: Number(row.impressions_served),
        priceTokenMicro: Number(row.price_token_micro),
      })),
    });
  } catch (error) {
    console.error('[active ads] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.post('/api/ads/impression', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const campaignId = text(body.campaignId, 128);
    const viewerId = text(body.viewerId, 128);
    if (!campaignId || !viewerId) {
      res.status(400).json({ error: 'campaignId and viewerId are required' });
      return;
    }

    const campaignResult = await db.execute({
      sql: `SELECT * FROM campaigns WHERE id = ?`,
      args: [campaignId],
    });
    if (campaignResult.rows.length === 0) {
      res.status(404).json({ error: 'campaign_not_found' });
      return;
    }
    const campaign = rowToCampaign(campaignResult.rows[0] as Record<string, unknown>);
    if (campaign.status !== 'active') {
      res.status(409).json({ error: 'campaign is not active' });
      return;
    }
    if (campaign.impressionsServed >= campaign.impressionsOrdered) {
      res.status(409).json({ error: 'campaign is fully served' });
      return;
    }

    const viewerResult = await db.execute({
      sql: `SELECT id, country, gender, coins FROM viewers WHERE id = ?`,
      args: [viewerId],
    });
    if (viewerResult.rows.length === 0) {
      res.status(404).json({ error: 'viewer_not_found' });
      return;
    }
    const viewer = viewerResult.rows[0] as Record<string, unknown>;
    const viewerCountry = String(viewer.country);
    const viewerGender = Number(viewer.gender);
    if (campaign.targetCountry !== 'ALL' && campaign.targetCountry !== viewerCountry) {
      res.status(403).json({ error: 'viewer country does not match targeting' });
      return;
    }
    if (campaign.targetGender !== 0 && campaign.targetGender !== viewerGender) {
      res.status(403).json({ error: 'viewer gender does not match targeting' });
      return;
    }

    const impressionId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      await db.execute({
        sql: `INSERT INTO impressions
              (id, campaign_id, video_id, viewer_id, viewed_at)
              VALUES (?, ?, ?, ?, ?)`,
        args: [impressionId, campaign.id, campaign.videoId, viewerId, now],
      });
    } catch (error) {
      if (String(error).includes('UNIQUE')) {
        res.json({ counted: false, reason: 'already_watched', coins: Number(viewer.coins) });
        return;
      }
      throw error;
    }

    await db.execute({
      sql: `UPDATE campaigns SET impressions_served = impressions_served + 1, updated_at = ? WHERE id = ?`,
      args: [now, campaign.id],
    });
    await db.execute({
      sql: `UPDATE viewers SET coins = coins + 1 WHERE id = ?`,
      args: [viewerId],
    });

    const updatedCampaign = await db.execute({
      sql: `SELECT impressions_ordered, impressions_served FROM campaigns WHERE id = ?`,
      args: [campaign.id],
    });
    const updatedViewer = await db.execute({
      sql: `SELECT coins FROM viewers WHERE id = ?`,
      args: [viewerId],
    });

    const campaignRow = updatedCampaign.rows[0] as Record<string, unknown>;
    const viewerRow = updatedViewer.rows[0] as Record<string, unknown>;
    res.json({
      counted: true,
      campaignId: campaign.id,
      impressionsOrdered: Number(campaignRow.impressions_ordered),
      impressionsServed: Number(campaignRow.impressions_served),
      coins: Number(viewerRow.coins),
    });
  } catch (error) {
    console.error('[impression] failed:', error);
    res.status(503).json({ error: 'storage_unavailable' });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

const distDir = path.join(__dirname, 'dist');
try {
  await fs.access(distDir);
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} catch {
  // API-only mode when dist has not been built yet.
}

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`Ads cabinet API on http://localhost:${port}`);
  console.log(`DB: ${process.env.TURSO_URL ?? `local file: ${path.join(dataDir, 'ads-demo.db')}`}`);
});