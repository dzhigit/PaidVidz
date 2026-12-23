import assert from 'node:assert/strict';
import testCase from 'node:test';
import { buildChallengeMessage } from '../server/paidvidz.js';

testCase('matches the shared AltynZ Wallet canonical challenge message vector', () => {
  const challenge = {
    audience: 'PaidVidz',
    origin: 'https://paid-vidz.vercel.app',
    chain: 'ZeroChain',
    network: 'mainnet',
    address: 't1UYsZVJkLPeMjxEtACvSxfWuNmddpWfxzs',
    nonce: 'A'.repeat(43),
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_300_000,
  };
  const expected = `ALTYNZ_WALLET_AUTH/v1
audience:PaidVidz
origin:https://paid-vidz.vercel.app
chain:ZeroChain
network:mainnet
address:t1UYsZVJkLPeMjxEtACvSxfWuNmddpWfxzs
nonce:${'A'.repeat(43)}
issuedAt:1700000000000
expiresAt:1700000300000`;

  assert.equal(buildChallengeMessage(challenge), expected);
});
