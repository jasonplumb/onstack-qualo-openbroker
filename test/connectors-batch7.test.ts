import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  BitpandaConnector,
  BitvavoConnector,
  CoinmateConnector,
  CoinexConnector,
  FuturaConnector,
  HitbtcConnector,
  MercadoBitcoinConnector,
  RevolutxConnector,
  RobinhoodCryptoConnector,
  SmcConnector,
  StoxkartConnector,
  TradesmartConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

function ed25519Pem(): string {
  const { privateKey } = generateKeyPairSync('ed25519');
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

const BATCH_IDS = [
  'BITPANDA',
  'REVOLUTX',
  'ROBINHOOD_CRYPTO',
  'MERCADO_BITCOIN',
  'BITVAVO',
  'STOXKART',
  'SMC',
  'TRADESMART',
  'FUTURA',
  'HITBTC',
  'COINMATE',
  'COINEX',
];

test('batch 7 connectors are registered read-only', () => {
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

test('Bitpanda connector reads portfolio and operations', async () => {
  const credentials = { apiKey: 'bp-key' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-api-key'], 'bp-key');
    if (url.pathname === '/v1/portfolio') {
      return jsonBody({
        data: [
          { asset_id: 'BTC', balance: '0.5', available_balance: '0.4', average_buy_price: { value: '40000' }, invested_amount: { value: '20000' }, currency_balance: { value: '21000' }, total_return: { value: '1000' } },
          { asset_id: 'EUR', balance: '100', available_balance: '100' },
        ],
      });
    }
    if (url.pathname === '/v1/operations') {
      return jsonBody({
        data: [
          { id: 'op1', transaction_type: 'deposit', flow: 'incoming', asset_amount: { value: '0.5', asset_id: 'BTC', currency_id: 'EUR' }, fee_amount: { value: '0' }, credited_at: '2026-12-01T10:00:00.000Z' },
        ],
      });
    }
    throw new Error(`Unexpected Bitpanda URL: ${url.toString()}`);
  });
  const connector = new BitpandaConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitpanda-main');
  assert.equal(balances.length, 2);
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  assert.equal(balances[0]?.totalValue, '21000');
  const positions = await connector.getPositions(context, 'bitpanda-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.assetClass, 'crypto');
  assert.equal(positions[0]?.averagePrice, '40000');
  assert.equal(positions[0]?.costBasis, '20000');
  assert.equal(positions[0]?.unrealizedPnl, '1000');
  const transactions = await connector.getTransactions(context, 'bitpanda-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.symbol, 'BTC');
  assert.equal(transactions[0]?.quantity, '0.5');
  assert.equal(transactions[0]?.currency, 'EUR');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Revolut X connector signs requests and reads balances and transactions', async () => {
  const credentials = { apiKey: 'rx-key', privateKey: ed25519Pem() };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-Revx-API-Key'], 'rx-key');
    assert.equal(request.headers?.['X-Revx-Timestamp'], '1797336000000');
    assert.ok(request.headers?.['X-Revx-Signature']);
    if (url.pathname === '/api/1.0/balances') {
      return jsonBody([
        { currency: 'BTC', available: '0.4', reserved: '0.1', total: '0.5' },
        { currency: 'EUR', available: '100', total: '100' },
      ]);
    }
    if (url.pathname === '/api/1.0/transactions') {
      return jsonBody([
        { id: 'tx1', status: 'completed', type: 'deposit', destination: { amount: '0.2', currency: 'BTC' }, created_date: '2026-12-01T10:00:00.000Z' },
      ]);
    }
    throw new Error(`Unexpected Revolut X URL: ${url.toString()}`);
  });
  const connector = new RevolutxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'revolutx-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'revolutx-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'revolutx-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '0.2');
  assert.equal(transactions[0]?.currency, 'BTC');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Robinhood Crypto connector reads accounts, holdings and order executions', async () => {
  const credentials = { apiKey: 'rh-key', privateKey: ed25519Pem() };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-api-key'], 'rh-key');
    assert.ok(request.headers?.['x-timestamp']);
    assert.ok(request.headers?.['x-signature']);
    if (url.pathname === '/api/v2/crypto/trading/accounts/') {
      return jsonBody({ results: [{ account_number: 'RH1', buying_power: '500', buying_power_currency: 'USD' }] });
    }
    if (url.pathname === '/api/v2/crypto/trading/holdings/') {
      assert.equal(url.searchParams.get('account_number'), 'RH1');
      return jsonBody({ results: [{ asset_code: 'BTC', total_quantity: '0.25', quantity_available_for_trading: '0.2' }] });
    }
    if (url.pathname === '/api/v2/crypto/trading/orders/') {
      assert.equal(url.searchParams.get('account_number'), 'RH1');
      return jsonBody({
        results: [
          {
            id: 'ord1',
            symbol: 'BTC',
            side: 'buy',
            state: 'filled',
            average_price: '50000',
            filled_asset_quantity: '0.1',
            created_at: '2026-12-01T10:00:00.000Z',
            executions: [{ id: 'ex1', effective_price: '50000', quantity: '0.1', timestamp: '2026-12-01T10:00:00.000Z' }],
          },
        ],
      });
    }
    throw new Error(`Unexpected Robinhood URL: ${url.toString()}`);
  });
  const connector = new RobinhoodCryptoConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'RH1');
  const balances = await connector.getBalances(context, 'RH1');
  assert.equal(balances[0]?.cash, '500');
  const positions = await connector.getPositions(context, 'RH1');
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.25');
  const transactions = await connector.getTransactions(context, 'RH1', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.quantity, '0.1');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Mercado Bitcoin connector exchanges client credentials and reads accounts and balances', async () => {
  const credentials = { apiKey: 'mb-key', apiSecret: 'mb-secret' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/oauth2/token') {
      assert.equal(request.method, 'POST');
      assert.ok(request.headers?.authorization?.startsWith('Basic '));
      return jsonBody({ access_token: 'mb-token' });
    }
    assert.equal(request.headers?.Authorization, 'Bearer mb-token');
    if (url.pathname === '/api/v4/accounts') {
      return jsonBody([{ id: 'acc1', name: 'MB account', currency: 'BRL' }]);
    }
    if (url.pathname === '/api/v4/accounts/acc1/balances') {
      return jsonBody([
        { symbol: 'BTC', available: '0.5', on_hold: '0.1', total: '0.6' },
        { symbol: 'BRL', available: '100', total: '100' },
      ]);
    }
    throw new Error(`Unexpected Mercado Bitcoin URL: ${url.toString()}`);
  });
  const connector = new MercadoBitcoinConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'acc1');
  const balances = await connector.getBalances(context, 'acc1');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'acc1');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.deepEqual(await connector.getTransactions(context, 'acc1'), []);
});

test('Bitvavo connector signs requests and reads balance and history', async () => {
  const credentials = { apiKey: 'bv-key', apiSecret: 'bv-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['Bitvavo-Access-Key'], 'bv-key');
    assert.ok(request.headers?.['Bitvavo-Access-Signature']);
    if (url.pathname === '/v2/balance') {
      return jsonBody([
        { symbol: 'BTC', available: '0.4', inOrder: '0.1' },
        { symbol: 'EUR', available: '100', inOrder: '0' },
      ]);
    }
    if (url.pathname === '/v2/account/history') {
      return jsonBody({ items: [{ id: 'h1', type: 'buy', symbol: 'BTC-EUR', amount: '0.1', price: '50000', timestamp: 1796119200000 }] });
    }
    throw new Error(`Unexpected Bitvavo URL: ${url.toString()}`);
  });
  const connector = new BitvavoConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitvavo-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'bitvavo-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'bitvavo-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.quantity, '0.1');
  assert.equal(transactions[0]?.price, '50000');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

function stoxkartLikeTest(
  name: string,
  connector: Connector,
  credentials: Credentials,
  basePath: string,
): Promise<void> {
  return (async () => {
    const http = new MockHttpClient((request, url) => {
      assert.equal(request.headers?.['X-Access-Token'], `${basePath}-token`);
      assert.equal(request.headers?.['X-Platform'], 'api');
      assert.equal(request.headers?.['X-Api-Key'], `${basePath}-key`);
      if (url.pathname === '/funds') {
        return jsonBody({ status: 'Ok', data: { cash: '1000', available_limit: '900', net: '1100' } });
      }
      if (url.pathname === '/portfolio/holdings') {
        return jsonBody({ status: 'Ok', data: [{ symbol: 'SBIN', exchange: 'NSE', quantity: 10, last_trade_price: 245, average_price: 240 }] });
      }
      if (url.pathname === '/portfolio/positions') {
        return jsonBody({ status: 'Ok', data: [{ token: '123', exchange: 'NSE', net_quantity: 5, net_average_price: 100, last_trade_price: 110, product_type: 'MIS', net_value: 550, mark_to_market: 50 }] });
      }
      if (url.pathname === '/reports/trade-book') {
        return jsonBody({ status: 'Ok', data: [{ trade_id: 't1', symbol: 'SBIN', action: 'buy', quantity: 2, price: 245, order_date_time: '2026-12-01 10:00:00' }] });
      }
      throw new Error(`Unexpected ${name} URL: ${url.toString()}`);
    });
    await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
    const context = { userId: 'u', credentials, http, clock };
    const balances = await connector.getBalances(context, `${basePath}-main`);
    assert.equal(balances[0]?.cash, '1000');
    assert.equal(balances[0]?.totalValue, '1100');
    const positions = await connector.getPositions(context, `${basePath}-main`);
    assert.equal(positions.length, 2);
    assert.equal(positions[0]?.symbol, 'SBIN');
    assert.equal(positions[0]?.marketValue, '2450');
    assert.equal(positions[1]?.symbol, '123');
    assert.equal(positions[1]?.marketValue, '550');
    const transactions = await connector.getTransactions(context, `${basePath}-main`, { from: '2026-01-01' });
    assert.equal(transactions[0]?.type, 'buy');
    assert.equal(transactions[0]?.amount, '-490');
    assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
  })();
}

test('Stoxkart connector reads funds, holdings, positions and trades', async () => {
  await stoxkartLikeTest('Stoxkart', new StoxkartConnector(), { apiKey: 'stoxkart-key', accessToken: 'stoxkart-token' }, 'stoxkart');
});

test('SMC connector reads funds, holdings, positions and trades', async () => {
  await stoxkartLikeTest('SMC', new SmcConnector(), { apiKey: 'smc-key', accessToken: 'smc-token' }, 'smc');
});

test('TradeSmart connector reads limits, holdings, positions and trades', async () => {
  const credentials = { apiKey: 'ts-key', apiSecret: 'ts-secret', userId: 'U1', accessToken: 'ts-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, 'Bearer ts-token');
    const body = typeof request.body === 'string' ? request.body : '';
    assert.ok(body.startsWith('jData='));
    const payload = JSON.parse(body.slice('jData='.length)) as Record<string, unknown>;
    if (url.pathname === '/NorenWClientAPIv2/UserDetails') {
      assert.equal(payload.uid, 'U1');
      return jsonBody({ stat: 'Ok' });
    }
    if (url.pathname === '/NorenWClientAPIv2/Limits') {
      return jsonBody({ stat: 'Ok', cash: '1000', daycash: '900' });
    }
    if (url.pathname === '/NorenWClientAPIv2/Holdings') {
      return jsonBody({ stat: 'Ok', exch_tsym: [{ exch: 'NSE', tsym: 'SBIN', token: '1', pp: 240, lp: 245, cname: 'State Bank' }], holdqty: 10 });
    }
    if (url.pathname === '/NorenWClientAPIv2/PositionBook') {
      return jsonBody([{ exch: 'NSE', tsym: 'SBIN', netqty: 5, netavgprc: 100, lp: 110, prd: 'MIS' }]);
    }
    if (url.pathname === '/NorenWClientAPIv2/TradeBook') {
      return jsonBody([{ norenordno: 'o1', tsym: 'SBIN', qty: 2, prc: 245, trantype: 'B', norentm: '2026-12-01 10:00:00' }]);
    }
    throw new Error(`Unexpected TradeSmart URL: ${url.toString()}`);
  });
  const connector = new TradesmartConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'tradesmart-main');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '900');
  const positions = await connector.getPositions(context, 'tradesmart-main');
  assert.equal(positions.length, 2);
  assert.equal(positions[0]?.symbol, 'SBIN');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.marketValue, '2450');
  assert.equal(positions[1]?.symbol, 'SBIN');
  assert.equal(positions[1]?.quantity, '5');
  const transactions = await connector.getTransactions(context, 'tradesmart-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-490');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Futura connector reads balance and closed trades', async () => {
  const credentials = { apiKey: 'fut-key' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, 'Bearer fut-key');
    if (url.pathname === '/api/public/v1/account/balance') {
      return jsonBody({ success: true, data: { balance: '1000', balance_bonus: '0', balance_demo: '0', currency: 'USD' } });
    }
    if (url.pathname === '/api/public/v1/trades') {
      return jsonBody({
        success: true,
        data: {
          trades: [
            { id: 'tr1', asset: 'EURUSD', direction: 'call', amount: '100', entry_price: '1.1', exit_price: '1.11', profit: '80', result: 'win', opened_at: '2026-12-01T09:00:00.000Z', closed_at: '2026-12-01T10:00:00.000Z' },
          ],
          next_cursor: null,
        },
      });
    }
    throw new Error(`Unexpected Futura URL: ${url.toString()}`);
  });
  const connector = new FuturaConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.currency, 'USD');
  const balances = await connector.getBalances(context, 'futura-main');
  assert.equal(balances[0]?.cash, '1000');
  assert.deepEqual(await connector.getPositions(context, 'futura-main'), []);
  const transactions = await connector.getTransactions(context, 'futura-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'EURUSD');
  assert.equal(transactions[0]?.amount, '80');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('HitBTC connector reads wallet balances and spot trade history', async () => {
  const credentials = { apiKey: 'hit-key', apiSecret: 'hit-secret' };
  const expectedAuth = `Basic ${Buffer.from('hit-key:hit-secret').toString('base64')}`;
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, expectedAuth);
    if (url.pathname === '/api/3/wallet/balance') {
      return jsonBody([
        { currency: 'BTC', available: '0.5', reserved: '0.1' },
        { currency: 'USDT', available: '100', reserved: '0' },
      ]);
    }
    if (url.pathname === '/api/3/spot/history/trade') {
      return jsonBody([{ id: 't1', symbol: 'BTCUSDT', side: 'sell', quantity: '0.2', price: '50000', fee: '10', timestamp: 1796119200000 }]);
    }
    throw new Error(`Unexpected HitBTC URL: ${url.toString()}`);
  });
  const connector = new HitbtcConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'hitbtc-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'hitbtc-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'hitbtc-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '10000');
  assert.equal(transactions[0]?.fee, '10');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Coinmate connector signs requests and reads balances and transaction history', async () => {
  const credentials = { clientId: 'cm-client', publicKey: 'cm-pub', privateKey: 'cm-priv' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-Coinmate-Client-ID'], 'cm-client');
    assert.equal(request.headers?.['X-Coinmate-Public-Key'], 'cm-pub');
    assert.ok(request.headers?.['X-Coinmate-Nonce']);
    assert.ok(request.headers?.['X-Coinmate-Signature']);
    if (url.pathname === '/api/balances') {
      return jsonBody({ error: false, data: { BTC: { balance: '0.5', reserved: '0.1' }, EUR: { balance: '100', reserved: '0' } } });
    }
    if (url.pathname === '/api/transactionHistory') {
      return jsonBody({ error: false, data: [{ transactionId: 't1', type: 'buy', currencyPair: 'BTC_EUR', currency: 'EUR', amount: '0.1', price: '50000', fee: '5', timestamp: 1796119200000 }] });
    }
    throw new Error(`Unexpected Coinmate URL: ${url.toString()}`);
  });
  const connector = new CoinmateConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'coinmate-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'coinmate-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'coinmate-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTC_EUR');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.fee, '5');
});

test('CoinEx connector reads spot balances, deposits and withdrawals', async () => {
  const credentials = { apiKey: 'cx-key', apiSecret: 'cx-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-COINEX-KEY'], 'cx-key');
    assert.ok(request.headers?.['X-COINEX-SIGN']);
    assert.ok(request.headers?.['X-COINEX-TIMESTAMP']);
    if (url.pathname === '/v2/assets/spot/balance') {
      return jsonBody({ code: 0, data: [{ ccy: 'BTC', available: '0.5', frozen: '0.1' }, { ccy: 'USDT', available: '100', frozen: '0' }] });
    }
    if (url.pathname === '/v2/assets/deposit-history') {
      return jsonBody({ code: 0, data: [{ deposit_id: 'd1', created_at: 1796119200000, ccy: 'BTC', amount: '0.2' }] });
    }
    if (url.pathname === '/v2/assets/withdraw') {
      return jsonBody({ code: 0, data: [{ withdraw_id: 'w1', created_at: 1796119200000, ccy: 'BTC', amount: '0.1', actual_amount: '0.099', tx_fee: '0.001' }] });
    }
    throw new Error(`Unexpected CoinEx URL: ${url.toString()}`);
  });
  const connector = new CoinexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'coinex-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'coinex-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'coinex-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '0.2');
  assert.equal(transactions[1]?.type, 'withdrawal');
  assert.equal(transactions[1]?.amount, '-0.1');
  assert.equal(transactions[1]?.fee, '0.001');
});

test('Batch 7 connectors map auth errors and never echo credentials', async () => {
  const revolutxKey = ed25519Pem();
  const robinhoodKey = ed25519Pem();
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new BitpandaConnector(), credentials: { apiKey: 'bp-secret-key' }, secrets: ['bp-secret-key'] },
    { connector: new RevolutxConnector(), credentials: { apiKey: 'rx-secret-key', privateKey: revolutxKey }, secrets: ['rx-secret-key', revolutxKey] },
    { connector: new RobinhoodCryptoConnector(), credentials: { apiKey: 'rh-secret-key', privateKey: robinhoodKey }, secrets: ['rh-secret-key', robinhoodKey] },
    { connector: new MercadoBitcoinConnector(), credentials: { apiKey: 'mb-secret-key', apiSecret: 'mb-secret-value' }, secrets: ['mb-secret-key', 'mb-secret-value'] },
    { connector: new BitvavoConnector(), credentials: { apiKey: 'bv-secret-key', apiSecret: 'bv-secret-value' }, secrets: ['bv-secret-key', 'bv-secret-value'] },
    { connector: new StoxkartConnector(), credentials: { apiKey: 'sk-secret-key', accessToken: 'sk-secret-token' }, secrets: ['sk-secret-key', 'sk-secret-token'] },
    { connector: new SmcConnector(), credentials: { apiKey: 'smc-secret-key', accessToken: 'smc-secret-token' }, secrets: ['smc-secret-key', 'smc-secret-token'] },
    { connector: new TradesmartConnector(), credentials: { apiKey: 'ts-secret-key', apiSecret: 'ts-secret-value', userId: 'U1', accessToken: 'ts-secret-token' }, secrets: ['ts-secret-key', 'ts-secret-value', 'ts-secret-token'] },
    { connector: new FuturaConnector(), credentials: { apiKey: 'fut-secret-token' }, secrets: ['fut-secret-token'] },
    { connector: new HitbtcConnector(), credentials: { apiKey: 'hit-secret-key', apiSecret: 'hit-secret-value' }, secrets: ['hit-secret-key', 'hit-secret-value'] },
    { connector: new CoinmateConnector(), credentials: { clientId: 'cm-client-id', publicKey: 'cm-public-key', privateKey: 'cm-private-value' }, secrets: ['cm-client-id', 'cm-public-key', 'cm-private-value'] },
    { connector: new CoinexConnector(), credentials: { apiKey: 'cx-secret-key', apiSecret: 'cx-secret-value' }, secrets: ['cx-secret-key', 'cx-secret-value'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}`, errorMessage: `invalid ${secret}` }, 401));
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
