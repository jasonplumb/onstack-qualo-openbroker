import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BitflyerConnector,
  BtcMarketsConnector,
  BybitConnector,
  GeminiConnector,
  OkxConnector,
  isOpenBrokerError,
} from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('OKX connector reads balances, positions and fills', async () => {
  const credentials = { apiKey: 'okx-key', apiSecret: 'okx-secret', passphrase: 'okx-pass' };
  const http = new MockHttpClient((request, url) => {
    if (request.headers?.['ok-access-key'] !== credentials.apiKey) throw new Error('missing OKX key header');
    assert.equal(request.headers?.['ok-access-passphrase'], credentials.passphrase);
    assert.ok(request.headers?.['ok-access-sign']);
    const path = url.pathname;
    if (path === '/api/v5/account/balance') {
      return jsonBody({
        code: '0',
        data: [{ totalEq: '1000', details: [{ ccy: 'USDT', eq: '900', availEq: '800', cashBal: '900', eqUsd: '900' }] }],
      });
    }
    if (path === '/api/v5/account/positions') {
      return jsonBody({
        code: '0',
        data: [{ instId: 'BTC-USDT-SWAP', posSide: 'long', pos: '2', avgPx: '50000', markPx: '51000', upl: '100', notionalUsd: '1020' }],
      });
    }
    if (path === '/api/v5/trade/fills') {
      return jsonBody({
        code: '0',
        data: [{ tradeId: 't1', instId: 'BTC-USDT', side: 'buy', fillPx: '50000', fillSz: '0.1', ts: '1796119200000', fee: '-0.01', feeCcy: 'USDT' }],
      });
    }
    throw new Error(`Unexpected OKX URL: ${url.toString()}`);
  });
  const connector = new OkxConnector();
  assert.equal(connector.metadata.id, 'OKX');
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'okx-main');
  const balances = await connector.getBalances(context, 'okx-main');
  assert.equal(balances[0]?.currency, 'USDT');
  assert.equal(balances[0]?.cash, '900');
  const positions = await connector.getPositions(context, 'okx-main');
  assert.equal(positions[0]?.symbol, 'BTC-USDT-SWAP');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.costBasis, '100000');
  const transactions = await connector.getTransactions(context, 'okx-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.fee, '-0.01');
});

test('Bybit connector reads balances, positions and executions', async () => {
  const credentials = { apiKey: 'bybit-key', apiSecret: 'bybit-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-bapi-api-key'], credentials.apiKey);
    assert.ok(request.headers?.['x-bapi-sign']);
    const path = url.pathname;
    if (path === '/v5/account/wallet-balance') {
      return jsonBody({
        retCode: 0,
        result: { list: [{ totalEquity: '1000', coin: [{ coin: 'USDT', walletBalance: '900', availableToWithdraw: '800', usdValue: '900' }] }] },
      });
    }
    if (path === '/v5/position/list') {
      return jsonBody({
        retCode: 0,
        result: { list: [{ symbol: 'BTCUSDT', side: 'Sell', size: '0.5', avgPrice: '50000', markPrice: '49000', unrealisedPnl: '500', positionValue: '24500' }] },
      });
    }
    if (path === '/v5/execution/list') {
      return jsonBody({
        retCode: 0,
        result: {
          list: [{ execId: 'e1', symbol: 'BTCUSDT', side: 'Sell', execPrice: '49000', execQty: '0.5', execFee: '0.01', execTime: '1796119200000', feeCurrency: 'USDT' }],
          nextPageCursor: '',
        },
      });
    }
    throw new Error(`Unexpected Bybit URL: ${url.toString()}`);
  });
  const connector = new BybitConnector();
  assert.equal(connector.metadata.id, 'BYBIT');
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bybit-unified');
  assert.equal(balances[0]?.cash, '900');
  const positions = await connector.getPositions(context, 'bybit-unified');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '0.5');
  assert.equal(positions[0]?.marketValue, '24500');
  const transactions = await connector.getTransactions(context, 'bybit-unified', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.fee, '0.01');
});

test('bitFlyer connector reads balances, positions and executions', async () => {
  const credentials = { apiKey: 'bf-key', apiSecret: 'bf-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['access-key'], credentials.apiKey);
    assert.ok(request.headers?.['access-sign']);
    const path = url.pathname;
    if (path === '/v1/me/getbalance') {
      return jsonBody([
        { currency_code: 'JPY', amount: '1000000', available: '900000' },
        { currency_code: 'BTC', amount: '0.5', available: '0.4' },
      ]);
    }
    if (path === '/v1/me/getpositions') {
      return jsonBody([{ id: 1, product_code: 'FX_BTC_JPY', side: 'BUY', size: '1', price: '15000000', pnl: '1000' }]);
    }
    if (path === '/v1/me/getexecutions') {
      return jsonBody([{ id: 10, product_code: 'BTC_JPY', side: 'SELL', price: '15000000', size: '0.1', commission: '0', exec_date: '2026-12-01T10:00:00Z' }]);
    }
    throw new Error(`Unexpected bitFlyer URL: ${url.toString()}`);
  });
  const connector = new BitflyerConnector();
  assert.equal(connector.metadata.id, 'BITFLYER');
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitflyer');
  assert.equal(balances.length, 2);
  assert.equal(balances.find((b) => b.currency === 'JPY')?.cash, '1000000');
  const positions = await connector.getPositions(context, 'bitflyer');
  assert.equal(positions[0]?.symbol, 'FX_BTC_JPY');
  assert.equal(positions[0]?.quantity, '1');
  const transactions = await connector.getTransactions(context, 'bitflyer', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '1500000');
});

test('Gemini connector reads balances and transfers', async () => {
  const credentials = { apiKey: 'gemini-key', apiSecret: 'gemini-secret', environment: 'sandbox' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-gemini-apikey'], credentials.apiKey);
    assert.ok(request.headers?.['x-gemini-signature']);
    const path = url.pathname;
    if (path === '/v1/balances') {
      return jsonBody([
        { currency: 'BTC', amount: '0.5', available: '0.4', type: 'exchange' },
        { currency: 'BTC', amount: '0.1', available: '0.1', type: 'funding' },
      ]);
    }
    if (path === '/v1/transfers') {
      return jsonBody([
        { type: 'Deposit', status: 'Complete', timestampms: 1796119200000, currency: 'USD', amount: '1000', eid: 555, method: 'wire', feeAmount: '0' },
      ]);
    }
    throw new Error(`Unexpected Gemini URL: ${url.toString()}`);
  });
  const connector = new GeminiConnector();
  assert.equal(connector.metadata.id, 'GEMINI');
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'gemini-main');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  assert.equal((await connector.getPositions(context, 'gemini-main')).length, 0);
  const transactions = await connector.getTransactions(context, 'gemini-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '1000');
  assert.equal(transactions[0]?.status, 'settled');
});

test('BTC Markets connector reads balances and trades', async () => {
  const credentials = { apiKey: 'btcm-key', apiSecret: 'btcm-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['bm-auth-apikey'], credentials.apiKey);
    assert.ok(request.headers?.['bm-auth-signature']);
    const path = url.pathname;
    if (path === '/v3/balances') {
      return jsonBody({ data: [{ assetName: 'BTC', balance: '0.5', available: '0.4', locked: '0.1' }] });
    }
    if (path === '/v3/trades') {
      return jsonBody({
        data: [{ id: 't1', marketId: 'BTC-AUD', side: 'Ask', price: '90000', amount: '0.1', fee: '9', feeCurrency: 'AUD', creationTime: '2026-12-01T10:00:00Z' }],
      });
    }
    throw new Error(`Unexpected BTC Markets URL: ${url.toString()}`);
  });
  const connector = new BtcMarketsConnector();
  assert.equal(connector.metadata.id, 'BTC_MARKETS');
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'btc-markets');
  assert.equal(balances[0]?.cash, '0.5');
  const positions = await connector.getPositions(context, 'btc-markets');
  assert.equal(positions[0]?.quantity, '0.5');
  const transactions = await connector.getTransactions(context, 'btc-markets', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.quantity, '0.1');
  assert.equal(transactions[0]?.amount, '9000');
});

test('Crypto batch connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new OkxConnector(), credentials: { apiKey: 'okx-secret-key', apiSecret: 'okx-secret-value', passphrase: 'okx-secret-pass' }, secrets: ['okx-secret-key', 'okx-secret-value', 'okx-secret-pass'] },
    { connector: new BybitConnector(), credentials: { apiKey: 'bybit-secret-key', apiSecret: 'bybit-secret-value' }, secrets: ['bybit-secret-key', 'bybit-secret-value'] },
    { connector: new BitflyerConnector(), credentials: { apiKey: 'bf-secret-key', apiSecret: 'bf-secret-value' }, secrets: ['bf-secret-key', 'bf-secret-value'] },
    { connector: new GeminiConnector(), credentials: { apiKey: 'gem-secret-key', apiSecret: 'gem-secret-value', environment: 'live' }, secrets: ['gem-secret-key', 'gem-secret-value'] },
    { connector: new BtcMarketsConnector(), credentials: { apiKey: 'btcm-secret-key', apiSecret: 'btcm-secret-value' }, secrets: ['btcm-secret-key', 'btcm-secret-value'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}` }, 401));
    await assert.rejects(
      () => entry.connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: entry.credentials }, http, clock }),
      (error: unknown) => {
        assert.ok(isOpenBrokerError(error));
        assert.equal(error.code, 'AUTH_FAILED');
        const serialized = JSON.stringify({ message: error.message, details: error.details });
        for (const value of entry.secrets) assert.ok(!serialized.includes(value));
        return true;
      },
    );
  }
});
