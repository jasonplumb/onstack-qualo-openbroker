import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  BitrueConnector,
  BitunixConnector,
  CointrConnector,
  createDefaultRegistry,
  CryptoMktConnector,
  GopaxConnector,
  WooxConnector,
} from '../src/index.js';
import type { Credentials } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');
const TS = '1797336000000';
const BATCH_IDS = ['BITRUE', 'CRYPTOMKT', 'GOPAX', 'WOOX', 'BITUNIX', 'COINTR'];

test('batch 11 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  for (const id of BATCH_IDS) {
    const connector = registry.get(id);
    assert.ok(connector, `${id} is registered`);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('Bitrue connector signs timestamped queries and reads balances, holdings and trades', async () => {
  const credentials: Credentials = { apiKey: 'bt-key', apiSecret: 'bt-secret', symbol: 'BTCUSDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-MBX-APIKEY'], 'bt-key');
    const signature = url.searchParams.get('signature');
    assert.ok(signature);
    const queryWithoutSignature = url.search
      .slice(1)
      .split('&')
      .filter((part) => !part.startsWith('signature='))
      .join('&');
    const expected = createHmac('sha256', 'bt-secret').update(queryWithoutSignature).digest('hex');
    assert.equal(signature, expected);
    assert.equal(url.searchParams.get('timestamp'), TS);
    if (url.pathname === '/api/v1/account') {
      return jsonBody({
        balances: [
          { asset: 'BTC', free: '0.5', locked: '0.1' },
          { asset: 'USDT', free: '1000', locked: '0' },
          { asset: 'DOGE', free: '0', locked: '0' },
        ],
        updateTime: 1796119200000,
      });
    }
    if (url.pathname === '/api/v2/myTrades') {
      assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
      return jsonBody([
        {
          symbol: 'BTCUSDT',
          id: 1,
          tradeId: 28457,
          orderId: 100234,
          price: '60000',
          qty: '0.01',
          commission: '0.00001',
          commissionAsset: 'BTC',
          time: 1796119200000,
          isBuyer: true,
        },
      ]);
    }
    throw new Error(`Unexpected Bitrue URL: ${url.toString()}`);
  });
  const connector = new BitrueConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitrue-main');
  assert.equal(balances.length, 2);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'bitrue-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.6');
  const transactions = await connector.getTransactions(context, 'bitrue-main', { from: '2026-01-01', limit: 10 });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTCUSDT');
  assert.equal(transactions[0]?.quantity, '0.01');
  assert.equal(transactions[0]?.amount, '-600');
  assert.equal(transactions[0]?.fee, '0.00001');
  assert.equal(transactions[0]?.currency, 'BTC');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
  const noSymbol = await connector.getTransactions({ userId: 'u', credentials: { apiKey: 'bt-key', apiSecret: 'bt-secret' }, http, clock }, 'bitrue-main');
  assert.deepEqual(noSymbol, []);
});

test('CryptoMarket connector signs HS256 requests and reads wallet, spot and trade history', async () => {
  const credentials = { apiKey: 'cm-key', apiSecret: 'cm-secret' };
  const http = new MockHttpClient((request, url) => {
    const auth = request.headers?.Authorization;
    assert.ok(auth?.startsWith('HS256 '));
    const decoded = Buffer.from((auth ?? '').slice(6), 'base64').toString('utf8');
    const [apiKey, signature, timestamp] = decoded.split(':');
    assert.equal(apiKey, 'cm-key');
    assert.equal(timestamp, TS);
    const expected = createHmac('sha256', 'cm-secret')
      .update(`GET${url.pathname}${url.search}${TS}`)
      .digest('hex');
    assert.equal(signature, expected);
    if (url.pathname === '/api/3/wallet/balance') {
      return jsonBody([
        { currency: 'BTC', available: '0.5', reserved: '0.1' },
        { currency: 'CLP', available: '10000', reserved: '0' },
      ]);
    }
    if (url.pathname === '/api/3/spot/balance') {
      return jsonBody([
        { currency: 'BTC', available: '0.2', reserved: '0' },
        { currency: 'ETH', available: '1', reserved: '0' },
      ]);
    }
    if (url.pathname === '/api/3/spot/history/trade') {
      return jsonBody([
        {
          id: 1,
          order_id: 2,
          symbol: 'ETHCLP',
          side: 'buy',
          quantity: '0.5',
          price: '1000000',
          fee: '500',
          timestamp: '2026-12-01T10:00:00.000Z',
        },
      ]);
    }
    if (url.pathname === '/api/3/wallet/transactions') {
      return jsonBody([
        {
          id: 2,
          created_at: '2026-12-02T10:00:00.000Z',
          status: 'SUCCESS',
          type: 'DEPOSIT',
          subtype: 'BLOCKCHAIN',
          native: { currency: 'BTC', amount: '0.05', fee: '0.0001' },
        },
        {
          id: 3,
          created_at: '2026-12-03T10:00:00.000Z',
          status: 'PENDING',
          type: 'WITHDRAW',
          subtype: 'BLOCKCHAIN',
          native: { currency: 'BTC', amount: '0.01', fee: '0.0001' },
        },
      ]);
    }
    throw new Error(`Unexpected CryptoMarket URL: ${url.toString()}`);
  });
  const connector = new CryptoMktConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'cryptomkt-main');
  assert.equal(balances.length, 3);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.8');
  assert.equal(balances[0]?.buyingPower, '0.7');
  const positions = await connector.getPositions(context, 'cryptomkt-main');
  assert.deepEqual(positions.map((position) => position.symbol), ['BTC', 'ETH']);
  const transactions = await connector.getTransactions(context, 'cryptomkt-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 3);
  const trade = transactions.find((tx) => tx.id === 'cryptomkt-t-1');
  assert.equal(trade?.type, 'buy');
  assert.equal(trade?.symbol, 'ETHCLP');
  assert.equal(trade?.currency, 'CLP');
  assert.equal(trade?.amount, '-500000');
  assert.equal(trade?.fee, '500');
  const deposit = transactions.find((tx) => tx.id === 'cryptomkt-w-2');
  assert.equal(deposit?.type, 'deposit');
  assert.equal(deposit?.status, 'settled');
  assert.equal(deposit?.amount, '0.05');
  const withdrawal = transactions.find((tx) => tx.id === 'cryptomkt-w-3');
  assert.equal(withdrawal?.type, 'withdrawal');
  assert.equal(withdrawal?.status, 'pending');
  assert.equal(withdrawal?.amount, '-0.01');
});

test('Gopax connector signs base64 HMAC-SHA512 requests and reads balances and trades', async () => {
  const credentials: Credentials = {
    apiKey: 'gp-key',
    apiSecret: Buffer.from('gp-secret').toString('base64'),
    pair: 'BTC-KRW',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['api-key'], 'gp-key');
    assert.equal(request.headers?.timestamp, TS);
    const expected = createHmac('sha512', Buffer.from('gp-secret'))
      .update(`t${TS}GET${url.pathname}`)
      .digest('base64');
    assert.equal(request.headers?.signature, expected);
    if (url.pathname === '/balances') {
      return jsonBody([
        { asset: 'KRW', avail: 1000000, hold: 5000, pendingWithdrawal: 0, lastUpdatedAt: '1796119200000' },
        { asset: 'BTC', avail: '0.5', hold: '0.1', pendingWithdrawal: '0.01', lastUpdatedAt: '1796119200000' },
      ]);
    }
    if (url.pathname === '/trades') {
      assert.equal(url.searchParams.get('tradingPairName'), 'BTC-KRW');
      return jsonBody([
        {
          id: 73953,
          orderId: 453324,
          baseAmount: 3,
          quoteAmount: 3000000,
          fee: 0.0012,
          feeAsset: 'KRW',
          price: 1000000,
          timestamp: '2026-12-01T10:00:00.000Z',
          side: 'buy',
          tradingPairName: 'ZEC-KRW',
        },
      ]);
    }
    throw new Error(`Unexpected Gopax URL: ${url.toString()}`);
  });
  const connector = new GopaxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'gopax-main');
  assert.equal(balances.length, 2);
  assert.equal(balances[1]?.currency, 'BTC');
  assert.equal(balances[1]?.cash, '0.61');
  assert.equal(balances[1]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'gopax-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.61');
  const transactions = await connector.getTransactions(context, 'gopax-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'ZEC-KRW');
  assert.equal(transactions[0]?.currency, 'KRW');
  assert.equal(transactions[0]?.quantity, '3');
  assert.equal(transactions[0]?.amount, '-3000000');
  assert.equal(transactions[0]?.fee, '0.0012');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('WOO X connector signs x-api headers and reads balances, positions and trades', async () => {
  const credentials: Credentials = { apiKey: 'wx-key', apiSecret: 'wx-secret', symbol: 'SPOT_BTC_USDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-api-key'], 'wx-key');
    assert.equal(request.headers?.['x-api-timestamp'], TS);
    const expected = createHmac('sha256', 'wx-secret')
      .update(`${TS}GET${url.pathname}${url.search}`)
      .digest('hex');
    assert.equal(request.headers?.['x-api-signature'], expected);
    if (url.pathname === '/v3/asset/balances') {
      return jsonBody({
        success: true,
        data: {
          holding: [
            {
              token: 'BTC',
              holding: '1.5',
              frozen: '0',
              staked: '0',
              unbonding: '0',
              vault: '0',
              interest: '0',
              earn: '0',
              availableBalance: '1.2',
              timestamp: 1796119200000,
            },
          ],
        },
      });
    }
    if (url.pathname === '/v3/positions') {
      return jsonBody({
        success: true,
        data: {
          positions: [
            {
              symbol: 'PERP_BTC_USDT',
              holding: -2,
              positionSide: 'BOTH',
              averageOpenPrice: 60000,
              markPrice: 61000,
              pnl24H: 10,
              timestamp: 1796119200,
              marginMode: 'CROSS',
              leverage: 10,
            },
          ],
        },
      });
    }
    if (url.pathname === '/v3/trade/transactionHistory') {
      assert.equal(url.searchParams.get('symbol'), 'SPOT_BTC_USDT');
      return jsonBody({
        success: true,
        data: {
          rows: [
            {
              id: 99,
              symbol: 'SPOT_BTC_USDT',
              orderId: 1,
              executedPrice: '60000',
              executedQuantity: '0.01',
              side: 'SELL',
              fee: '0.00001',
              feeAsset: 'BTC',
              realizedPnl: '10',
              executedTimestamp: 1796119200000,
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected WOO X URL: ${url.toString()}`);
  });
  const connector = new WooxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'woox-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '1.5');
  assert.equal(balances[0]?.buyingPower, '1.2');
  const positions = await connector.getPositions(context, 'woox-main');
  assert.equal(positions[0]?.symbol, 'PERP_BTC_USDT');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.price, '61000');
  assert.equal(positions[0]?.averagePrice, '60000');
  assert.equal(positions[0]?.costBasis, '120000');
  assert.equal(positions[0]?.marketValue, '122000');
  assert.equal(positions[0]?.unrealizedPnl, null);
  const transactions = await connector.getTransactions(context, 'woox-main', { from: '2026-01-01', limit: 10 });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.symbol, 'SPOT_BTC_USDT');
  assert.equal(transactions[0]?.amount, '600');
  assert.equal(transactions[0]?.fee, '0.00001');
  assert.equal(transactions[0]?.currency, 'BTC');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Bitunix connector double-hashes signatures and reads account, positions and trades', async () => {
  const credentials: Credentials = { apiKey: 'bu-key', apiSecret: 'bu-secret', marginCoin: 'USDT', symbol: 'BTCUSDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['api-key'], 'bu-key');
    assert.equal(request.headers?.timestamp, TS);
    const nonce = request.headers?.nonce;
    assert.equal(typeof nonce, 'string');
    const entries = [...url.searchParams.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    const queryParams = entries.map(([key, value]) => `${key}${value}`).join('');
    const digest = createHash('sha256').update(`${nonce}${TS}bu-key${queryParams}`).digest('hex');
    const expected = createHash('sha256').update(`${digest}bu-secret`).digest('hex');
    assert.equal(request.headers?.sign, expected);
    if (url.pathname === '/api/v1/futures/account') {
      assert.equal(url.searchParams.get('marginCoin'), 'USDT');
      return jsonBody({
        code: 0,
        data: [
          {
            marginCoin: 'USDT',
            available: '1000',
            frozen: '0',
            margin: '10',
            transfer: '1000',
            positionMode: 'HEDGE',
            crossUnrealizedPNL: '2',
            isolationUnrealizedPNL: '0',
            bonus: '0',
          },
        ],
        msg: 'Success',
      });
    }
    if (url.pathname === '/api/v1/futures/position/get_pending_positions') {
      return jsonBody({
        code: 0,
        data: [
          {
            positionId: '123',
            symbol: 'BTCUSDT',
            qty: '0.5',
            entryValue: '30000',
            side: 'LONG',
            marginMode: 'ISOLATION',
            leverage: 10,
            unrealizedPNL: '1.5',
            avgOpenPrice: '60000',
            ctime: 1796119200000,
            mtime: 1796119200000,
          },
        ],
        msg: 'Success',
      });
    }
    if (url.pathname === '/api/v1/futures/trade/get_history_trades') {
      return jsonBody({
        code: 0,
        data: {
          tradeList: [
            {
              tradeId: '123',
              orderId: '11111',
              qty: '1',
              price: '60000',
              symbol: 'BTCUSDT',
              side: 'BUY',
              fee: '0.01',
              realizedPNL: '1.78',
              ctime: 1796119200000,
            },
          ],
          total: 1,
        },
        msg: 'Success',
      });
    }
    throw new Error(`Unexpected Bitunix URL: ${url.toString()}`);
  });
  const connector = new BitunixConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitunix-main');
  assert.equal(balances[0]?.currency, 'USDT');
  assert.equal(balances[0]?.cash, '1010');
  assert.equal(balances[0]?.buyingPower, '1000');
  const positions = await connector.getPositions(context, 'bitunix-main');
  assert.equal(positions[0]?.symbol, 'BTCUSDT');
  assert.equal(positions[0]?.side, 'long');
  assert.equal(positions[0]?.quantity, '0.5');
  assert.equal(positions[0]?.averagePrice, '60000');
  assert.equal(positions[0]?.costBasis, '30000');
  assert.equal(positions[0]?.marketValue, null);
  assert.equal(positions[0]?.unrealizedPnl, '1.5');
  assert.equal(positions[0]?.currency, 'USDT');
  const transactions = await connector.getTransactions(context, 'bitunix-main', { from: '2026-01-01', limit: 10 });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTCUSDT');
  assert.equal(transactions[0]?.quantity, '1');
  assert.equal(transactions[0]?.price, '60000');
  assert.equal(transactions[0]?.amount, '-60000');
  assert.equal(transactions[0]?.fee, '0.01');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('CoinTR connector signs sorted query strings and reads assets and fills', async () => {
  const credentials: Credentials = { apiKey: 'ct-key', apiSecret: 'ct-secret', passphrase: 'ct-pass', symbol: 'BTCUSDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ACCESS-KEY'], 'ct-key');
    assert.equal(request.headers?.['ACCESS-PASSPHRASE'], 'ct-pass');
    assert.equal(request.headers?.['ACCESS-TIMESTAMP'], TS);
    const expected = createHmac('sha256', 'ct-secret')
      .update(`${TS}GET${url.pathname}${url.search}`)
      .digest('base64');
    assert.equal(request.headers?.['ACCESS-SIGN'], expected);
    if (url.pathname === '/api/v2/spot/account/info') {
      return jsonBody({ code: '00000', message: 'success', data: { userId: 'u', authorities: ['readonly'] } });
    }
    if (url.pathname === '/api/v2/spot/account/assets') {
      assert.equal(url.searchParams.get('assetType'), 'all');
      return jsonBody({
        code: '00000',
        message: 'success',
        data: [
          { coin: 'btc', available: '0.5', frozen: '0.1', locked: '0.01', limitAvailable: '0', uTime: '1796119200000' },
          { coin: 'try', available: '5000', frozen: '0', locked: '0', limitAvailable: '0', uTime: '1796119200000' },
        ],
      });
    }
    if (url.pathname === '/api/v2/spot/trade/fills') {
      assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
      return jsonBody({
        code: '00000',
        msg: 'success',
        data: [
          {
            symbol: 'BTCUSDT',
            orderId: '1',
            tradeId: '2',
            side: 'buy',
            priceAvg: '60000',
            size: '0.01',
            amount: '600',
            feeDetail: { deduction: 'no', feeCoin: 'USDT', totalDeductionFee: '', totalFee: '-0.6' },
            tradeScope: 'taker',
            cTime: '1796119200000',
          },
        ],
      });
    }
    throw new Error(`Unexpected CoinTR URL: ${url.toString()}`);
  });
  const connector = new CointrConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'cointr-main');
  assert.equal(balances.length, 2);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.61');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'cointr-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.61');
  const transactions = await connector.getTransactions(context, 'cointr-main', { from: '2026-01-01', limit: 10 });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTCUSDT');
  assert.equal(transactions[0]?.quantity, '0.01');
  assert.equal(transactions[0]?.amount, '-600');
  assert.equal(transactions[0]?.fee, '0.6');
  assert.equal(transactions[0]?.currency, 'USDT');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
  const noSymbol = await connector.getTransactions({ userId: 'u', credentials: { apiKey: 'ct-key', apiSecret: 'ct-secret', passphrase: 'ct-pass' }, http, clock }, 'cointr-main');
  assert.deepEqual(noSymbol, []);
});
