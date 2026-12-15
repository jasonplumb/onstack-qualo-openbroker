import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseEnvFile,
  resolveLiveCheckBroker,
  runLiveCheck,
} from '../src/cli/live-check.js';
import { isOpenBrokerError } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

test('live-check env parser handles comments, exports and quotes without running code', () => {
  const parsed = parseEnvFile(
    [
      '# local values',
      '',
      'export ALPACA_API_KEY="test-key"',
      "ALPACA_API_SECRET='test-secret'",
      'T212_ENVIRONMENT = demo',
      'not a valid line',
      'BAD-KEY=ignored',
    ].join('\n'),
  );
  assert.deepEqual(parsed, {
    ALPACA_API_KEY: 'test-key',
    ALPACA_API_SECRET: 'test-secret',
    T212_ENVIRONMENT: 'demo',
  });
});

test('live-check picks requested or single complete broker and rejects ambiguity', () => {
  assert.equal(resolveLiveCheckBroker('t212', {}), 'TRADING212');
  assert.equal(
    resolveLiveCheckBroker(undefined, {
      ALPACA_API_KEY: 'a',
      ALPACA_API_SECRET: 'b',
    }),
    'ALPACA',
  );
  assert.throws(
    () =>
      resolveLiveCheckBroker(undefined, {
        ALPACA_API_KEY: 'a',
        ALPACA_API_SECRET: 'b',
        ETORO_API_KEY: 'c',
        ETORO_USER_KEY: 'd',
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.throws(
    () => resolveLiveCheckBroker(undefined, {}),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
});

test('live-check runs DEMO and prints a safe summary', async () => {
  const summary = await runLiveCheck({ brokerId: 'demo', env: {} });
  assert.deepEqual(summary, {
    brokerId: 'DEMO',
    status: 'ok',
    accounts: 2,
    balances: 2,
    positions: 2,
    transactions: 6,
  });
});

test('live-check runs Alpaca connect and sync with env credentials', async () => {
  const env = {
    ALPACA_API_KEY: 'live-check-api-key',
    ALPACA_API_SECRET: 'live-check-api-secret',
    ALPACA_ENVIRONMENT: 'paper',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(url.hostname, 'paper-api.alpaca.markets');
    assert.equal(request.headers?.['APCA-API-KEY-ID'], env.ALPACA_API_KEY);
    assert.equal(request.headers?.['APCA-API-SECRET-KEY'], env.ALPACA_API_SECRET);
    if (url.pathname === '/v2/account') {
      return jsonBody({
        id: 'live-check-account',
        status: 'ACTIVE',
        currency: 'USD',
        cash: '1000',
        buying_power: '1000',
        equity: '1500',
        long_market_value: '500',
        short_market_value: '0',
      });
    }
    if (url.pathname === '/v2/positions') {
      return jsonBody([
        {
          symbol: 'AAPL',
          asset_class: 'us_equity',
          qty: '2',
          side: 'long',
          avg_entry_price: '200',
          current_price: '250',
          cost_basis: '400',
          market_value: '500',
          unrealized_pl: '100',
        },
      ]);
    }
    if (url.pathname === '/v2/account/activities') return jsonBody([]);
    throw new Error(`Unexpected live-check URL: ${url.toString()}`);
  });

  const summary = await runLiveCheck({ brokerId: 'ALPACA', env, httpClient: http });
  assert.deepEqual(summary, {
    brokerId: 'ALPACA',
    status: 'ok',
    accounts: 1,
    balances: 1,
    positions: 1,
    transactions: 0,
  });
  const text = JSON.stringify(summary);
  assert.ok(!text.includes(env.ALPACA_API_KEY));
  assert.ok(!text.includes(env.ALPACA_API_SECRET));
});

test('live-check reports missing env names and broker errors without echoing credentials', async () => {
  const missing = await runLiveCheck({
    brokerId: 'ALPACA',
    env: { ALPACA_API_KEY: 'SECRET_VALUE_DO_NOT_PRINT' },
  });
  assert.equal(missing.status, 'error');
  assert.equal(missing.error?.code, 'INVALID_INPUT');
  assert.ok(missing.error?.message.includes('ALPACA_API_SECRET'));
  assert.ok(!JSON.stringify(missing).includes('SECRET_VALUE_DO_NOT_PRINT'));

  const apiKey = 'bad-live-check-key';
  const apiSecret = 'bad-live-check-secret';
  const http = new MockHttpClient(() =>
    jsonBody({ message: `Bad credentials ${apiKey} ${apiSecret}` }, 401),
  );
  const denied = await runLiveCheck({
    brokerId: 'ALPACA',
    env: {
      ALPACA_API_KEY: apiKey,
      ALPACA_API_SECRET: apiSecret,
    },
    httpClient: http,
  });
  assert.equal(denied.status, 'error');
  assert.equal(denied.error?.code, 'AUTH_FAILED');
  assert.equal(denied.accounts, 0);
  assert.equal(denied.positions, 0);
  const text = JSON.stringify(denied);
  assert.ok(!text.includes(apiKey));
  assert.ok(!text.includes(apiSecret));
});
