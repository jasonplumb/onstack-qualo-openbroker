import { createPrivateKey, createSign } from 'node:crypto';
import { OpenBrokerError } from '../../core/errors.js';

export const BROKER_ID = 'CLEAR';
export const CLEAR_USER_AGENT = 'Smart-Trader-API Devs-Clear';
export const CLEAR_SUBSCRIPTION_KEY = '54870a6e21e14a38adbcdb27ebb5f195';
export const CLEAR_AUTH_URL = 'https://api-parceiros.xpi.com.br/variableincome-openapi-auth/v1/auth';
export const CLEAR_API_BASE_URL = 'https://variableincome-openapi.xpi.com.br/api';

/** Accept a PEM key pasted with literal \\n escapes. Validate it is a usable private key. */
export function normalizePrivateKeyPem(value: string): string {
  const pem = value.trim().replace(/\\\\n/g, '\\n');
  try {
    createPrivateKey(pem);
  } catch {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Clear (XP) privateKey must be a PEM encoded RSA private key.',
      { brokerId: BROKER_ID },
    );
  }
  return pem;
}

/** RSA-SHA256 (PKCS#1 v1.5) signature of the exact request body string, base64 encoded. */
export function signBody(privateKeyPem: string, body = ''): string {
  try {
    return createSign('RSA-SHA256').update(body, 'utf8').sign(privateKeyPem, 'base64');
  } catch {
    throw new OpenBrokerError('INVALID_INPUT', 'Clear (XP) privateKey could not sign the request.', {
      brokerId: BROKER_ID,
    });
  }
}
