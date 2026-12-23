import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createChallengeNonce,
  createWalletSessionToken,
  readWalletSessionToken,
  verifyWalletChallengeProof,
} from './walletAuth.js';

const secret = 'test-session-secret-with-at-least-32-characters';
const address = 't1RBEPcTeRqmwp1hZjokxdNHiLu1Df7urvN';

test('creates and verifies an expiring wallet session token', () => {
  const now = 1_800_000_000_000;
  const token = createWalletSessionToken(address, 'mainnet', secret, now, 60);
  assert.deepEqual(readWalletSessionToken(token, secret, now), {
    address,
    network: 'mainnet',
    exp: Math.floor(now / 1000) + 60,
  });
  assert.equal(readWalletSessionToken(token, secret, now + 61_000), null);
});

test('rejects a tampered token and a different session secret', () => {
  const token = createWalletSessionToken(address, 'mainnet', secret);
  assert.equal(readWalletSessionToken(token + 'x', secret), null);
  assert.equal(readWalletSessionToken(token, 'a-different-secret-that-is-also-long-enough'), null);
});

test('creates a cryptographically random challenge nonce', () => {
  const first = createChallengeNonce();
  const second = createChallengeNonce();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test('fails closed for malformed wallet challenge proofs', () => {
  assert.equal(verifyWalletChallengeProof({
    challenge: 'server-issued-challenge',
    address,
    network: 'mainnet',
    publicKeyHex: 'not-a-public-key',
    signatureHex: 'not-a-signature',
    expectedPubKeyHashPrefix: 0,
  }), false);
});

import { createHash, generateKeyPairSync, sign } from 'node:crypto';

function encodeBase58(buffer: Buffer): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let value = BigInt('0x' + buffer.toString('hex'));
  let result = '';
  while (value > 0n) {
    const remainder = Number(value % 58n);
    result = alphabet[remainder] + result;
    value /= 58n;
  }
  let zeroes = 0;
  while (zeroes < buffer.length && buffer[zeroes] === 0) zeroes += 1;
  return '1'.repeat(zeroes) + result;
}

test('verifies a valid ZeroChain public-key signature and address binding', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url');
  const y = Buffer.from(jwk.y!, 'base64url');
  const compressed = Buffer.concat([Buffer.from([2 + (y[31]! & 1)]), x]);
  const hash = createHash('ripemd160').update(createHash('sha256').update(compressed).digest()).digest();
  const payload = Buffer.concat([Buffer.from([0x1c, 0xb8]), hash]);
  const checksum = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  const address = encodeBase58(Buffer.concat([payload, checksum]));
  const challenge = 'AltynZ Wallet Authentication\\nNonce: valid-one-time-nonce';
  const signature = sign('sha256', Buffer.from(challenge), privateKey).toString('hex');

  assert.equal(verifyWalletChallengeProof({
    challenge,
    address,
    network: 'mainnet',
    publicKeyHex: compressed.toString('hex'),
    signatureHex: signature,
    expectedPubKeyHashPrefix: 0x1cb8,
  }), true);

  assert.equal(verifyWalletChallengeProof({
    challenge: challenge + 'tampered',
    address,
    network: 'mainnet',
    publicKeyHex: compressed.toString('hex'),
    signatureHex: signature,
    expectedPubKeyHashPrefix: 0x1cb8,
  }), false);
});
