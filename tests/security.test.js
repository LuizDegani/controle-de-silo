import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../src/security.js';

test('password hashes are salted and verify only the original password', async () => {
  const firstHash = await hashPassword('a-strong-password-123');
  const secondHash = await hashPassword('a-strong-password-123');

  assert.notEqual(firstHash, secondHash);
  assert.equal(await verifyPassword('a-strong-password-123', firstHash), true);
  assert.equal(await verifyPassword('another-password', firstHash), false);
});

test('session tokens are random and only stored as hashes', () => {
  const firstToken = createSessionToken();
  const secondToken = createSessionToken();

  assert.notEqual(firstToken, secondToken);
  assert.notEqual(hashSessionToken(firstToken), firstToken);
  assert.equal(hashSessionToken(firstToken).length, 64);
});
