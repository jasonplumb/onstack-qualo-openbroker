import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  BitoproConnector,
  BlofinConnector,
  BtseConnector,
  BudaConnector,
  createDefaultRegistry,
  DeepcoinConnector,
  OkjConnector,
  RipioConnector,
  ZebpayConnector,
} from '../src/index.js';
import type { Credentials } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

const BATCH_IDS = ['BITOPRO', 'BTSE', 'BLOFIN', 'ZEBPAY', 'RIPIO', 'BUDA', 'DEEPCOIN', 'OKJ'];

test('batch 10 connectors are registered read-only', () => {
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

test('BitoPro connector signs base64 payload headers and reads balance and trades', async () => {
  const credentials: Credentials = { apiKey: 'bo-key', apiSecret: 'bo-secret', email: 'user@example.com', pair: 'btc_twd' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-BITOPRO-APIKEY'], 'bo-key');
    const payload = request.headers?.['X-BITOPRO-PAYLOAD'];
    assert.equal(typeof payload, 'string');
    const decoded = JSON.parse(Buffer.from(payload as string, 'base64').toString('utf8')) as {
      identity: string;
      nonce: number;
    };
    assert.equal(decoded.identity, 'user@example.com');
    assert.equal(decoded.nonce, 1797336000000);
    const expected = createHmac('sha384', 'bo-secret').update(payload as string).digest('hex');
    assert.equal(request.headers?.['X-BITOPRO-SIGNATURE'], expected);
    if (url.pathname === '/v3/accounts/balance') {
      return jsonBody({
        data: [
          { amount: '10001', available: '1.0', currency: 'btc', stake: '0', tradable: true },
          { amount: '30000', available: '2500', currency: 'twd', stake: '0', tradable: true },
        ],
      });
    }
    if (url.pathname === '/v3/orders/trades/btc_twd') {
      return jsonBody({
        data: [
          {
            tradeId: '3109362209',
            orderId: '7977988235',
            price: '530',
            action: 'SELL',
            baseAmount: '0.01',
            quoteAmount: '318',
            fee: '0.0095',
            feeSymbol: 'ETH',
            isTaker: true,
            createdTimestamp: 1796119200000,
          },
        ],
      });
    }
    throw new Error(`Unexpected BitoPro URL: ${url.toString()}`);
  });
  const connector = new BitoproConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitopro-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '10001');
  assert.equal(balances[0]?.buyingPower, '1');
  assert.equal(balances[1]?.currency, 'TWD');
  const positions = await connector.getPositions(context, 'bitopro-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '10001');
  const transactions = await connector.getTransactions(context, 'bitopro-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.symbol, 'BTC-TWD');
  assert.equal(transactions[0]?.quantity, '0.01');
  assert.equal(transactions[0]?.price, '530');
  assert.equal(transactions[0]?.amount, '318');
  assert.equal(transactions[0]?.fee, '0.0095');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('BTSE connector signs request headers and reads assets, positions and wallet history', async () => {
  const credentials = { apiKey: 'btse-key', apiSecret: 'btse-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['request-api'], 'btse-key');
    assert.equal(request.headers?.['request-nonce'], '1797336000000');
    const expected = createHmac('sha384', 'btse-secret')
      .update(`${url.pathname}1797336000000`)
      .digest('hex');
    assert.equal(request.headers?.['request-sign'], expected);
    if (url.pathname === '/public-api/wallet/v1/user/assets') {
      return jsonBody({
        success: true,
        data: [
          { asset: 'BTC', type: 'CRYPTO', totalAmount: '0.5', availableAmount: '0.4' },
          { asset: 'USDT', type: 'FIAT', totalAmount: '0', availableAmount: '0' },
        ],
      });
    }
    if (url.pathname === '/futures/api/v3/trade/positions') {
      return jsonBody([
        {
          symbol: 'BTC-PERP',
          side: 'SELL',
          size: 6,
          entryPrice: 60010,
          markPrice: 60000,
          unrealizedProfitLoss: -12,
          notionalValue: 3600,
          settleWithAsset: 'USD',
          positionId: 'BTC-PERP-USDT',
        },
      ]);
    }
    if (url.pathname === '/public-api/wallet/v1/user/walletHistory') {
      assert.equal(url.searchParams.get('walletType'), 'SPOT');
      assert.equal(url.searchParams.get('asset'), 'BTC');
      return jsonBody({
        success: true,
        data: [
          {
            transactionTime: 1796119200000,
            type: 'DEPOSIT',
            asset: 'BTC',
            netAmount: '0.05',
            fee: '0',
            status: 'COMPLETED',
            transactionRef: 'ref-1',
            description: 'Deposit',
          },
        ],
      });
    }
    throw new Error(`Unexpected BTSE URL: ${url.toString()}`);
  });
  const connector = new BtseConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'btse-main');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'btse-main');
  assert.equal(positions[0]?.symbol, 'BTC-PERP');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '6');
  assert.equal(positions[0]?.price, '60000');
  assert.equal(positions[0]?.averagePrice, '60010');
  assert.equal(positions[0]?.costBasis, '360060');
  assert.equal(positions[0]?.marketValue, '3600');
  assert.equal(positions[0]?.unrealizedPnl, '-12');
  const transactions = await connector.getTransactions(context, 'btse-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.status, 'settled');
  assert.equal(transactions[0]?.amount, '0.05');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('BloFin connector signs ACCESS headers and reads balances, positions and bills', async () => {
  const credentials = { apiKey: 'bf-key', apiSecret: 'bf-secret', passphrase: 'bf-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ACCESS-KEY'], 'bf-key');
    assert.equal(request.headers?.['ACCESS-PASSPHRASE'], 'bf-pass');
    assert.equal(request.headers?.['ACCESS-TIMESTAMP'], '1797336000000');
    const nonce = request.headers?.['ACCESS-NONCE'];
    assert.equal(typeof nonce, 'string');
    const pathWithQuery = `${url.pathname}${url.search}`;
    const hex = createHmac('sha256', 'bf-secret')
      .update(`${pathWithQuery}GET1797336000000${nonce as string}`)
      .digest('hex');
    assert.equal(request.headers?.['ACCESS-SIGN'], Buffer.from(hex, 'utf8').toString('base64'));
    if (url.pathname === '/api/v1/asset/balances') {
      assert.equal(url.searchParams.get('accountType'), 'funding');
      return jsonBody({
        code: '0',
        data: [{ currency: 'USDT', balance: '100', frozen: '0', available: '90', bonus: '0' }],
      });
    }
    if (url.pathname === '/api/v1/account/balance') {
      return jsonBody({
        code: '0',
        data: {
          ts: '1797336000000',
          details: [{ currency: 'USDT', equity: '50', balance: '50', available: '40' }],
        },
      });
    }
    if (url.pathname === '/api/v1/account/positions') {
      return jsonBody({
        code: '0',
        data: [
          {
            positionId: 'pos-1',
            instId: 'BTC-USDT',
            positionSide: 'long',
            positions: '2',
            averagePrice: '60000',
            markPrice: '61000',
            unrealizedPnl: '2000',
          },
        ],
      });
    }
    if (url.pathname === '/api/v1/asset/bills') {
      return jsonBody({
        code: '0',
        data: [
          {
            transferId: 'tr-1',
            currency: 'USDT',
            amount: '25',
            ts: '1796119200000',
            fromAccount: 'funding',
            toAccount: 'futures',
          },
        ],
      });
    }
    throw new Error(`Unexpected BloFin URL: ${url.toString()}`);
  });
  const connector = new BlofinConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'blofin-main');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '150');
  assert.equal(balances[0]?.buyingPower, '130');
  const positions = await connector.getPositions(context, 'blofin-main');
  assert.equal(positions[0]?.symbol, 'BTC-USDT');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.currency, 'USDT');
  assert.equal(positions[0]?.marketValue, '122000');
  assert.equal(positions[0]?.unrealizedPnl, '2000');
  const transactions = await connector.getTransactions(context, 'blofin-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'transfer');
  assert.equal(transactions[0]?.amount, '25');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('ZebPay connector signs query timestamp and reads balance, holdings and filled orders', async () => {
  const credentials: Credentials = { apiKey: 'zp-key', apiSecret: 'zp-secret', symbol: 'BTC-INR' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-auth-apikey'], 'zp-key');
    if (url.pathname === '/api/v2/account/balance') {
      assert.equal(url.searchParams.get('timestamp'), '1797336000000');
      const expected = createHmac('sha256', 'zp-secret').update('timestamp=1797336000000').digest('hex');
      assert.equal(request.headers?.['x-auth-signature'], expected);
      return jsonBody({
        statusCode: 200,
        data: [
          { currency: 'BTC', total: '0.25', free: '0.2', used: '0.05', isFiat: false, updatedAt: 1796119200000 },
          { currency: 'INR', total: '1000', free: '900', used: '100', isFiat: true, updatedAt: 1796119200000 },
        ],
      });
    }
    if (url.pathname === '/api/v2/ex/orders') {
      const queryString = `symbol=BTC-INR&status=FILLED&timestamp=1797336000000`;
      assert.equal(url.search, `?${queryString}`);
      const expected = createHmac('sha256', 'zp-secret').update(queryString).digest('hex');
      assert.equal(request.headers?.['x-auth-signature'], expected);
      return jsonBody({
        statusCode: 200,
        data: {
          items: [
            {
              orderId: 6004295,
              symbol: 'BTC-INR',
              side: 'BUY',
              amount: '0.01',
              filled: '0.01',
              price: '5000000',
              avgExecutedPrice: '4900000',
              fees: '490',
              feeCurrency: 'INR',
              status: 'FILLED',
              timestamp: 1796119200000,
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected ZebPay URL: ${url.toString()}`);
  });
  const connector = new ZebpayConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'zebpay-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.25');
  assert.equal(balances[0]?.buyingPower, '0.2');
  const positions = await connector.getPositions(context, 'zebpay-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.25');
  const transactions = await connector.getTransactions(context, 'zebpay-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.quantity, '0.01');
  assert.equal(transactions[0]?.price, '4900000');
  assert.equal(transactions[0]?.amount, '-49000');
  assert.equal(transactions[0]?.fee, '490');
  assert.equal(transactions[0]?.currency, 'INR');
  const noSymbol = await connector.getTransactions(
    { userId: 'u', credentials: { apiKey: 'zp-key', apiSecret: 'zp-secret' }, http, clock },
    'zebpay-main',
  );
  assert.deepEqual(noSymbol, []);
});

test('Ripio connector signs timestamp requests and reads wallet balances and transactions', async () => {
  const credentials = { apiKey: 'rp-key', apiSecret: 'rp-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.authorization, 'rp-key');
    assert.equal(request.headers?.timestamp, '1797336000000');
    const expected = createHmac('sha256', 'rp-secret')
      .update(`1797336000000GET${url.pathname}`)
      .digest('base64');
    assert.equal(request.headers?.signature, expected);
    if (url.pathname === '/wallet/balance/') {
      return jsonBody({
        error_code: null,
        message: null,
        data: {
          wallet: [
            { currency: 'BTC', currency_internal_id: 1, amount: '0.05', locked_amount: '0.01' },
            { currency: 'ARS', currency_internal_id: 2, amount: '5000', locked_amount: '0' },
          ],
        },
      });
    }
    if (url.pathname === '/wallet/transactions/') {
      return jsonBody({
        error_code: null,
        message: null,
        data: {
          results: [
            {
              id: 12345,
              transaction_type: 'deposit',
              rail: 'crypto',
              status: 'COM',
              from_currency: 'BTC',
              to_currency: 'BTC',
              fee: '0.0001',
              amount_from: '0.05',
              amount_to: '0.0499',
              created_at: '2026-12-01T10:00:00Z',
            },
            {
              id: 12346,
              transaction_type: 'swap',
              rail: null,
              status: 'PEN',
              from_currency: 'ARS',
              to_currency: 'BTC',
              fee: null,
              amount_from: '1000',
              amount_to: '0.001',
              created_at: '2026-12-02T10:00:00Z',
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected Ripio URL: ${url.toString()}`);
  });
  const connector = new RipioConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'ripio-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.06');
  assert.equal(balances[0]?.buyingPower, '0.05');
  const positions = await connector.getPositions(context, 'ripio-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.06');
  const transactions = await connector.getTransactions(context, 'ripio-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0]?.type, 'other');
  assert.equal(transactions[0]?.status, 'pending');
  assert.equal(transactions[1]?.type, 'deposit');
  assert.equal(transactions[1]?.status, 'settled');
  assert.equal(transactions[1]?.amount, '0.0499');
  assert.equal(transactions[1]?.fee, '0.0001');
});

test('Buda connector signs SBTC headers and reads balances and traded orders', async () => {
  const credentials: Credentials = { apiKey: 'bd-key', apiSecret: 'bd-secret', market: 'btc-clp' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-SBTC-APIKEY'], 'bd-key');
    assert.equal(request.headers?.['X-SBTC-NONCE'], '1797336000000000');
    const expected = createHmac('sha384', 'bd-secret')
      .update(`GET ${url.pathname}${url.search} 1797336000000000`)
      .digest('hex');
    assert.equal(request.headers?.['X-SBTC-SIGNATURE'], expected);
    if (url.pathname === '/api/v2/balances') {
      return jsonBody({
        balances: [
          {
            id: 'btc',
            amount: ['0.5', 'BTC'],
            available_amount: ['0.4', 'BTC'],
            frozen_amount: ['0.1', 'BTC'],
            pending_withdraw_amount: ['0', 'BTC'],
          },
          {
            id: 'clp',
            amount: ['10000', 'CLP'],
            available_amount: ['10000', 'CLP'],
            frozen_amount: ['0', 'CLP'],
            pending_withdraw_amount: ['0', 'CLP'],
          },
        ],
      });
    }
    if (url.pathname === '/api/v2/markets/btc-clp/orders') {
      assert.equal(url.searchParams.get('state'), 'traded');
      return jsonBody({
        orders: [
          {
            id: 55,
            created_at: '2026-12-01T10:00:00.000Z',
            market_id: 'BTC-CLP',
            type: 'Bid',
            state: 'traded',
            traded_amount: ['0.01', 'BTC'],
            total_exchanged: ['500000', 'CLP'],
            limit: ['50000000', 'CLP'],
            paid_fee: ['250', 'CLP'],
            fee_currency: 'CLP',
          },
        ],
      });
    }
    throw new Error(`Unexpected Buda URL: ${url.toString()}`);
  });
  const connector = new BudaConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'buda-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'buda-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'buda-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTC-CLP');
  assert.equal(transactions[0]?.quantity, '0.01');
  assert.equal(transactions[0]?.price, '50000000');
  assert.equal(transactions[0]?.amount, '-500000');
  assert.equal(transactions[0]?.fee, '250');
});

test('DeepCoin connector signs DC headers and reads balances, positions and order history', async () => {
  const credentials = { apiKey: 'dc-key', apiSecret: 'dc-secret', passphrase: 'dc-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['DC-ACCESS-KEY'], 'dc-key');
    assert.equal(request.headers?.['DC-ACCESS-PASSPHRASE'], 'dc-pass');
    assert.equal(request.headers?.['DC-ACCESS-TIMESTAMP'], '2026-12-15T12:00:00.000Z');
    const pathWithQuery = `${url.pathname}${url.search}`;
    const expected = createHmac('sha256', 'dc-secret')
      .update(`2026-12-15T12:00:00.000ZGET${pathWithQuery}`)
      .digest('base64');
    assert.equal(request.headers?.['DC-ACCESS-SIGN'], expected);
    if (url.pathname === '/deepcoin/account/balances') {
      const instType = url.searchParams.get('instType');
      if (instType === 'SPOT') {
        return jsonBody({ code: '0', data: [{ ccy: 'USDT', bal: '100', frozenBal: '0', availBal: '90' }] });
      }
      return jsonBody({ code: '0', data: [{ ccy: 'USDT', bal: '50', frozenBal: '0', availBal: '40' }] });
    }
    if (url.pathname === '/deepcoin/account/positions') {
      assert.equal(url.searchParams.get('instType'), 'SWAP');
      return jsonBody({
        code: '0',
        data: [
          {
            instId: 'BTC-USDT-SWAP',
            posId: '1000587858872759',
            posSide: 'long',
            pos: '2',
            avgPx: '97603',
            lastPx: '98120',
            unrealizedProfit: '100.5',
            ccy: 'USDT',
          },
        ],
      });
    }
    if (url.pathname === '/deepcoin/trade/orders-history') {
      const instType = url.searchParams.get('instType');
      if (instType === 'SPOT') {
        return jsonBody({
          code: '0',
          data: [
            {
              instId: 'BTC-USDT',
              ordId: 'ord-1',
              side: 'sell',
              accFillSz: '0.5',
              avgPx: '98000',
              fee: '-0.1',
              feeCcy: 'USDT',
              fillTime: '1796119200000',
              state: 'filled',
            },
          ],
        });
      }
      return jsonBody({ code: '0', data: [] });
    }
    throw new Error(`Unexpected DeepCoin URL: ${url.toString()}`);
  });
  const connector = new DeepcoinConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'deepcoin-main');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '150');
  assert.equal(balances[0]?.buyingPower, '130');
  const positions = await connector.getPositions(context, 'deepcoin-main');
  assert.equal(positions[0]?.symbol, 'BTC-USDT-SWAP');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.currency, 'USDT');
  assert.equal(positions[0]?.price, '98120');
  assert.equal(positions[0]?.unrealizedPnl, '100.5');
  const transactions = await connector.getTransactions(context, 'deepcoin-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.symbol, 'BTC-USDT');
  assert.equal(transactions[0]?.quantity, '0.5');
  assert.equal(transactions[0]?.price, '98000');
  assert.equal(transactions[0]?.amount, '49000');
  assert.equal(transactions[0]?.status, 'settled');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('OKJ connector signs OK-ACCESS headers and reads balances, positions and bills', async () => {
  const credentials = { apiKey: 'okj-key', apiSecret: 'okj-secret', passphrase: 'okj-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['OK-ACCESS-KEY'], 'okj-key');
    assert.equal(request.headers?.['OK-ACCESS-PASSPHRASE'], 'okj-pass');
    assert.equal(request.headers?.['OK-ACCESS-TIMESTAMP'], '2026-12-15T12:00:00.000Z');
    const pathWithQuery = `${url.pathname}${url.search}`;
    const expected = createHmac('sha256', 'okj-secret')
      .update(`2026-12-15T12:00:00.000ZGET${pathWithQuery}`)
      .digest('base64');
    assert.equal(request.headers?.['OK-ACCESS-SIGN'], expected);
    if (url.pathname === '/api/v5/account/balance') {
      return jsonBody({
        code: '0',
        data: [{ totalEq: '1000', details: [{ ccy: 'BTC', cashBal: '0.1', eq: '0.1', availEq: '0.09', eqUsd: '9000' }] }],
      });
    }
    if (url.pathname === '/api/v5/account/positions') {
      return jsonBody({
        code: '0',
        data: [
          {
            instId: 'BTC-JPY',
            posSide: 'short',
            pos: '0.2',
            avgPx: '9000000',
            markPx: '8900000',
            upl: '20000',
            notionalUsd: '12000',
          },
        ],
      });
    }
    if (url.pathname === '/api/v5/account/bills-archive') {
      assert.equal(url.searchParams.get('instType'), 'SPOT');
      return jsonBody({
        code: '0',
        data: [
          {
            billId: 'bill-1',
            instType: 'SPOT',
            instId: 'BTC-JPY',
            type: '2',
            subType: '1',
            ts: '1796119200000',
            balChg: '-90000',
            sz: '0.01',
            px: '9000000',
            ccy: 'JPY',
            fee: '-90',
          },
          {
            billId: 'bill-2',
            type: '1',
            subType: '1',
            ts: '1796119100000',
            balChg: '1000',
            ccy: 'JPY',
            fee: '0',
          },
        ],
      });
    }
    throw new Error(`Unexpected OKJ URL: ${url.toString()}`);
  });
  const connector = new OkjConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'okj-main');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.1');
  assert.equal(balances[0]?.buyingPower, '0.09');
  const positions = await connector.getPositions(context, 'okj-main');
  assert.equal(positions[0]?.symbol, 'BTC-JPY');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '0.2');
  assert.equal(positions[0]?.currency, 'JPY');
  assert.equal(positions[0]?.costBasis, '1800000');
  assert.equal(positions[0]?.marketValue, '12000');
  const transactions = await connector.getTransactions(context, 'okj-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  const bill1 = transactions.find((tx) => tx.id === 'okj-bill-1');
  const bill2 = transactions.find((tx) => tx.id === 'okj-bill-2');
  assert.equal(bill1?.type, 'buy');
  assert.equal(bill1?.quantity, '0.01');
  assert.equal(bill1?.price, '9000000');
  assert.equal(bill1?.amount, '-90000');
  assert.equal(bill1?.fee, '-90');
  assert.equal(bill2?.type, 'transfer');
  assert.equal(bill2?.amount, '1000');
});
