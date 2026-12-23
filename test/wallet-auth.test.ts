import assert from 'node:assert/strict';
import testCase from 'node:test';
import * as secp from '@noble/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { utf8ToBytes } from '@noble/hashes/utils';
import {
  buildChallengeMessage,
  pubkeyToAddress,
  verifyWalletChallengeSignature,
} from '../server/paidvidz.js';

const privateKey = Uint8Array.from(Buffer.from('0000000000000000000000000000000000000000000000000000000000000001', 'hex'));
const publicKey = secp.getPublicKey(privateKey, true);
const publicKeyHex = Buffer.from(publicKey).toString('hex');
const address = pubkeyToAddress(publicKey, 'mainnet');

testCase('verifies a signed ZeroChain wallet challenge against its derived address', () => {
  const challenge = {
    audience: 'PaidVidz',
    origin: 'https://paid-vidz.vercel.app',
    chain: 'ZeroChain' as const,
    network: 'mainnet' as const,
    address,
    nonce: 'A'.repeat(43),
    issuedAt: 1_800_000_000_000,
    expiresAt: 1_800_000_300_000,
  };
  const message = buildChallengeMessage(challenge);
  const signature = secp.sign(sha256(utf8ToBytes(message)), privateKey).toCompactHex();

  assert.equal(verifyWalletChallengeSignature(message, signature, publicKeyHex, address, 'mainnet'), true);
  assert.equal(verifyWalletChallengeSignature(message, signature, publicKeyHex, address, 'testnet'), false);
  assert.equal(verifyWalletChallengeSignature(message + '\\nchanged', signature, publicKeyHex, address, 'mainnet'), false);
  assert.equal(verifyWalletChallengeSignature(message, signature, publicKeyHex, 'wrong-address-000000000000000000000000000000', 'mainnet'), false);
});

testCase('rejects malformed compact signatures and public keys', () => {
  assert.equal(verifyWalletChallengeSignature('hello', 'abcd', 'abcd', address, 'mainnet'), false);
});
