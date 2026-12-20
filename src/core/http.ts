import { OpenBrokerError } from './errors.js';
import type { HttpClient, HttpRequest, HttpResponse } from './types.js';

const DEFAULT_TIMEOUT_MS = 15_000;

function buildUrl(url: string, query?: HttpRequest['query']): string {
  const target = new URL(url);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) target.searchParams.append(key, item);
      } else {
        target.searchParams.append(key, String(value));
      }
    }
  }
  return target.toString();
}

function extractBrokerMessage(data: unknown): string | undefined {
  if (typeof data === 'string') return data.replace(/\s+/g, ' ').trim().slice(0, 300) || undefined;
  if (typeof data !== 'object' || data === null) return undefined;
  const record = data as Record<string, unknown>;
  for (const key of ['message', 'error', 'errorMessage', 'title', 'detail']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.replace(/\s+/g, ' ').trim().slice(0, 300);
    }
  }
  return undefined;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'x-user-key',
  'cookie',
  'set-cookie',
]);

function redact(text: string, sensitiveValues: string[]): string {
  let output = text;
  const expanded = sensitiveValues.flatMap((value) => [value, value.replace(/\s+/g, ' ')]);
  const ordered = [...new Set(expanded)]
    .filter((value) => value.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const value of ordered) {
    output = output.split(value).join('[redacted]');
  }
  return output;
}

function collectSensitiveValues(request: HttpRequest, extra: string[]): string[] {
  const values = [...extra];
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (!SENSITIVE_HEADERS.has(key.toLowerCase())) continue;
    values.push(value);
    const token = value.includes(' ') ? value.slice(value.indexOf(' ') + 1) : value;
    values.push(token);
  }
  return values;
}

/** Default HTTP client built on global fetch. It never logs requests or responses. */
export class FetchHttpClient implements HttpClient {
  constructor(private readonly defaultTimeoutMs = DEFAULT_TIMEOUT_MS) {}

  async request<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>> {
    const controller = new AbortController();
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        accept: 'application/json',
        ...request.headers,
      };
      if (request.body !== undefined && headerValue(headers, 'content-type') === undefined) {
        headers['content-type'] = 'application/json';
      }
      const response = await fetch(buildUrl(request.url, request.query), {
        method: request.method ?? 'GET',
        headers,
        body:
          request.body === undefined
            ? undefined
            : typeof request.body === 'string'
              ? request.body
              : JSON.stringify(request.body),
        signal: controller.signal,
      });
      const text = await response.text();
      let data: unknown = null;
      if (text.length > 0) {
        try {
          data = JSON.parse(text) as unknown;
        } catch {
          data = text;
        }
      }
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key.toLowerCase()] = value;
      });
      return { status: response.status, headers: responseHeaders, data: data as T };
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
      throw new OpenBrokerError(
        'NETWORK_ERROR',
        timedOut ? 'Broker request timed out.' : 'Broker request failed before a response arrived.',
        { retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Make one JSON request and map HTTP statuses to safe OpenBrokerError values.
 * Connector authors should use this helper so errors stay consistent.
 */
export async function requestJson<T>(
  http: HttpClient,
  request: HttpRequest,
  brokerId: string,
  sensitiveValues: string[] = [],
): Promise<T> {
  let response: HttpResponse<unknown>;
  try {
    response = await http.request<unknown>(request);
  } catch (error) {
    if (error instanceof OpenBrokerError) {
      if (error.brokerId === undefined) {
        throw new OpenBrokerError(error.code, error.message, {
          brokerId,
          retryable: error.retryable,
          details: error.details,
        });
      }
      throw error;
    }
    throw new OpenBrokerError('NETWORK_ERROR', 'Broker request failed before a response arrived.', {
      brokerId,
      retryable: true,
    });
  }

  if (response.status >= 200 && response.status < 300) {
    return response.data as T;
  }

  const rawBrokerMessage = extractBrokerMessage(response.data);
  const sanitized = rawBrokerMessage === undefined
    ? undefined
    : redact(rawBrokerMessage, collectSensitiveValues(request, sensitiveValues));
  const brokerMessage = sanitized === undefined || sanitized.length === 0
    ? undefined
    : sanitized.slice(0, 300);
  const details: Record<string, unknown> = { httpStatus: response.status };
  if (brokerMessage !== undefined) details.brokerMessage = brokerMessage;

  if (response.status === 401) {
    throw new OpenBrokerError('AUTH_FAILED', 'Broker rejected the credentials.', {
      brokerId,
      details,
    });
  }
  if (response.status === 403) {
    throw new OpenBrokerError(
      'PERMISSION_DENIED',
      'The API key does not have the permission required for this request.',
      { brokerId, details },
    );
  }
  if (response.status === 404) {
    throw new OpenBrokerError('NOT_FOUND', 'The broker resource was not found.', {
      brokerId,
      details,
    });
  }
  if (response.status === 429) {
    const retryAfter = headerValue(response.headers, 'retry-after');
    if (retryAfter !== undefined) {
      const seconds = Number.parseInt(retryAfter, 10);
      if (Number.isFinite(seconds) && seconds >= 0) details.retryAfterSeconds = seconds;
    }
    throw new OpenBrokerError('RATE_LIMITED', 'Broker rate limit reached. Retry later.', {
      brokerId,
      retryable: true,
      details,
    });
  }
  if (response.status === 408) {
    throw new OpenBrokerError('NETWORK_ERROR', 'Broker request timed out.', {
      brokerId,
      retryable: true,
      details,
    });
  }
  if (response.status >= 500) {
    throw new OpenBrokerError('BROKER_UNAVAILABLE', 'Broker service is temporarily unavailable.', {
      brokerId,
      retryable: true,
      details,
    });
  }
  throw new OpenBrokerError('BROKER_ERROR', 'Broker rejected the request.', {
    brokerId,
    details,
  });
}
