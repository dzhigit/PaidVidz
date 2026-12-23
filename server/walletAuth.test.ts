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
