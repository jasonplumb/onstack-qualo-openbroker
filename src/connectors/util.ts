import { OpenBrokerError } from '../core/errors.js';
import { toDecimal } from '../core/decimal.js';
import type { FieldNotes, Transaction, TransactionQuery } from '../core/types.js';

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
