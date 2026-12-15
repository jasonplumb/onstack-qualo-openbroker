import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { OpenBrokerError } from './errors.js';
import type { Credentials } from './types.js';

export type EncryptionKeyInput = string | Uint8Array;

/** Encrypted credentials as stored by a StorageAdapter. */
export interface EncryptedPayload {
  alg: 'aes-256-gcm';
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Generate a random 32-byte master key as base64 for OPENBROKER_ENCRYPTION_KEY. */
export function generateEncryptionKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}

/** Accept a 32-byte Uint8Array/Buffer, a 64-character hex string, or a base64 string that decodes to 32 bytes. */
export function parseEncryptionKey(input: EncryptionKeyInput): Buffer {
  let key: Buffer;
  if (typeof input !== 'string') {
    key = Buffer.from(input);
  } else {
    const text = input.trim();
    if (/^[0-9a-fA-F]{64}$/.test(text)) {
      key = Buffer.from(text, 'hex');
    } else {
      const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
      key = Buffer.from(normalized, 'base64');
    }
  }
  if (key.length !== KEY_BYTES) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Encryption key must be exactly 32 bytes (base64, hex or Uint8Array).',
    );
  }
  return key;
}

function deriveUserKey(masterKey: Buffer, userId: string): Buffer {
  const derived = hkdfSync(
    'sha256',
    masterKey,
    Buffer.from('openbroker:key:v1', 'utf8'),
    Buffer.from(`user:${userId}`, 'utf8'),
    KEY_BYTES,
  );
  return Buffer.from(derived);
}

function additionalData(userId: string, brokerId: string): Buffer {
  // Binding both values prevents moving ciphertext between users or brokers.
  return Buffer.from(JSON.stringify([userId, brokerId]), 'utf8');
}

function assertCredentials(value: unknown, brokerId?: string): Credentials {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new OpenBrokerError('INVALID_INPUT', 'Credentials must be an object of string values.', {
      brokerId,
    });
  }
  const output: Credentials = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== 'string') {
      throw new OpenBrokerError('INVALID_INPUT', 'Credential values must be strings.', { brokerId });
    }
    output[key] = raw;
  }
  return output;
}

/** Encrypt one user's broker credentials with AES-256-GCM. The IV is fresh for every call. */
export function encryptCredentials(
  credentials: Credentials,
  masterKey: Buffer,
  userId: string,
  brokerId: string,
): EncryptedPayload {
  const clean = assertCredentials(credentials, brokerId);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveUserKey(masterKey, userId), iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(additionalData(userId, brokerId));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(clean), 'utf8')),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    version: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

/** Decrypt credentials for one user and broker. Tampering or a wrong key fails with KEY_DECRYPTION_FAILED. */
export function decryptCredentials(
  payload: EncryptedPayload,
  masterKey: Buffer,
  userId: string,
  brokerId: string,
): Credentials {
  try {
    if (payload.alg !== 'aes-256-gcm' || payload.version !== 1) {
      throw new Error('Unsupported payload.');
    }
    const iv = Buffer.from(payload.iv, 'base64');
    const tag = Buffer.from(payload.tag, 'base64');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new Error('Invalid payload lengths.');
    }
    const decipher = createDecipheriv('aes-256-gcm', deriveUserKey(masterKey, userId), iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(additionalData(userId, brokerId));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return assertCredentials(JSON.parse(plaintext) as unknown, brokerId);
  } catch (error) {
    if (error instanceof OpenBrokerError) throw error;
    throw new OpenBrokerError('KEY_DECRYPTION_FAILED', 'Could not decrypt stored credentials.', {
      brokerId,
    });
  }
}
