import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  BitbankConnector,
  DhanConnector,
  FyersConnector,
  GmocoinConnector,
  TradejiniConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('batch 5 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  const ids = ['DHAN', 'FYERS', 'TRADEJINI', 'BITBANK', 'GMOCOIN'];
  for (const id of ids) {
    const connector = registry.get(id);
    assert.ok(connector);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('Dhan connector reads accounts, balances, holdings, positions and ledger', async () => {
  const credentials = { accessToken: 'dhan-jwt-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['access-token'], 'dhan-jwt-token');
    if (url.pathname === '/v2/fundlimit') {
      return jsonBody({
        dhanClientId: '1000000009',
        availabelBalance: 98440.0,
        sodLimit: 113642,
        collateralAmount: 5000.0,
        utilizedAmount: 15202.0,
        withdrawableBalance: 98310.0,
      });
    }
    if (url.pathname === '/v2/holdings') {
      return jsonBody([
        { exchange: 'ALL', tradingSymbol: 'HDFC', securityId: '1330', isin: 'INE001A01036', totalQty: 1000, avgCostPrice: 2655.0 },
      ]);
    }
    if (url.pathname === '/v2/positions') {
      return jsonBody([
        {
          dhanClientId: '1000000009',
          tradingSymbol: 'TCS',
          securityId: '11536',
          positionType: 'LONG',
          exchangeSegment: 'NSE_EQ',
          buyAvg: 3345.8,
          costPrice: 3215.0,
          netQty: 40,
          unrealizedProfit: 6122.0,
        },
      ]);
    }
    if (url.pathname === '/v2/ledger') {
      assert.equal(url.searchParams.get('from-date'), '2026-01-01');
      assert.equal(url.searchParams.get('to-date'), '2026-12-15');
      return jsonBody([
        { dhanClientId: '1000000009', narration: 'FUNDS WITHDRAWAL', voucherdate: 'Dec 1, 2026', voucherdesc: 'PAYBNK', vouchernumber: '202200036701', debit: '20000.00', credit: '0.00', runbal: '957.29' },
      ]);
    }
    throw new Error(`Unexpected Dhan URL: ${url.toString()}`);
  });
  const connector = new DhanConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '1000000009');
  assert.equal(accounts[0]?.currency, 'INR');
  const balances = await connector.getBalances(context, '1000000009');
  assert.equal(balances[0]?.cash, '98440');
  assert.equal(balances[0]?.buyingPower, '98440');
  assert.equal(balances[0]?.marketValue, '5000');
  assert.equal(balances[0]?.totalValue, '113642');
  const positions = await connector.getPositions(context, '1000000009');
  assert.equal(positions.length, 2);
  assert.equal(positions[0]?.symbol, 'HDFC');
  assert.equal(positions[0]?.quantity, '1000');
  assert.equal(positions[0]?.averagePrice, '2655');
  assert.equal(positions[1]?.symbol, 'TCS');
  assert.equal(positions[1]?.averagePrice, '3215');
  assert.equal(positions[1]?.unrealizedPnl, '6122');
  const transactions = await connector.getTransactions(context, '1000000009', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-20000');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T00:00:00.000Z');
});

test('FYERS connector reads accounts, balances, holdings and positions', async () => {
  const credentials = { clientId: 'APPID-100', accessToken: 'fyers-access-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, 'APPID-100:fyers-access-token');
    if (url.pathname === '/api/v3/profile') {
      return jsonBody({ s: 'ok', code: 200, data: { fy_id: 'XXXXX86', name: 'JOHN' } });
    }
    if (url.pathname === '/api/v3/funds') {
      return jsonBody({
        s: 'ok',
        code: 200,
        fund_limit: [
          { id: 1, title: 'Total Balance', equityAmount: 58.15, commodityAmount: 0 },
          { id: 3, title: 'Clear Balance', equityAmount: 58.15, commodityAmount: 0 },
          { id: 10, title: 'Available Balance', equityAmount: 55.25, commodityAmount: 0 },
        ],
      });
    }
    if (url.pathname === '/api/v3/holdings') {
      return jsonBody({
        s: 'ok',
        code: 200,
        holdings: [
          { symbol: 'NSE:IDEA-EQ', isin: 'INE669E01016', quantity: 3, remainingQuantity: 3, costPrice: 6.48, ltp: 7.9, marketVal: 23.7, pl: 4.26, holdingType: 'HLD' },
        ],
      });
    }
    if (url.pathname === '/api/v3/positions') {
      return jsonBody({
        s: 'ok',
        code: 200,
        netPositions: [
          { symbol: 'MCX:SILVERMIC', id: 'MCX:SILVERMIC-MARGIN', netQty: -1, netAvg: 71856.0, ltp: 72717.0, unrealized_profit: 461.0, realized_profit: 400.0 },
        ],
      });
    }
    throw new Error(`Unexpected FYERS URL: ${url.toString()}`);
  });
  const connector = new FyersConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'XXXXX86');
  const balances = await connector.getBalances(context, 'XXXXX86');
  assert.equal(balances[0]?.cash, '58.15');
  assert.equal(balances[0]?.buyingPower, '55.25');
  assert.equal(balances[0]?.totalValue, '58.15');
  const positions = await connector.getPositions(context, 'XXXXX86');
  assert.equal(positions.length, 2);
  assert.equal(positions[0]?.symbol, 'NSE:IDEA-EQ');
  assert.equal(positions[0]?.marketValue, '23.7');
  assert.equal(positions[1]?.side, 'short');
  assert.equal(positions[1]?.quantity, '1');
  assert.equal(positions[1]?.unrealizedPnl, '461');
  assert.deepEqual(await connector.getTransactions(context, 'XXXXX86'), []);
});

test('FYERS connector maps token error codes to AUTH_FAILED', async () => {
  const credentials = { clientId: 'APPID-100', accessToken: 'fyers-access-token' };
  const http = new MockHttpClient(() => jsonBody({ s: 'error', code: -16, message: 'invalid token' }));
  const connector = new FyersConnector();
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Tradejini connector reads balances, holdings and positions', async () => {
  const credentials = { apiKey: 'tj-api-key', accessToken: 'tj-access-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, 'Bearer tj-api-key:tj-access-token');
    if (url.pathname === '/v2/api/oms/limits') {
      return jsonBody({ s: 'ok', d: [{ segment: 'NSE', totalCredits: 75000, availMargin: 45230.75, availCash: 45230.75, marginUsed: 29769.25 }] });
    }
    if (url.pathname === '/v2/api/oms/holdings') {
      return jsonBody({ s: 'ok', d: { holdings: [{ symId: 'EQT_RELIANCE_EQ_NSE', qty: 10, avgPrice: 2450.75, saleableQty: 10 }] } });
    }
    if (url.pathname === '/v2/api/oms/positions') {
      return jsonBody({ s: 'ok', d: [{ symId: 'EQT_RELIANCE_EQ_NSE', product: 'mis', netQty: 5, netAvgPrice: 2450.75, realizedPnl: 124.5 }] });
    }
    throw new Error(`Unexpected Tradejini URL: ${url.toString()}`);
  });
  const connector = new TradejiniConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'tradejini-main');
  assert.equal(balances[0]?.cash, '45230.75');
  assert.equal(balances[0]?.buyingPower, '45230.75');
  assert.equal(balances[0]?.totalValue, '75000');
  const positions = await connector.getPositions(context, 'tradejini-main');
  assert.equal(positions.length, 2);
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[1]?.quantity, '5');
  assert.equal(positions[1]?.averagePrice, '2450.75');
  assert.deepEqual(await connector.getTransactions(context, 'tradejini-main'), []);
});

test('bitbank connector reads assets, positions and trade history', async () => {
  const credentials = { apiKey: 'bitbank-key', apiSecret: 'bitbank-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ACCESS-KEY'], 'bitbank-key');
    assert.equal(request.headers?.['ACCESS-NONCE'], '1797336000000');
    assert.ok(request.headers?.['ACCESS-SIGNATURE']);
    if (url.pathname === '/v1/user/assets') {
      return jsonBody({
        success: 1,
        data: {
          assets: [
            { asset: 'btc', free_amount: '0.4', onhand_amount: '0.5', locked_amount: '0.1' },
            { asset: 'jpy', free_amount: '10000', onhand_amount: '15000' },
          ],
        },
      });
    }
    if (url.pathname === '/v1/user/spot/trade_history') {
      return jsonBody({
        success: 1,
        data: {
          trades: [
            { trade_id: 1, pair: 'btc_jpy', side: 'buy', amount: '0.5', price: '10000000', fee_amount_quote: '100', executed_at: 1796119200000 },
          ],
        },
      });
    }
    throw new Error(`Unexpected bitbank URL: ${url.toString()}`);
  });
  const connector = new BitbankConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitbank-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.4');
  assert.equal(balances[0]?.totalValue, '0.5');
  const positions = await connector.getPositions(context, 'bitbank-main');
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.5');
  assert.equal(positions[0]?.currency, 'JPY');
  const transactions = await connector.getTransactions(context, 'bitbank-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.quantity, '0.5');
  assert.equal(transactions[0]?.amount, '5000000');
  assert.equal(transactions[0]?.fee, '100');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('GMO Coin connector reads assets, positions and executions', async () => {
  const credentials = { apiKey: 'gmo-key', apiSecret: 'gmo-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['API-KEY'], 'gmo-key');
    assert.equal(request.headers?.['API-TIMESTAMP'], '1797336000000');
    assert.ok(request.headers?.['API-SIGN']);
    if (url.pathname === '/private/v1/account/assets') {
      return jsonBody({
        status: 0,
        data: [
          { symbol: 'BTC', amount: '0.5', available: '0.4', conversionRate: '10000000' },
          { symbol: 'JPY', amount: '1000', available: '1000', conversionRate: '1' },
        ],
      });
    }
    if (url.pathname === '/private/v1/latestExecutions') {
      return jsonBody({
        status: 0,
        data: {
          list: [
            { executionId: 1, orderId: 2, symbol: 'BTC', side: 'BUY', settleType: 'OPEN', size: '0.1', price: '10000000', lossGain: '0', fee: '100', timestamp: '2026-12-01T10:00:00.000Z' },
          ],
        },
      });
    }
    throw new Error(`Unexpected GMO Coin URL: ${url.toString()}`);
  });
  const connector = new GmocoinConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'gmocoin-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.4');
  assert.equal(balances[0]?.totalValue, '5000000');
  const positions = await connector.getPositions(context, 'gmocoin-main');
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.4');
  const transactions = await connector.getTransactions(context, 'gmocoin-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '1000000');
  assert.equal(transactions[0]?.fee, '100');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Batch 5 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new DhanConnector(), credentials: { accessToken: 'dhan-secret-token' }, secrets: ['dhan-secret-token'] },
    { connector: new FyersConnector(), credentials: { clientId: 'fyers-secret-client', accessToken: 'fyers-secret-token' }, secrets: ['fyers-secret-client', 'fyers-secret-token'] },
    { connector: new TradejiniConnector(), credentials: { apiKey: 'tj-secret-key', accessToken: 'tj-secret-token' }, secrets: ['tj-secret-key', 'tj-secret-token'] },
    { connector: new BitbankConnector(), credentials: { apiKey: 'bitbank-secret-key', apiSecret: 'bitbank-secret-value' }, secrets: ['bitbank-secret-key', 'bitbank-secret-value'] },
    { connector: new GmocoinConnector(), credentials: { apiKey: 'gmo-secret-key', apiSecret: 'gmo-secret-value' }, secrets: ['gmo-secret-key', 'gmo-secret-value'] },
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
        for (const value of entry.secrets) assert.ok(!serialized.includes(value), `${entry.connector.metadata.id} error output must not contain a credential: ${serialized}`);
        return true;
      },
    );
  }
});
