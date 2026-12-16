import { OpenBrokerError } from '../core/errors.js';
import { toDecimal } from '../core/decimal.js';
import type { FieldNotes, Order, OrderQuery, Transaction, TransactionQuery } from '../core/types.js';

export function requireString(brokerId: string, value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Broker response is missing ${field}.`, {
      brokerId,
    });
  }
  return value;
}

export function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

export function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    const text = optionalString(value);
    if (text !== null) return text;
  }
  return null;
}

export function optionalDecimalValue(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? toDecimal(value) : null;
  if (typeof value === 'string' && value.trim().length > 0) {
    try {
      return toDecimal(value.trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function requireDecimalValue(brokerId: string, value: unknown, field: string): string {
  const parsed = optionalDecimalValue(value);
  if (parsed === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Broker response is missing ${field}.`, {
      brokerId,
    });
  }
  return parsed;
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined) return [];
  return [value];
}

export function arrayAtKey(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'object' && value !== null) {
    return asArray((value as Record<string, unknown>)[key]);
  }
  return [];
}

export function requireNumber(brokerId: string, value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Broker response is missing ${field}.`, {
      brokerId,
    });
  }
  return value;
}

export function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function decimalFromNumber(brokerId: string, value: unknown, field: string): string {
  return toDecimal(requireNumber(brokerId, value, field));
}

export function optionalDecimal(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value) ? toDecimal(value) : null;
}

/** Build fieldNotes and omit empty entries. */
export function notes(entries: Record<string, string | null | undefined | false>): FieldNotes | undefined {
  const output: FieldNotes = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' && value.length > 0) output[key] = value;
  }
  return Object.keys(output).length > 0 ? output : undefined;
}

export function normalizeLimit(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 1) {
    throw new OpenBrokerError('INVALID_INPUT', 'Transaction limit must be a positive integer.');
  }
  return Math.min(Math.floor(value), 10_000);
}

export function normalizeMaxPages(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 1) {
    throw new OpenBrokerError('INVALID_INPUT', 'maxPages must be a positive integer.');
  }
  return Math.min(Math.floor(value), 50);
}

export interface QueryRange {
  fromMs: number | null;
  toMs: number | null;
}

export function parseQueryRange(query?: TransactionQuery): QueryRange {
  let fromMs: number | null = null;
  let toMs: number | null = null;
  if (query?.from !== undefined) {
    fromMs = Date.parse(query.from);
    if (!Number.isFinite(fromMs)) {
      throw new OpenBrokerError('INVALID_INPUT', 'Transaction from date is not a valid date.');
    }
  }
  if (query?.to !== undefined) {
    toMs = Date.parse(query.to);
    if (!Number.isFinite(toMs)) {
      throw new OpenBrokerError('INVALID_INPUT', 'Transaction to date is not a valid date.');
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) toMs += 86_400_000 - 1;
  }
  return { fromMs, toMs };
}

export function inRange(isoDate: string, range: QueryRange): boolean {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return false;
  if (range.fromMs !== null && ms < range.fromMs) return false;
  if (range.toMs !== null && ms > range.toMs) return false;
  return true;
}

export function sortTransactionsNewestFirst(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => {
    const diff = Date.parse(b.tradeDate) - Date.parse(a.tradeDate);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

export function utcDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parse an ISO or broker date timestamp. Six-digit fractions are reduced to milliseconds. */
export function requireIsoTimestamp(brokerId: string, value: unknown, field: string): string {
  const raw = value instanceof Date ? value.toISOString() : requireString(brokerId, value, field).trim();
  const normalized = raw.replace(/(\.\d{3})\d+/, '$1').replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/, '$1T$2Z');
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Broker returned an invalid timestamp for ${field}.`, {
      brokerId,
    });
  }
  return new Date(ms).toISOString();
}

export function optionalIsoTimestamp(brokerId: string, value: unknown, field: string): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return requireIsoTimestamp(brokerId, value, field);
}

export function isoFromUnix(value: unknown, unit: 's' | 'ms' | 'us'): string | null {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num)) return null;
  const ms = unit === 's' ? num * 1000 : unit === 'ms' ? num : num / 1000;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export interface ParsedOrderQuery {
  status: 'all' | 'open' | 'closed' | 'executed';
  range: QueryRange;
  limit: number;
  maxPages: number;
}

/** Parse and bound an order query. Defaults to the last 30 days, like the request shape it mirrors. */
export function parseOrderQuery(query: OrderQuery | undefined, now: Date): ParsedOrderQuery {
  const status = query?.status ?? 'all';
  if (status !== 'all' && status !== 'open' && status !== 'closed' && status !== 'executed') {
    throw new OpenBrokerError('INVALID_INPUT', 'Order status must be all, open, closed or executed.');
  }
  let days: number | undefined;
  if (query?.days !== undefined) {
    if (!Number.isFinite(query.days) || query.days < 1) {
      throw new OpenBrokerError('INVALID_INPUT', 'Order days must be a positive number.');
    }
    days = Math.min(Math.floor(query.days), 90);
  }
  const range = parseQueryRange({ from: query?.from, to: query?.to });
  if (query?.from === undefined) {
    range.fromMs = now.getTime() - (days ?? 30) * 86_400_000;
  }
  if (range.toMs === null) range.toMs = now.getTime();
  return {
    status,
    range,
    limit: normalizeLimit(query?.limit, 100),
    maxPages: normalizeMaxPages(query?.maxPages, 5),
  };
}

function orderMatchesStatus(order: Order, status: ParsedOrderQuery['status']): boolean {
  if (status === 'all') return true;
  if (status === 'open') {
    return order.status === 'open' || order.status === 'partially_filled';
  }
  if (status === 'executed') return order.status === 'filled';
  return (
    order.status === 'filled' ||
    order.status === 'cancelled' ||
    order.status === 'expired' ||
    order.status === 'rejected'
  );
}

/** Apply status, date range, newest-first sort and limit to normalized orders. */
export function filterOrders(orders: Order[], parsed: ParsedOrderQuery): Order[] {
  return orders
    .filter(
      (order) =>
        orderMatchesStatus(order, parsed.status) && inRange(order.createdAt, parsed.range),
    )
    .sort((a, b) => {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    })
    .slice(0, parsed.limit);
}
