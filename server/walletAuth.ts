import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from 'node:crypto';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SECP256K1_SPKI_PREFIX = Buffer.from('3036301006072a8648ce3d020106052b8104000a032200', 'hex');

export type WalletNetwork = 'mainnet' | 'testnet';

export interface WalletSessionClaims {
  address: string;
  network: WalletNetwork;
  exp: number;
}

function sha256(value: Buffer): Buffer {
  return createHash('sha256').update(value).digest();
}

function hash160(value: Buffer): Buffer {
  return createHash('ripemd160').update(sha256(value)).digest();
}

function decodeBase58Check(value: string): Buffer | null {
  if (!value || value.length > 64) return null;
  let number = 0n;
  for (const char of value) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    number = number * 58n + BigInt(digit);
  }
  let hex = number.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let decoded = number === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  let leadingZeroes = 0;
  while (leadingZeroes < value.length && value[leadingZeroes] === '1') leadingZeroes += 1;
  if (leadingZeroes) decoded = Buffer.concat([Buffer.alloc(leadingZeroes), decoded]);
  if (decoded.length !== 26) return null;
  const payload = decoded.subarray(0, 22);
  const checksum = decoded.subarray(22);
  if (!timingSafeEqual(sha256(sha256(payload)).subarray(0, 4), checksum)) return null;
  return payload;
}

export function verifyWalletChallengeProof(input: {
  challenge: string;
  address: string;
  network: WalletNetwork;
  publicKeyHex: string;
  signatureHex: string;
  expectedPubKeyHashPrefix: number;
}): boolean {
  const { challenge, address, network, publicKeyHex, signatureHex, expectedPubKeyHashPrefix } = input;
  if (!challenge || challenge.length > 4096 || !address || !['mainnet', 'testnet'].includes(network)) return false;
  if (!Number.isInteger(expectedPubKeyHashPrefix) || expectedPubKeyHashPrefix < 0 || expectedPubKeyHashPrefix > 65535) return false;
  if (!/^(02|03)[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
  if (!/^(?:[0-9a-fA-F]{2}){8,72}$/.test(signatureHex)) return false;

  try {
    const publicKeyBytes = Buffer.from(publicKeyHex, 'hex');
    const payload = decodeBase58Check(address);
    if (!payload || payload.readUInt16BE(0) !== expectedPubKeyHashPrefix) return false;
    if (!timingSafeEqual(payload.subarray(2), hash160(publicKeyBytes))) return false;

    const publicKey = createPublicKey({
      key: Buffer.concat([SECP256K1_SPKI_PREFIX, publicKeyBytes]),
      format: 'der',
      type: 'spki',
    });
    return verify('sha256', Buffer.from(challenge, 'utf8'), publicKey, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

export function createWalletSessionToken(
  address: string,
  network: WalletNetwork,
  secret: string,
  now = Date.now(),
  ttlSeconds = 60 * 60 * 12,
): string {
  if (secret.length < 32) throw new Error('PAIDVIDZ_SESSION_SECRET must contain at least 32 characters');
  const payload: WalletSessionClaims = {
    address,
    network,
    exp: Math.floor(now / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
  return encoded + '.' + signature;
}

export function readWalletSessionToken(
  token: string,
  secret: string,
  now = Date.now(),
): WalletSessionClaims | null {
  if (secret.length < 32) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, suppliedSignature] = parts;
  const expected = createHmac('sha256', secret).update(encoded).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(suppliedSignature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<WalletSessionClaims>;
    if (typeof payload.address !== 'string' || payload.address.length !== 35
      || (payload.network !== 'mainnet' && payload.network !== 'testnet')
      || !Number.isSafeInteger(payload.exp) || Number(payload.exp) <= Math.floor(now / 1000)) return null;
    return { address: payload.address, network: payload.network, exp: Number(payload.exp) };
  } catch {
    return null;
  }
}

export function createChallengeNonce(): string {
  return randomBytes(32).toString('hex');
}
