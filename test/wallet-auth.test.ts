import assert from 'node:assert/strict';
import testCase from 'node:test';
import * as secp from '@noble/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { utf8ToBytes } from '@noble/hashes/utils';
import {
  buildChallengeMessage,
  pubkeyToAddress,
  verifyWalletChallengeSignature,
  moderatorWalletAllowed,
  isTrustedPaidVidzOrigin,
  shouldRenewPaidVidzSession,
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

testCase('supports a separately registered chain verifier without changing ZeroChain', async () => {
  const {
    registerWalletAuthChainAdapter,
    verifyWalletChallengeWithAdapter,
  } = await import('../server/paidvidz.js');
  registerWalletAuthChainAdapter({
    chain: 'Solana',
    supportsNetwork: (network) => network === 'devnet' || network === 'mainnet',
    isValidAddress: (candidate) => candidate.startsWith('So') && candidate.length <= 64,
    verifySignature: (message, signature, key, candidate, network) =>
      message.includes('chain:Solana') && signature === 'solana-proof'
        && key === 'solana-public-key' && candidate.startsWith('So') && network === 'devnet',
  });

  const challenge = {
    audience: 'PaidVidz',
    origin: 'https://paid-vidz.vercel.app',
    chain: 'Solana',
    network: 'devnet',
    address: 'So11111111111111111111111111111111111111112',
    nonce: 'B'.repeat(43),
    issuedAt: 1_800_000_000_000,
    expiresAt: 1_800_000_300_000,
  };
  const message = buildChallengeMessage(challenge);
  assert.ok(message.split(String.fromCharCode(10)).includes('chain:Solana'));
  assert.ok(message.split(String.fromCharCode(10)).includes('network:devnet'));
  assert.equal(verifyWalletChallengeWithAdapter(
    'Solana', message, 'solana-proof', 'solana-public-key', challenge.address, 'devnet',
  ), true);
  assert.equal(verifyWalletChallengeWithAdapter(
    'Solana', message, 'solana-proof', 'solana-public-key', challenge.address, 'testnet',
  ), false);
  assert.equal(verifyWalletChallengeWithAdapter(
    'UnknownChain', message, 'proof', 'key', challenge.address, 'devnet',
  ), false);
});


testCase('grants moderation only to an exact chain, network and wallet allowlist entry', () => {
  const operator = { address, chain: 'ZeroChain', network: 'mainnet' };
  assert.equal(moderatorWalletAllowed(operator, `ZeroChain:mainnet:${address}`), true);
  assert.equal(moderatorWalletAllowed(operator, `ZeroChain:testnet:${address}`), false);
  assert.equal(moderatorWalletAllowed(operator, `Solana:mainnet:${address}`), false);
  assert.equal(moderatorWalletAllowed(operator, `ZeroChain:mainnet:${address.slice(0, -1)}x`), false);
  assert.equal(moderatorWalletAllowed(operator, `ZeroChain:mainnet:${address.toLowerCase()}`), address === address.toLowerCase());
  assert.equal(moderatorWalletAllowed(operator, `Other:mainnet:${address},ZeroChain:mainnet:${address}`), true);
  assert.equal(moderatorWalletAllowed(operator, 'ZeroChain:mainnet:another-wallet'), false);
});


testCase('allows only exact HTTPS origins explicitly trusted by PaidVidz', () => {
  const primary = 'https://paid-vidz.vercel.app';
  const additional = ['https://adz.altynz.cc'];
  assert.equal(isTrustedPaidVidzOrigin(primary, primary, additional), true);
  assert.equal(isTrustedPaidVidzOrigin('https://adz.altynz.cc', primary, additional), true);
  assert.equal(isTrustedPaidVidzOrigin('http://adz.altynz.cc', primary, additional), false);
  assert.equal(isTrustedPaidVidzOrigin('https://adz.altynz.cc.evil.example', primary, additional), false);
  assert.equal(isTrustedPaidVidzOrigin('https://unlisted.example', primary, additional), false);
});

testCase('renews a valid PaidVidz session no more than once per 24 hours', () => {
  const issuedAt = 1_800_000_000_000;
  assert.equal(shouldRenewPaidVidzSession({ iat: issuedAt }, issuedAt + 23 * 60 * 60 * 1000), false);
  assert.equal(shouldRenewPaidVidzSession({ iat: issuedAt }, issuedAt + 24 * 60 * 60 * 1000), true);
  assert.equal(shouldRenewPaidVidzSession({ iat: issuedAt }, issuedAt + 30 * 24 * 60 * 60 * 1000), true);
});
