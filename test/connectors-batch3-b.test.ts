import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BackpackConnector,
  BithumbConnector,
  BitmartConnector,
  CoincheckConnector,
  CoinoneConnector,
  DeribitConnector,
  IndependentReserveConnector,
  KorbitConnector,
  LbankConnector,
  PhemexConnector,
  UpbitConnector,
  XtConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('Upbit connector reads accounts and done orders', async () => {
  const credentials = { apiKey: 'upbit-key', apiSecret: 'upbit-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.ok(String(request.headers?.Authorization).startsWith('Bearer '));
    if (url.pathname === '/v1/accounts') {
      return jsonBody([{ currency: 'BTC', balance: '0.5', locked: '0.1', avg_buy_price: '50000000', unit_currency: 'KRW' }]);
    }
    if (url.pathname === '/v1/orders') {
      return jsonBody([{ uuid: 'u1', market: 'KRW-BTC', side: 'ask', price: '50000000', executed_volume: '0.1', executed_funds: '5000000', paid_fee: '2500', created_at: '2026-12-01T10:00:00Z' }]);
    }
    throw new Error(`Unexpected Upbit URL: ${url.toString()}`);
  });
  const connector = new UpbitConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'upbit-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const transactions = await connector.getTransactions(context, 'upbit-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '5000000');
  assert.equal(transactions[0]?.currency, 'KRW');
});

test('Bithumb connector reads accounts and done orders', async () => {
  const credentials = { apiKey: 'bithumb-key', apiSecret: 'bithumb-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.ok(String(request.headers?.Authorization).startsWith('Bearer '));
    if (url.pathname === '/v1/accounts') {
      return jsonBody([{ currency: 'BTC', balance: '0.5', locked: '0.1', avg_buy_price: '50000000', unit_currency: 'KRW' }]);
    }
    if (url.pathname === '/v1/orders') {
      return jsonBody([{ uuid: 'u1', market: 'KRW-BTC', side: 'bid', price: '50000000', executed_volume: '0.1', executed_funds: '5000000', paid_fee: '2500', created_at: '2026-12-01T10:00:00Z' }]);
    }
    throw new Error(`Unexpected Bithumb URL: ${url.toString()}`);
  });
  const connector = new BithumbConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'bithumb-main'))[0]?.cash, '0.5');
  const transactions = await connector.getTransactions(context, 'bithumb-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000000');
});

test('Coinone connector reads balances and completed orders', async () => {
  const credentials = { apiKey: 'coinone-key', apiSecret: 'coinone-secret', quoteCurrency: 'KRW', targetCurrency: 'BTC' };
  const http = new MockHttpClient((request, url) => {
    assert.ok(request.headers?.['X-COINONE-PAYLOAD']);
    assert.ok(request.headers?.['X-COINONE-SIGNATURE']);
    if (url.pathname === '/v2.1/account/balance/all') {
      return jsonBody({ result: 'success', error_code: '0', balances: [{ currency: 'btc', available: '0.5', limit: '0.5', average_price: '50000000' }] });
    }
    if (url.pathname === '/v2.1/order/completed_orders') {
      return jsonBody({ result: 'success', completed_orders: [{ order_id: 'o1', side: 'sell', qty: '0.1', executed_qty: '0.1', average_price: '50000000', quote_currency: 'KRW', target_currency: 'BTC', fee: '2500', completed_at: 1796119200000 }] });
    }
    throw new Error(`Unexpected Coinone URL: ${url.toString()}`);
  });
  const connector = new CoinoneConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'coinone-main'))[0]?.cash, '0.5');
  const transactions = await connector.getTransactions(context, 'coinone-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.symbol, 'KRW-BTC');
  assert.equal(transactions[0]?.amount, '5000000');
});

test('Korbit connector reads balances and my trades', async () => {
  const credentials = { apiKey: 'korbit-key', apiSecret: 'korbit-secret', symbol: 'btc_krw' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-KAPI-KEY'], credentials.apiKey);
    assert.ok(url.searchParams.get('signature'));
    if (url.pathname === '/v2/balance') {
      return jsonBody({ success: true, data: [{ currency: 'btc', balance: '0.5', available: '0.4', tradeInUse: '0.1', withdrawalInUse: '0', avgPrice: '50000000' }] });
    }
    if (url.pathname === '/v2/myTrades') {
      return jsonBody({ success: true, data: [{ symbol: 'btc_krw', tradeId: 52, side: 'buy', price: '50000000', qty: '0.1', amt: '5000000', tradedAt: 1796119200000, feeCurrency: 'krw', feeQty: '2500' }] });
    }
    throw new Error(`Unexpected Korbit URL: ${url.toString()}`);
  });
  const connector = new KorbitConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'korbit-main'))[0]?.buyingPower, '0.4');
  const transactions = await connector.getTransactions(context, 'korbit-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000000');
  assert.equal(transactions[0]?.currency, 'KRW');
});

test('Coincheck connector reads balances and trade history', async () => {
  const credentials = { apiKey: 'coincheck-key', apiSecret: 'coincheck-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ACCESS-KEY'], credentials.apiKey);
    assert.ok(request.headers?.['ACCESS-SIGNATURE']);
    if (url.pathname === '/api/accounts/balance') {
      return jsonBody({ success: true, jpy: '100000', btc: '0.5', btc_reserved: '0.1' });
    }
    if (url.pathname === '/api/exchange/orders/transactions') {
      return jsonBody({ success: true, transactions: [{ id: 1, pair: 'btc_jpy', side: 'sell', amount: '0.1', price: '15000000', fee: '0', created_at: '2026-12-01T10:00:00Z' }] });
    }
    throw new Error(`Unexpected Coincheck URL: ${url.toString()}`);
  });
  const connector = new CoincheckConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'coincheck-main');
  assert.equal(balances.find((b) => b.currency === 'BTC')?.buyingPower, '0.4');
  assert.equal((await connector.getPositions(context, 'coincheck-main')).length, 2);
  const transactions = await connector.getTransactions(context, 'coincheck-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '1500000');
  assert.equal(transactions[0]?.currency, 'JPY');
});

test('Backpack connector reads capital, positions and fills', async () => {
  const credentials = { apiKey: 'backpack-public-key', apiSecret: Buffer.alloc(32, 7).toString('base64') };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-API-Key'], credentials.apiKey);
    assert.ok(request.headers?.['X-Signature']);
    if (url.pathname === '/api/v1/capital') {
      return jsonBody({ BTC: { available: '0.4', locked: '0.1', staked: '0.05' }, USDT: { available: '0', locked: '0', staked: '0' } });
    }
    if (url.pathname === '/api/v1/position') {
      return jsonBody([{ symbol: 'BTC-PERP', netQty: '-1', netCost: '-50000', markPrice: '49000', unrealizedPnl: '1000' }]);
    }
    if (url.pathname === '/wapi/v1/history/fills') {
      return jsonBody([{ fillId: 'f1', symbol: 'BTC_USDT', side: 'Bid', price: '50000', quantity: '0.1', fee: '0.01', feeSymbol: 'USDT', timestamp: 1796119200000 }]);
    }
    throw new Error(`Unexpected Backpack URL: ${url.toString()}`);
  });
  const connector = new BackpackConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'backpack-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.55');
  const positions = await connector.getPositions(context, 'backpack-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.costBasis, '50000');
  assert.equal(positions[0]?.marketValue, '49000');
  const transactions = await connector.getTransactions(context, 'backpack-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
});

test('Deribit connector reads summaries, positions and transaction log', async () => {
  const credentials = { apiKey: 'deribit-client', apiSecret: 'deribit-secret' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/api/v2/public/auth') {
      assert.equal(url.searchParams.get('grant_type'), 'client_credentials');
      return jsonBody({ result: { access_token: 'deribit-token', expires_in: 3600 } });
    }
    assert.equal(request.headers?.Authorization, 'Bearer deribit-token');
    if (url.pathname === '/api/v2/private/get_account_summaries') {
      return jsonBody({ result: [{ currency: 'BTC', balance: '0.5', equity: '0.6', available_funds: '0.4', margin_balance: '0.55' }] });
    }
    if (url.pathname === '/api/v2/private/get_positions') {
      return jsonBody({ result: [{ instrument_name: 'BTC-PERPETUAL', direction: 'sell', size: '100', average_price: '50000', mark_price: '49000', floating_profit_loss: '50' }] });
    }
    if (url.pathname === '/api/v2/private/get_transaction_log') {
      return jsonBody({ result: { logs: [{ id: 1, type: 'deposit', currency: 'BTC', amount: '0.5', fee: '0', timestamp: 1796119200000, description: 'Deposit' }] } });
    }
    throw new Error(`Unexpected Deribit URL: ${url.toString()}`);
  });
  const connector = new DeribitConnector();
  assert.equal(connector.metadata.authType, 'oauth');
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'deribit-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.totalValue, '0.6');
  const positions = await connector.getPositions(context, 'deribit-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '100');
  const transactions = await connector.getTransactions(context, 'deribit-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '0.5');
});

test('BitMart connector reads wallet and trades', async () => {
  const credentials = { apiKey: 'bitmart-key', apiSecret: 'bitmart-secret', memo: 'memo1' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-BM-KEY'], credentials.apiKey);
    assert.ok(request.headers?.['X-BM-SIGN']);
    if (url.pathname === '/spot/v1/wallet') {
      return jsonBody({ code: 1000, data: { wallet: [{ id: 'BTC', available: '0.4', frozen: '0.1', name: 'Bitcoin' }] } });
    }
    if (url.pathname === '/spot/v4/query/trades') {
      return jsonBody({ code: 1000, data: [{ tradeId: 't1', symbol: 'BTC_USDT', side: 'buy', price: '50000', qty: '0.1', quoteQty: '5000', fee: '0.01', feeCurrency: 'USDT', tradeTime: 1796119200000 }] });
    }
    throw new Error(`Unexpected BitMart URL: ${url.toString()}`);
  });
  const connector = new BitmartConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'bitmart-main'))[0]?.cash, '0.5');
  const transactions = await connector.getTransactions(context, 'bitmart-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
});

test('LBank connector reads wallet, positions and trade history', async () => {
  const credentials = { apiKey: 'lbank-key', apiSecret: 'lbank-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ex-api-key'], credentials.apiKey);
    assert.ok(request.headers?.['ex-signature']);
    if (url.pathname === '/api/v3/account/wallet-balance') {
      return jsonBody({ code: '0', data: [{ accountId: 1, currencyWalletList: [{ currency: 'usdt', walletBalance: '100', availableBalance: '80', equity: '100' }] }] });
    }
    if (url.pathname === '/api/v3/position/list') {
      return jsonBody({ code: '0', data: [{ symbol: 'BTC-USDT', side: 'long', qty: '1', avgPrice: '50000', markPrice: '49000', positionStatus: 'OPEN', settleCoin: 'USDT', unrealizedPnl: '1000' }] });
    }
    if (url.pathname === '/api/v3/order/user/trade-history') {
      return jsonBody({ code: '0', data: [{ execId: 'e1', symbol: 'BTC-USDT', side: 'BUY', execPrice: '50000', execQty: '0.1', execValue: '5000', execFee: '0.01', execTime: 1796119200000, settleCoin: 'USDT' }] });
    }
    throw new Error(`Unexpected LBank URL: ${url.toString()}`);
  });
  const connector = new LbankConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'lbank-main'))[0]?.cash, '100');
  const positions = await connector.getPositions(context, 'lbank-main');
  assert.equal(positions[0]?.quantity, '1');
  assert.equal(positions[0]?.marketValue, '49000');
  const transactions = await connector.getTransactions(context, 'lbank-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.amount, '-5000');
});

test('XT connector reads balances and spot trades', async () => {
  const credentials = { apiKey: 'xt-key', apiSecret: 'xt-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['validate-appkey'], credentials.apiKey);
    assert.ok(request.headers?.['validate-signature']);
    if (url.pathname === '/v4/balances') {
      return jsonBody({ rc: 0, result: { assets: [{ currency: 'btc', availableAmount: '0.4', frozenAmount: '0.1', totalAmount: '0.5' }] } });
    }
    if (url.pathname === '/v4/trade') {
      return jsonBody({ rc: 0, result: { list: [{ id: 1, symbol: 'btc_usdt', orderSide: 'SELL', price: '50000', quantity: '0.1', quoteQty: '5000', fee: '0.01', feeCurrency: 'USDT', createdTime: 1796119200000 }] } });
    }
    throw new Error(`Unexpected XT URL: ${url.toString()}`);
  });
  const connector = new XtConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'xt-main'))[0]?.cash, '0.5');
  assert.equal((await connector.getPositions(context, 'xt-main'))[0]?.quantity, '0.5');
  const transactions = await connector.getTransactions(context, 'xt-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '5000');
});

test('Phemex connector reads account positions and spot trades', async () => {
  const credentials = { apiKey: 'phemex-key', apiSecret: 'phemex-secret', currency: 'USD', symbol: 'BTCUSDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-phemex-access-token'], credentials.apiKey);
    assert.ok(request.headers?.['x-phemex-request-signature']);
    if (url.pathname === '/accounts/accountPositions') {
      return jsonBody({
        code: 0,
        data: {
          account: { accountId: 1, currency: 'USD', accountBalanceEv: 1000000000000, totalUsedBalanceEv: 200000000000 },
          positions: [{ symbol: 'BTCUSD', currency: 'USD', side: 'Short', size: '100', avgEntryPrice: '50000', markPrice: '49000', posCost: '50000' }],
        },
      });
    }
    if (url.pathname === '/exchange/spot/order/trades') {
      return jsonBody({ code: 0, data: { rows: [{ execId: 'e1', symbol: 'BTCUSDT', side: 'buy', price: '50000', baseQty: '0.1', quoteQty: '5000', fee: '0.01', feeCurrency: 'USDT', timestamp: 1796119200000 }] } });
    }
    throw new Error(`Unexpected Phemex URL: ${url.toString()}`);
  });
  const connector = new PhemexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'phemex-main');
  assert.equal(balances[0]?.cash, '10000');
  assert.equal(balances[0]?.buyingPower, '8000');
  const positions = await connector.getPositions(context, 'phemex-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.costBasis, '50000');
  assert.equal(positions[0]?.marketValue, '4900000');
  const transactions = await connector.getTransactions(context, 'phemex-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
});

test('Independent Reserve connector reads accounts, balances and transactions', async () => {
  const credentials = { apiKey: 'ir-key', apiSecret: 'ir-secret' };
  const http = new MockHttpClient((request, url) => {
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    assert.equal(body.apiKey, credentials.apiKey);
    assert.equal(typeof body.signature, 'string');
    if (url.pathname === '/Private/GetAccounts') {
      return jsonBody([{ AccountGuid: 'guid-btc', AccountStatus: 'Active', CurrencyCode: 'BTC', TotalBalance: '0.5', AvailableBalance: '0.4' }]);
    }
    if (url.pathname === '/Private/GetTransactions') {
      return jsonBody([{ CorrelationId: 'c1', CreatedTimestampUtc: '2026-12-01T10:00:00Z', SettleTimestampUtc: '2026-12-02T10:00:00Z', Credit: '0', Debit: '100', CurrencyCode: 'AUD', Type: 'Withdrawal', Status: 'Complete' }]);
    }
    throw new Error(`Unexpected Independent Reserve URL: ${url.toString()}`);
  });
  const connector = new IndependentReserveConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'guid-btc');
  const balances = await connector.getBalances(context, 'guid-btc');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const transactions = await connector.getTransactions(context, 'guid-btc', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-100');
  assert.equal(transactions[0]?.status, 'settled');
});
