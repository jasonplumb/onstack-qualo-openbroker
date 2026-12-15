import type { BrokerId } from './types.js';

export const ERROR_CODES = [
  'INVALID_INPUT',
  'UNKNOWN_BROKER',
  'NOT_CONNECTED',
  'AUTH_FAILED',
  'PERMISSION_DENIED',
  'OAUTH_REQUIRED',
  'OAUTH_FAILED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'BROKER_UNAVAILABLE',
  'BROKER_ERROR',
  'INVALID_BROKER_RESPONSE',
  'NETWORK_ERROR',
  'NOT_SUPPORTED',
  'STORAGE_ERROR',
  'KEY_DECRYPTION_FAILED',
] as const;

export type OpenBrokerErrorCode = (typeof ERROR_CODES)[number];

export interface OpenBrokerErrorOptions {
  brokerId?: BrokerId;
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export interface ErrorInfo {
  code: OpenBrokerErrorCode;
  message: string;
  retryable: boolean;
  brokerId?: BrokerId;
  details?: Record<string, unknown>;
}

/** Safe errors for hosts and logs. Messages never include credentials or request headers. */
export class OpenBrokerError extends Error {
  readonly code: OpenBrokerErrorCode;
  readonly brokerId?: BrokerId;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: OpenBrokerErrorCode, message: string, options: OpenBrokerErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'OpenBrokerError';
    this.code = code;
    this.brokerId = options.brokerId;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export function isOpenBrokerError(value: unknown): value is OpenBrokerError {
  return value instanceof OpenBrokerError;
}

/** Convert any thrown value into a safe, JSON-ready error. Unknown errors are not echoed. */
export function toErrorInfo(error: unknown, brokerId?: BrokerId): ErrorInfo {
  if (isOpenBrokerError(error)) {
    const info: ErrorInfo = {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
    const resolvedBrokerId = error.brokerId ?? brokerId;
    if (resolvedBrokerId !== undefined) info.brokerId = resolvedBrokerId;
    if (error.details !== undefined) info.details = error.details;
    return info;
  }
  const info: ErrorInfo = {
    code: 'BROKER_ERROR',
    message: 'The connector failed with an unexpected error.',
    retryable: false,
  };
  if (brokerId !== undefined) info.brokerId = brokerId;
  return info;
}
