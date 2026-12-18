import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BinanceConnector,
  CoinbaseConnector,
  InteractiveBrokersConnector,
  KrakenConnector,
  MoomooConnector,
  QuestradeConnector,
  TradeStationConnector,
  TradierConnector,
  UpstoxConnector,
  WebullConnector,
  ZerodhaConnector,
  isOpenBrokerError,
} from '../src/index.js';
import { createDefaultRegistry } from '../src/connectors/index.js';
import { resolveLiveCheckBroker, runLiveCheck } from '../src/cli/live-check.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

function assertNoSecretLeak(error: unknown, secrets: string[]): void {
  assert.ok(isOpenBrokerError(error));
  const serialized = JSON.stringify({ message: error.message, details: error.details });
  for (const secret of secrets) {
    assert.ok(!serialized.includes(secret), 'error output must not contain a credential');
  }
}

function assertReadOnly(http: MockHttpClient): void {
  for (const request of http.requests) {
    const method = request.method ?? 'GET';
    assert.ok(
      method === 'GET' ||
        (request.url.includes('kraken.com') && method === 'POST') ||
        (request.url.includes('login.questrade.com') && method === 'POST') ||
        (request.url.includes('api.sahi.com') && method === 'POST') ||
        (request.url.includes('koreainvestment.com') && method === 'POST'),
      `unexpected ${method} ${request.url}`,
    );
  }
}

test('new connectors are registered with read-only metadata', () => {
  const observed = new Set<string>();
  const registry = createDefaultRegistry();
  const expected = [
    'INTERACTIVE_BROKERS',
    'QUESTRADE',
    'COINBASE',
    'MOOMOO',
    'BINANCE',
    'KRAKEN',
    'TRADESTATION',
    'TRADIER',
    'UPSTOX',
    'WEBULL',
    'ZERODHA',
    'TIGER',
    'PPI',
    'OANDA',
    'IG',
    'ANGEL_ONE',
    'KIWOOM',
    'BITFLYER',
    'KIS',
    'OKX',
    'SAHI',
    'SHAKEPAY',
    'UPBIT',
    'BTC_MARKETS',
    'LUNO',
    'VALR',
  ];
  for (const id of expected) {
    const connector = registry.require(id);
    assert.equal(connector.metadata.id, id);
    assert.equal(connector.metadata.authType, 'credentials');
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    observed.add(id);
  }
  assert.equal(observed.size, expected.length);
});
