import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  generateEncryptionKey,
  isOpenBrokerError,
  parseEncryptionKey,
  encryptCredentials,
  decryptCredentials,
} from '../src/index.js';

test('credentials are encrypted per user and fail closed on tampering or wrong user', () => {
  const key = parseEncryptionKey(generateEncryptionKey());
  const credentials = { apiKey: 'unit-test-key', apiSecret: 'unit-test-secret' };

  const first = encryptCredentials(credentials, key, 'user-a', 'TRADING212');
  const second = encryptCredentials(credentials, key, 'user-a', 'TRADING212');
  assert.notDeepEqual(first, second);
  assert.equal(first.alg, 'aes-256-gcm');
  assert.equal(first.version, 1);
  assert.ok(!JSON.stringify(first).includes('unit-test-secret'));
  assert.ok(!JSON.stringify(first).includes('unit-test-key'));

  assert.deepEqual(decryptCredentials(first, key, 'user-a', 'TRADING212'), credentials);

  assert.throws(
    () => decryptCredentials(first, key, 'user-b', 'TRADING212'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'KEY_DECRYPTION_FAILED',
  );
  assert.throws(
    () => decryptCredentials(first, key, 'user-a', 'ETORO'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'KEY_DECRYPTION_FAILED',
  );
  assert.throws(
    () =>
      decryptCredentials(
        { ...first, ciphertext: Buffer.from('tampered').toString('base64') },
        key,
        'user-a',
        'TRADING212',
      ),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'KEY_DECRYPTION_FAILED',
  );
  assert.throws(
    () => parseEncryptionKey('too-short'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(parseEncryptionKey(Buffer.alloc(32, 1)).length, 32);
  assert.equal(parseEncryptionKey('11'.repeat(32)).length, 32);
});
