import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { createChallengeNonce, createWalletSessionToken, readWalletSessionToken, verifyWalletChallengeProof, type WalletNetwork } from './walletAuth.js';
import { createClient } from '@libsql/client';

export const paidVidzRouter = Router();

const tursoUrl = process.env.TURSO_URL;
if (!tursoUrl) throw new Error('TURSO_URL is required for the shared PaidVidz advertiser database.');

const db = createClient({
  url: tursoUrl,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const IMPRESSION_PLANS = new Set([1000, 2500, 5000, 10000]);

function clean(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}


const AUTH_COOKIE = 'paidvidz_session';
const AUTH_CHALLENGE_TTL_MS = 5 * 60 * 1000;
let authTableReady: Promise<void> | null = null;

function ensureAuthTable(): Promise<void> {
  if (!authTableReady) {
    authTableReady = db.execute(`CREATE TABLE IF NOT EXISTS paidvidz_auth_challenges (
      id TEXT PRIMARY KEY,
      challenge TEXT NOT NULL,
      address TEXT NOT NULL,
      network TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at INTEGER NOT NULL
    )`).then(() => undefined);
  }
  return authTableReady;
}

function appOrigin(): string {
  return clean(process.env.PAIDVIDZ_APP_ORIGIN, 256) || 'https://paid-vidz.vercel.app';
}

function sessionSecret(): string {
  return process.env.PAIDVIDZ_SESSION_SECRET || '';
}

function requestSession(req: Request) {
  const cookieHeader = req.headers.cookie || '';
  const cookie = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(AUTH_COOKIE + '='));
  if (!cookie) return null;
  const token = cookie.slice(AUTH_COOKIE.length + 1);
  try {
    return readWalletSessionToken(decodeURIComponent(token), sessionSecret());
  } catch {
    return null;
  }
}

function setSessionCookie(res: import('express').Response, token: string | null): void {
  if (!token) {
    res.setHeader('Set-Cookie', `${AUTH_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
    return;
  }
  res.setHeader('Set-Cookie', `${AUTH_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200`);
}

function expectedAddressPrefix(network: WalletNetwork): number | null {
  const raw = network === 'mainnet'
    ? process.env.ZEROCHAIN_MAINNET_PUBKEY_HASH_PREFIX
    : process.env.ZEROCHAIN_TESTNET_PUBKEY_HASH_PREFIX;
  if (!raw || !/^(?:0x)?[0-9a-fA-F]{1,4}$/.test(raw.trim())) return null;
  return Number.parseInt(raw.trim().replace(/^0x/i, ''), 16);
}

function requestHasAllowedOrigin(req: Request): boolean {
  return req.get('origin') === appOrigin();
}

// One-time server challenge for Challenge–Response Authentication.
paidVidzRouter.post('/auth/challenge', async (req, res) => {
  if (!requestHasAllowedOrigin(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  const address = clean(req.body?.address, 128);
  const network = clean(req.body?.network, 16) as WalletNetwork;
  const configuredNetwork = process.env.ZEROCHAIN_NETWORK === 'testnet' ? 'testnet' : 'mainnet';
  if (!address || address.length !== 35 || !/^[A-Za-z0-9]+$/.test(address)) {
    return res.status(400).json({ error: 'invalid_wallet_address' });
  }
  if (network !== configuredNetwork) return res.status(400).json({ error: 'wallet_network_mismatch' });
  if (sessionSecret().length < 32 || expectedAddressPrefix(network) === null) {
    return res.status(503).json({ error: 'wallet_auth_not_configured' });
  }

  const now = Date.now();
  const id = randomUUID();
  const nonce = createChallengeNonce();
  const expiresAt = now + AUTH_CHALLENGE_TTL_MS;
  const challenge = [
    'AltynZ Wallet Authentication',
    'Purpose: Sign in to the PaidVidz advertiser cabinet',
    `Origin: ${appOrigin()}`,
    `Address: ${address}`,
    'Chain: ZeroChain',
    `Network: ${network}`,
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(now).toISOString()}`,
    `Expires At: ${new Date(expiresAt).toISOString()}`,
  ].join('\\n');

  try {
    await ensureAuthTable();
    await db.execute({
      sql: `DELETE FROM paidvidz_auth_challenges WHERE expires_at < ? OR consumed_at < ?`,
      args: [now, now - 24 * 60 * 60 * 1000],
    });
    await db.execute({
      sql: `INSERT INTO paidvidz_auth_challenges
        (id, challenge, address, network, expires_at, consumed_at, created_at)
        VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      args: [id, challenge, address, network, expiresAt, now],
    });
    return res.status(201).json({ challengeId: id, challenge, expiresAt });
  } catch (error) {
    console.error('[paidvidz auth challenge] failed:', error);
    return res.status(503).json({ error: 'wallet_auth_storage_unavailable' });
  }
});

paidVidzRouter.post('/auth/verify', async (req, res) => {
  if (!requestHasAllowedOrigin(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  const challengeId = clean(req.body?.challengeId, 64);
  const address = clean(req.body?.address, 128);
  const publicKey = clean(req.body?.publicKey, 128);
  const signature = clean(req.body?.signature, 256);
  if (!challengeId || !address || !publicKey || !signature) {
    return res.status(400).json({ error: 'wallet_proof_required' });
  }

  try {
    await ensureAuthTable();
    const result = await db.execute({
      sql: `SELECT challenge, address, network, expires_at, consumed_at
        FROM paidvidz_auth_challenges WHERE id = ? LIMIT 1`,
      args: [challengeId],
    });
    if (!result.rows.length) return res.status(401).json({ error: 'challenge_not_found' });
    const row = result.rows[0] as Record<string, unknown>;
    const challenge = String(row.challenge);
    const expectedAddress = String(row.address);
    const network = String(row.network) as WalletNetwork;
    const expiresAt = Number(row.expires_at);
    const now = Date.now();
    if (row.consumed_at !== null || !Number.isFinite(expiresAt) || expiresAt <= now) {
      return res.status(401).json({ error: 'challenge_expired_or_used' });
    }
    if (address !== expectedAddress) return res.status(401).json({ error: 'wallet_address_mismatch' });
    const prefix = expectedAddressPrefix(network);
    if (prefix === null) return res.status(503).json({ error: 'wallet_auth_not_configured' });

    const valid = verifyWalletChallengeProof({
      challenge, address, network, publicKeyHex: publicKey, signatureHex: signature,
      expectedPubKeyHashPrefix: prefix,
    });
    if (!valid) return res.status(401).json({ error: 'wallet_signature_invalid' });

    // Consume the nonce atomically so concurrent/replayed requests cannot create sessions.
    const consumed = await db.execute({
      sql: `UPDATE paidvidz_auth_challenges SET consumed_at = ?
        WHERE id = ? AND consumed_at IS NULL AND expires_at > ?`,
      args: [now, challengeId, now],
    });
    if (Number(consumed.rowsAffected) !== 1) return res.status(401).json({ error: 'challenge_expired_or_used' });

    const token = createWalletSessionToken(address, network, sessionSecret(), now);
    setSessionCookie(res, token);
    return res.json({ authenticated: true, address, network, expiresIn: 43200 });
  } catch (error) {
    console.error('[paidvidz auth verify] failed:', error);
    return res.status(503).json({ error: 'wallet_auth_storage_unavailable' });
  }
});

paidVidzRouter.get('/auth/session', (req, res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ authenticated: false });
  return res.json({ authenticated: true, address: session.address, network: session.network });
});

paidVidzRouter.post('/auth/logout', (req, res) => {
  if (!requestHasAllowedOrigin(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  setSessionCookie(res, null);
  return res.json({ authenticated: false });
});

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

// Order ownership is derived exclusively from the verified HttpOnly wallet session.
paidVidzRouter.get('/orders', async (req, res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error: 'wallet_auth_required' });
  const address = session.address;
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
  if (!requestHasAllowedOrigin(req)) return res.status(403).json({ error: 'origin_not_allowed' });
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error: 'wallet_auth_required' });
  const address = session.address;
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
