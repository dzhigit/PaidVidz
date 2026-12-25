import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createClient } from '@libsql/client';
import { hmac } from '@noble/hashes/hmac';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { sha256 } from '@noble/hashes/sha256';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import * as secp from '@noble/secp256k1';
import { Router, type Request, type Response } from 'express';

secp.etc.hmacSha256Sync = (key, ...msgs) => hmac(sha256, key, concatBytes(...msgs));

export const paidVidzAuthRouter = Router();
export const paidVidzRouter = Router();

const APP_ORIGIN = process.env.PAIDVIDZ_APP_ORIGIN || 'https://paid-vidz.vercel.app';
const SESSION_COOKIE = 'paidvidz_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const SESSION_RENEWAL_INTERVAL_SECONDS = 24 * 60 * 60;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;
const IMPRESSION_PLANS = new Set([1000, 2500, 5000, 10000]);
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const VERSION_MAINNET = 0x1cb8;
const VERSION_TESTNET = 0x2098;

type DatabaseClient = ReturnType<typeof createClient>;

let database: DatabaseClient | null = null;
let schemaReady: Promise<void> | null = null;
let adsSchemaReady: Promise<void> | null = null;

function getDatabase(): DatabaseClient | null {
  const url = process.env.TURSO_URL || process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) return null;
  if (!database) {
    database = createClient({ url, authToken });
  }
  return database;
}

async function ensureSchema(db: DatabaseClient): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(`CREATE TABLE IF NOT EXISTS paidvidz_auth_challenges (
        nonce_hash TEXT PRIMARY KEY,
        address TEXT NOT NULL,
        chain TEXT NOT NULL DEFAULT 'ZeroChain',
        network TEXT NOT NULL,
        audience TEXT NOT NULL,
        origin TEXT NOT NULL,
        issued_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS paidvidz_order_events (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        advertiser_user_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        actor_type TEXT NOT NULL,
        actor_id TEXT,
        details_json TEXT,
        created_at INTEGER NOT NULL
      )`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_paidvidz_order_events_order
        ON paidvidz_order_events (order_id, created_at DESC)`);
      // Upgrade tables created by the original ZeroChain-only implementation.
      const columns = await db.execute('PRAGMA table_info(paidvidz_auth_challenges)');
      if (!columns.rows.some((row: unknown) => String((row as Record<string, unknown>).name) === 'chain')) {
        try {
          await db.execute("ALTER TABLE paidvidz_auth_challenges ADD COLUMN chain TEXT NOT NULL DEFAULT 'ZeroChain'");
        } catch (error) {
          // Another serverless instance may have applied the same migration concurrently.
          const refreshed = await db.execute('PRAGMA table_info(paidvidz_auth_challenges)');
          if (!refreshed.rows.some((row: unknown) => String((row as Record<string, unknown>).name) === 'chain')) {
            throw error;
          }
        }
      }
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

async function ensureAdsSchema(db: DatabaseClient): Promise<void> {
  if (!adsSchemaReady) {
    adsSchemaReady = (async () => {
      await ensureSchema(db);
      // Match the canonical shared ZeroMiner Turso schema. IF NOT EXISTS keeps
      // existing campaigns, orders, payments, and impressions untouched.
      await db.execute(`CREATE TABLE IF NOT EXISTS ad_videos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        video_url TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'youtube',
        provider_video_id TEXT,
        author_user_id TEXT NOT NULL,
        author_name TEXT,
        advertiser_user_id TEXT,
        placement TEXT NOT NULL DEFAULT 'runner_top',
        status TEXT NOT NULL DEFAULT 'draft',
        duration_seconds INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_ad_videos_status_placement
        ON ad_videos (status, placement, created_at DESC)`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ad_orders (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES ad_videos(id),
        advertiser_user_id TEXT NOT NULL,
        impressions_ordered INTEGER NOT NULL CHECK (impressions_ordered > 0),
        impressions_served INTEGER NOT NULL DEFAULT 0 CHECK (impressions_served >= 0),
        starts_at INTEGER,
        ends_at INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_ad_orders_video_status
        ON ad_orders (video_id, status)`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ad_order_details (
        order_id TEXT PRIMARY KEY REFERENCES ad_orders(id),
        payment_method TEXT NOT NULL DEFAULT 'coins',
        currency TEXT NOT NULL DEFAULT 'coins',
        price_minor INTEGER NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'pending',
        idempotency_key TEXT UNIQUE,
        payment_ref TEXT,
        paid_at INTEGER,
        created_at INTEGER NOT NULL
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ad_impressions (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES ad_orders(id),
        video_id TEXT NOT NULL REFERENCES ad_videos(id),
        viewer_user_id TEXT,
        impression_key TEXT NOT NULL UNIQUE,
        viewed_at INTEGER NOT NULL
      )`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_ad_impressions_order_viewed
        ON ad_impressions (order_id, viewed_at DESC)`);
    })().catch((error) => {
      adsSchemaReady = null;
      throw error;
    });
  }
  await adsSchemaReady;
}

function clean(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTrustedPaidVidzOrigin(
  origin: string,
  primaryOrigin = APP_ORIGIN,
  additionalOrigins: string[] = [],
): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.origin !== origin) return false;
    return origin === primaryOrigin || additionalOrigins.includes(origin);
  } catch {
    return false;
  }
}

function configuredOrigins(...values: Array<string | undefined>): string[] {
  return values.flatMap((value) => (value || '').split(/[;,\n]/))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isAllowedAppOrigin(origin: string): boolean {
  return isTrustedPaidVidzOrigin(
    origin,
    APP_ORIGIN,
    configuredOrigins(
      process.env.PAIDVIDZ_ALLOWED_APP_ORIGINS,
      process.env.PAIDVIDZ_PREVIEW_APP_ORIGINS,
    ),
  );
}

function exactAppOrigin(req: Request, res: Response): boolean {
  if (!isAllowedAppOrigin(req.get('origin') || '')) {
    res.status(403).json({ error: 'untrusted_origin' });
    return false;
  }
  return true;
}

function base58Encode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) + BigInt(byte);
  let output = '';
  while (value > 0n) {
    output = BASE58_ALPHABET[Number(value % 58n)] + output;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    output = `1${output}`;
  }
  return output;
}

export function pubkeyToAddress(pubkey: Uint8Array, network: 'mainnet' | 'testnet'): string {
  if (pubkey.length !== 33 && pubkey.length !== 65) throw new Error('invalid_public_key');
  const version = network === 'mainnet' ? VERSION_MAINNET : VERSION_TESTNET;
  const versionBytes = Uint8Array.of((version >>> 8) & 0xff, version & 0xff);
  const payload = concatBytes(versionBytes, ripemd160(sha256(pubkey)));
  const checksum = sha256(sha256(payload)).slice(0, 4);
  return base58Encode(concatBytes(payload, checksum));
}

export function buildChallengeMessage(challenge: {
  audience: string;
  origin: string;
  chain: string;
  network: string;
  address: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}): string {
  return [
    'ALTYNZ_WALLET_AUTH/v1',
    `audience:${challenge.audience}`,
    `origin:${challenge.origin}`,
    `chain:${challenge.chain}`,
    `network:${challenge.network}`,
    `address:${challenge.address}`,
    `nonce:${challenge.nonce}`,
    `issuedAt:${Math.floor(challenge.issuedAt)}`,
    `expiresAt:${Math.floor(challenge.expiresAt)}`,
  ].join('\n');
}

export function verifyWalletChallengeSignature(
  message: string,
  signature: string,
  pubkeyHex: string,
  address: string,
  network: 'mainnet' | 'testnet',
): boolean {
  try {
    if (!/^[0-9a-f]{128}$/i.test(signature)
      || !/^(?:[0-9a-f]{66}|[0-9a-f]{130})$/i.test(pubkeyHex)) return false;
    const pubkey = hexToBytes(pubkeyHex);
    if (pubkeyToAddress(pubkey, network) !== address) return false;
    return secp.verify(signature, sha256(utf8ToBytes(message)), pubkey);
  } catch {
    return false;
  }
}

export interface WalletAuthChainAdapter {
  chain: string;
  supportsNetwork: (network: string) => boolean;
  isValidAddress: (address: string, network: string) => boolean;
  verifySignature: (message: string, signature: string, publicKey: string, address: string, network: string) => boolean;
}

const walletAuthAdapters = new Map<string, WalletAuthChainAdapter>();

const zeroChainAuthAdapter: WalletAuthChainAdapter = {
  chain: 'ZeroChain',
  supportsNetwork: (network) => network === 'mainnet' || network === 'testnet',
  isValidAddress: (address, network) => address.length === 35
    && (network === 'mainnet' || network === 'testnet'),
  verifySignature: (message, signature, publicKey, address, network) =>
    (network === 'mainnet' || network === 'testnet')
      && verifyWalletChallengeSignature(message, signature, publicKey, address, network),
};

walletAuthAdapters.set(zeroChainAuthAdapter.chain, zeroChainAuthAdapter);

/** Register a chain verifier without changing the ZeroChain authentication path. */
export function registerWalletAuthChainAdapter(adapter: WalletAuthChainAdapter): void {
  if (!/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(adapter.chain) || adapter.chain === 'ZeroChain') {
    throw new Error('invalid_or_reserved_auth_chain');
  }
  if (walletAuthAdapters.has(adapter.chain)) throw new Error('wallet_auth_adapter_already_registered');
  walletAuthAdapters.set(adapter.chain, adapter);
}

export function verifyWalletChallengeWithAdapter(
  chain: string,
  message: string,
  signature: string,
  publicKey: string,
  address: string,
  network: string,
): boolean {
  const adapter = walletAuthAdapters.get(chain);
  if (!adapter || !adapter.supportsNetwork(network) || !adapter.isValidAddress(address, network)) return false;
  try {
    return adapter.verifySignature(message, signature, publicKey, address, network);
  } catch {
    return false;
  }
}

function parseCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

type AuthSession = { address: string; chain: string; network: string; iat: number; exp: number };

export function shouldRenewPaidVidzSession(
  session: Pick<AuthSession, 'iat'>,
  now = Date.now(),
): boolean {
  return now - session.iat >= SESSION_RENEWAL_INTERVAL_SECONDS * 1000;
}

function sessionSecret(): string | null {
  const secret = process.env.PAIDVIDZ_SESSION_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}

function createSessionToken(address: string, chain: string, network: string, now: number): string {
  const secret = sessionSecret();
  if (!secret) throw new Error('session_secret_not_configured');
  const payload = Buffer.from(JSON.stringify({
    address,
    chain,
    network,
    iat: now,
    exp: now + SESSION_TTL_SECONDS * 1000,
  })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function readSession(req: Request): AuthSession | null {
  const token = parseCookie(req, SESSION_COOKIE);
  const secret = sessionSecret();
  if (!token || !secret) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    const chain = typeof decoded.chain === 'string' ? decoded.chain : 'ZeroChain';
    const network = typeof decoded.network === 'string' ? decoded.network : '';
    const issuedAt = decoded.iat;
    const expiresAt = decoded.exp;
    const adapter = walletAuthAdapters.get(chain);
    if (typeof decoded.address !== 'string' || !adapter
      || !adapter.supportsNetwork(network) || !adapter.isValidAddress(decoded.address, network)
      || typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt)
      || issuedAt > Date.now() + CLOCK_SKEW_MS
      || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)
      || expiresAt <= Date.now() || expiresAt <= issuedAt
      || expiresAt - issuedAt > SESSION_TTL_SECONDS * 1000) return null;
    return { address: decoded.address, chain, network, iat: issuedAt, exp: expiresAt };
  } catch {
    return null;
  }
}

function requireSession(req: Request, res: Response): AuthSession | null {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: 'authentication_required' });
    return null;
  }
  // Renew only after a valid authenticated API request, at most once per 24 hours.
  if (shouldRenewPaidVidzSession(session)) {
    const now = Date.now();
    setSessionCookie(res, createSessionToken(session.address, session.chain, session.network, now));
  }
  return session;
}

export function moderatorWalletAllowed(
  session: Pick<AuthSession, 'address' | 'chain' | 'network'>,
  configured = process.env.PAIDVIDZ_MODERATOR_WALLETS || '',
): boolean {
  const identity = `${session.chain}:${session.network}:${session.address}`;
  return configured.split(/[;,\n]/).map((entry) => entry.trim()).filter(Boolean).includes(identity);
}

function requireModerator(req: Request, res: Response): AuthSession | null {
  const session = requireSession(req, res);
  if (!session) return null;
  if (!moderatorWalletAllowed(session)) {
    res.status(403).json({ error: 'moderator_access_required' });
    return null;
  }
  return session;
}

function setSessionCookie(res: Response, token: string): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}`);
}

function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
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

function youtubeId(value: string): string | null {
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return null;
    const fromQuery = url.searchParams.get('v');
    if (fromQuery && /^[A-Za-z0-9_-]{11}$/.test(fromQuery)) return fromQuery;
    const match = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/);
    if (match) return match[1];
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) return id;
    }
  } catch {
    return null;
  }
  return null;
}

paidVidzAuthRouter.post('/challenge', async (req, res) => {
  if (!exactAppOrigin(req, res)) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });
  if (!sessionSecret()) return res.status(503).json({ error: 'session_secret_not_configured' });

  const address = clean(req.body?.address, 256);
  const chain = clean(req.body?.chain, 64) || 'ZeroChain';
  const network = clean(req.body?.network, 64);
  const adapter = walletAuthAdapters.get(chain);
  if (!adapter) return res.status(400).json({ error: 'unsupported_wallet_chain' });
  if (!adapter.supportsNetwork(network) || !adapter.isValidAddress(address, network)) {
    return res.status(400).json({ error: 'invalid_wallet_session' });
  }

  const now = Date.now();
  const expiresAt = now + CHALLENGE_TTL_MS;
  const nonce = randomBytes(32).toString('base64url');
  const nonceHash = createHash('sha256').update(nonce).digest('hex');
  const challengeBase = {
    audience: 'PaidVidz',
    origin: req.get('origin') || APP_ORIGIN,
    chain,
    network,
    address,
    nonce,
    issuedAt: now,
    expiresAt,
  };
  const challenge = { ...challengeBase, message: buildChallengeMessage(challengeBase) };

  try {
    await ensureSchema(db);
    await db.execute({
      sql: `INSERT INTO paidvidz_auth_challenges
        (nonce_hash, address, chain, network, audience, origin, issued_at, expires_at, consumed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      args: [nonceHash, address, chain, network, challenge.audience, challenge.origin, now, expiresAt],
    });
    return res.status(201).json({ challenge });
  } catch (error) {
    console.error('[paidvidz auth challenge] failed:', error);
    return res.status(503).json({ error: 'auth_storage_unavailable' });
  }
});

paidVidzAuthRouter.post('/verify', async (req, res) => {
  if (!exactAppOrigin(req, res)) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });
  if (!sessionSecret()) return res.status(503).json({ error: 'session_secret_not_configured' });

  const body = req.body;
  if (!isRecord(body) || !isRecord(body.challenge)) return res.status(400).json({ error: 'invalid_verification_payload' });
  const challenge = body.challenge;
  const address = clean(challenge.address, 256);
  const chain = clean(challenge.chain, 64) || 'ZeroChain';
  const network = clean(challenge.network, 64);
  const adapter = walletAuthAdapters.get(chain);
  const audience = clean(challenge.audience, 64);
  const origin = clean(challenge.origin, 256);
  const nonce = clean(challenge.nonce, 128);
  const issuedAt = Number(challenge.issuedAt);
  const expiresAt = Number(challenge.expiresAt);
  const signature = clean(body.signature, 2048);
  const publicKey = clean(body.publicKey ?? body.pubkey, 1024);

  if (!adapter || !adapter.supportsNetwork(network) || !adapter.isValidAddress(address, network)
    || audience !== 'PaidVidz' || origin !== (req.get('origin') || '') || !isAllowedAppOrigin(origin)
    || !/^[A-Za-z0-9_-]{43}$/.test(nonce)
    || typeof challenge.issuedAt !== 'number' || typeof challenge.expiresAt !== 'number'
    || !Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt)
    || expiresAt <= Date.now() || issuedAt > Date.now() + CLOCK_SKEW_MS
    || expiresAt <= issuedAt || expiresAt - issuedAt > CHALLENGE_TTL_MS
    || !signature || !publicKey) {
    return res.status(400).json({ error: 'invalid_or_expired_challenge' });
  }

  const canonical = buildChallengeMessage({
    audience,
    origin,
    chain,
    network,
    address,
    nonce,
    issuedAt,
    expiresAt,
  });
  if (challenge.message !== canonical) return res.status(400).json({ error: 'challenge_message_mismatch' });

  if (!verifyWalletChallengeWithAdapter(chain, canonical, signature, publicKey, address, network)) {
    return res.status(403).json({ error: 'invalid_wallet_signature_or_address' });
  }

  const nonceHash = createHash('sha256').update(nonce).digest('hex');
  const now = Date.now();
  let tx: Awaited<ReturnType<DatabaseClient['transaction']>> | null = null;
  try {
    tx = await db.transaction('write');
    const stored = await tx.execute({
      sql: `SELECT address, chain, network, audience, origin, issued_at, expires_at, consumed_at
        FROM paidvidz_auth_challenges WHERE nonce_hash = ? LIMIT 1`,
      args: [nonceHash],
    });
    if (!stored.rows.length) {
      await tx.rollback();
      return res.status(409).json({ error: 'challenge_not_found_or_already_used' });
    }
    const row = stored.rows[0] as Record<string, unknown>;
    if (row.consumed_at !== null
      || String(row.address) !== address
      || String(row.chain ?? 'ZeroChain') !== chain
      || String(row.network) !== network
      || String(row.audience) !== audience
      || String(row.origin) !== origin
      || Number(row.issued_at) !== issuedAt
      || Number(row.expires_at) !== expiresAt
      || Number(row.expires_at) <= now) {
      await tx.rollback();
      return res.status(409).json({ error: 'challenge_not_found_or_already_used' });
    }

    const consumed = await tx.execute({
      sql: `UPDATE paidvidz_auth_challenges SET consumed_at = ?
        WHERE nonce_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
      args: [now, nonceHash, now],
    });
    if (consumed.rowsAffected !== 1) {
      await tx.rollback();
      return res.status(409).json({ error: 'challenge_already_used' });
    }
    await tx.commit();
  } catch (error) {
    if (tx) { try { await tx.rollback(); } catch { /* transaction already closed */ } }
    console.error('[paidvidz auth verify] failed:', error);
    return res.status(503).json({ error: 'auth_storage_unavailable' });
  }

  try {
    const token = createSessionToken(address, chain, network, now);
    setSessionCookie(res, token);
    return res.json({ session: { address, network, chain } });
  } catch (error) {
    console.error('[paidvidz auth session] failed:', error);
    return res.status(503).json({ error: 'session_secret_not_configured' });
  }
});

paidVidzAuthRouter.get('/session', (req, res) => {
  const session = readSession(req);
  return res.json({ session: session ? { address: session.address, network: session.network, chain: session.chain } : null });
});

paidVidzAuthRouter.post('/logout', (req, res) => {
  if (!exactAppOrigin(req, res)) return;
  clearSessionCookie(res);
  return res.json({ ok: true });
});

paidVidzRouter.get('/moderation/session', (req, res) => {
  const session = readSession(req);
  if (!session || !moderatorWalletAllowed(session)) return res.json({ moderator: false });
  return res.json({ moderator: true, identity: { address: session.address, chain: session.chain, network: session.network } });
});

paidVidzRouter.get('/moderation/queue', async (req, res) => {
  const moderator = requireModerator(req, res);
  if (!moderator) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });
  try {
    await ensureAdsSchema(db);
    const result = await db.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.status AS video_status, v.created_at, v.author_name,
          o.id, o.advertiser_user_id, o.impressions_ordered, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v
        INNER JOIN ad_orders o ON o.video_id = v.id
        LEFT JOIN ad_order_details d ON d.order_id = o.id
        WHERE v.status = 'pending_review' AND o.status = 'pending_review'
        ORDER BY o.created_at ASC LIMIT 100`,
    });
    return res.json({
      campaigns: result.rows.map((row: unknown) => {
        const item = row as Record<string, unknown>;
        return {
          orderId: String(item.id),
          videoId: String(item.video_id),
          title: String(item.title),
          videoUrl: String(item.video_url),
          providerVideoId: String(item.provider_video_id ?? ''),
          advertiserAddress: String(item.advertiser_user_id),
          advertiserLabel: String(item.author_name),
          impressionsOrdered: Number(item.impressions_ordered),
          priceMinor: Number(item.price_minor),
          currency: String(item.currency),
          paymentStatus: String(item.payment_status),
          submittedAt: Number(item.created_at),
        };
      }),
    });
  } catch (error) {
    console.error('[paidvidz moderation queue] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});

paidVidzRouter.post('/moderation/orders/:orderId/review', async (req, res) => {
  if (!exactAppOrigin(req, res)) return;
  const moderator = requireModerator(req, res);
  if (!moderator) return;
  const decision = clean(req.body?.decision, 16);
  const reason = clean(req.body?.reason, 500);
  if (decision !== 'approve' && decision !== 'reject') {
    return res.status(400).json({ error: 'moderation_decision_invalid' });
  }
  if (decision === 'reject' && !reason) {
    return res.status(400).json({ error: 'rejection_reason_required' });
  }
  const orderId = clean(req.params.orderId, 128);
  if (!orderId) return res.status(400).json({ error: 'invalid_order_id' });
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });

  let tx: Awaited<ReturnType<DatabaseClient['transaction']>> | null = null;
  try {
    await ensureAdsSchema(db);
    tx = await db.transaction('write');
    const current = await tx.execute({
      sql: `SELECT v.id AS video_id, v.status AS video_status, o.status AS order_status,
          o.advertiser_user_id
        FROM ad_videos v INNER JOIN ad_orders o ON o.video_id = v.id
        WHERE o.id = ? LIMIT 1`,
      args: [orderId],
    });
    if (!current.rows.length) {
      await tx.rollback();
      return res.status(404).json({ error: 'order_not_found' });
    }
    const row = current.rows[0] as Record<string, unknown>;
    if (String(row.video_status) !== 'pending_review' || String(row.order_status) !== 'pending_review') {
      await tx.rollback();
      return res.status(409).json({ error: 'campaign_not_pending_review' });
    }

    const now = Date.now();
    const approved = decision === 'approve';
    const videoStatus = approved ? 'active' : 'rejected';
    const orderStatus = approved ? 'pending_payment' : 'rejected';
    const actorId = `${moderator.chain}:${moderator.address}`;
    await tx.execute({
      sql: `UPDATE ad_videos SET status = ?, updated_at = ?
        WHERE id = ? AND status = 'pending_review'`,
      args: [videoStatus, now, String(row.video_id)],
    });
    await tx.execute({
      sql: `UPDATE ad_orders SET status = ?, updated_at = ?
        WHERE id = ? AND status = 'pending_review'`,
      args: [orderStatus, now, orderId],
    });
    await tx.execute({
      sql: `INSERT INTO paidvidz_order_events
        (id, order_id, advertiser_user_id, event_type, from_status, to_status,
         actor_type, actor_id, details_json, created_at)
        VALUES (?, ?, ?, ?, 'pending_review', ?, 'moderator', ?, ?, ?)`,
      args: [
        randomBytes(16).toString('hex'),
        orderId,
        String(row.advertiser_user_id),
        approved ? 'campaign.moderation.approved' : 'campaign.moderation.rejected',
        orderStatus,
        actorId,
        JSON.stringify({ decision, reason: reason || null, videoStatus }),
        now,
      ],
    });
    await tx.commit();
    return res.json({ ok: true, orderId, videoStatus, orderStatus });
  } catch (error) {
    if (tx) { try { await tx.rollback(); } catch { /* transaction already closed */ } }
    console.error('[paidvidz moderation review] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});

paidVidzRouter.get('/orders/:orderId', async (req, res) => {
  const session = requireSession(req, res);
  if (!session) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });
  const orderId = clean(req.params.orderId, 128);
  if (!orderId) return res.status(400).json({ error: 'invalid_order_id' });

  try {
    await ensureAdsSchema(db);
    const result = await db.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.placement, v.status AS video_status, v.created_at,
          o.id, o.impressions_ordered, o.impressions_served, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v
        INNER JOIN ad_orders o ON o.video_id = v.id
        LEFT JOIN ad_order_details d ON d.order_id = o.id
        WHERE o.id = ? AND o.advertiser_user_id = ? LIMIT 1`,
      args: [orderId, session.address],
    });
    if (!result.rows.length) return res.status(404).json({ error: 'order_not_found' });

    const events = await db.execute({
      sql: `SELECT event_type, from_status, to_status, actor_type, details_json, created_at
        FROM paidvidz_order_events
        WHERE order_id = ? AND advertiser_user_id = ?
        ORDER BY created_at ASC LIMIT 100`,
      args: [orderId, session.address],
    });
    return res.json({
      order: orderDto(result.rows[0] as Record<string, unknown>),
      events: events.rows.map((row: unknown) => {
        const event = row as Record<string, unknown>;
        let details: Record<string, unknown> = {};
        if (typeof event.details_json === 'string') {
          try {
            const parsed: unknown = JSON.parse(event.details_json);
            if (isRecord(parsed)) details = parsed;
          } catch { /* Ignore malformed legacy event metadata. */ }
        }
        return {
          type: String(event.event_type),
          fromStatus: event.from_status === null ? null : String(event.from_status),
          toStatus: event.to_status === null ? null : String(event.to_status),
          actor: String(event.actor_type),
          reason: typeof details.reason === 'string' ? details.reason : null,
          createdAt: Number(event.created_at),
        };
      }),
    });
  } catch (error) {
    console.error('[paidvidz order detail] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});

paidVidzRouter.get('/orders', async (req, res) => {
  const session = requireSession(req, res);
  if (!session) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });
  try {
    await ensureAdsSchema(db);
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
      args: [session.address],
    });
    return res.json({ orders: result.rows.map((row: unknown) => orderDto(row as Record<string, unknown>)) });
  } catch (error) {
    console.error('[paidvidz orders] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});

paidVidzRouter.post('/orders', async (req, res) => {
  if (!exactAppOrigin(req, res)) return;
  const session = requireSession(req, res);
  if (!session) return;
  const db = getDatabase();
  if (!db) return res.status(503).json({ error: 'shared_turso_not_configured' });

  const title = clean(req.body?.title, 80);
  const videoUrl = clean(req.body?.videoUrl, 500);
  const impressions = Number(req.body?.impressions);
  const idempotencyKey = clean(req.body?.idempotencyKey, 128);
  const videoId = youtubeId(videoUrl);
  const pricePerThousandUsdCents = Number(process.env.PAIDVIDZ_PRICE_PER_1000_IMPRESSIONS_USD_CENTS);
  const currency = clean(process.env.PAIDVIDZ_PAYMENT_CURRENCY, 16);

  if (!title) return res.status(400).json({ error: 'title_required' });
  if (!videoId) return res.status(400).json({ error: 'valid_youtube_url_required' });
  if (!IMPRESSION_PLANS.has(impressions)) return res.status(400).json({ error: 'unsupported_impression_plan' });
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ error: 'valid_idempotency_key_required' });
  if (!Number.isSafeInteger(pricePerThousandUsdCents) || pricePerThousandUsdCents <= 0 || !currency) {
    return res.status(503).json({ error: 'advertising_price_not_configured' });
  }

  const priceMinor = (impressions * pricePerThousandUsdCents) / 1000;
  if (!Number.isSafeInteger(priceMinor)) return res.status(400).json({ error: 'price_overflow' });

  const now = Date.now();
  const videoRecordId = randomBytes(16).toString('hex');
  const orderId = randomBytes(16).toString('hex');
  let tx: Awaited<ReturnType<DatabaseClient['transaction']>> | null = null;
  try {
    await ensureAdsSchema(db);
    tx = await db.transaction('write');
    const existing = await tx.execute({
      sql: `SELECT v.id AS video_id, v.title, v.video_url, v.provider_video_id,
          v.placement, v.status AS video_status, v.created_at,
          o.id, o.advertiser_user_id, o.impressions_ordered, o.impressions_served, o.status AS order_status,
          d.payment_status, d.price_minor, d.currency
        FROM ad_videos v INNER JOIN ad_orders o ON o.video_id = v.id
        INNER JOIN ad_order_details d ON d.order_id = o.id
        WHERE d.idempotency_key = ? LIMIT 1`,
      args: [idempotencyKey],
    });
    if (existing.rows.length) {
      const row = existing.rows[0] as Record<string, unknown>;
      await tx.commit();
      if (String(row.advertiser_user_id) !== session.address) return res.status(409).json({ error: 'idempotency_key_already_used' });
      return res.json({ order: orderDto(row), reused: true });
    }

    await tx.execute({
      sql: `INSERT INTO ad_videos
        (id, title, video_url, provider, provider_video_id, author_user_id,
         author_name, advertiser_user_id, placement, status, created_at, updated_at)
        VALUES (?, ?, ?, 'youtube', ?, ?, ?, ?, 'runner_top', 'pending_review', ?, ?)`,
      args: [videoRecordId, title, `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoId}&playsinline=1&rel=0`,
        videoId, session.address, session.address.slice(0, 8) + '…' + session.address.slice(-6), session.address, now, now],
    });
    await tx.execute({
      sql: `INSERT INTO ad_orders
        (id, video_id, advertiser_user_id, impressions_ordered, impressions_served,
         starts_at, ends_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, NULL, NULL, 'pending_review', ?, ?)`,
      args: [orderId, videoRecordId, session.address, impressions, now, now],
    });
    await tx.execute({
      sql: `INSERT INTO ad_order_details
        (order_id, payment_method, currency, price_minor, payment_status,
         idempotency_key, payment_ref, paid_at, created_at)
        VALUES (?, 'zerochain', ?, ?, 'pending', ?, NULL, NULL, ?)`,
      args: [orderId, currency, priceMinor, idempotencyKey, now],
    });
    await tx.execute({
      sql: `INSERT INTO paidvidz_order_events
        (id, order_id, advertiser_user_id, event_type, from_status, to_status,
         actor_type, actor_id, details_json, created_at)
        VALUES (?, ?, ?, 'campaign.submitted', NULL, 'pending_review',
         'advertiser', ?, ?, ?)`,
      args: [randomBytes(16).toString('hex'), orderId, session.address, session.address,
        JSON.stringify({ impressionsOrdered: impressions, priceMinor, currency }), now],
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
    if (tx) { try { await tx.rollback(); } catch { /* transaction already closed */ } }
    console.error('[paidvidz create order] failed:', error);
    return res.status(503).json({ error: 'shared_ads_storage_unavailable' });
  }
});
