import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BitpandaConnector,
  CapitalComConnector,
  CoinJarConnector,
  CoinSpotConnector,
  DhanConnector,
  DnseConnector,
  FivePaisaConnector,
  FyersConnector,
  IciciDirectConnector,
  IndependentReserveConnector,
  InnovestXConnector,
  KotakConnector,
  PaytmMoneyConnector,
  SsiConnector,
  TcbsConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

function mkTest(name: string, Connector: new () => any, creds: Record<string, string>, path: string, body: unknown) {
  // placeholder
}

test('new batch connectors are registered and connect with mocked responses', async () => {
  // CoinSpot
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/api/v2/ro/balances') return jsonBody({ balances: [{ name: 'BTC', balance: 1 }] });
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new CoinSpotConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', apiSecret: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
    const ctx = { userId: 'u', credentials: { apiKey: 'k', apiSecret: 's' }, http, clock };
    const accs = await c.listAccounts(ctx);
    assert.equal(accs.length, 1);
    const bals = await c.getBalances(ctx, accs[0]!.id);
    assert.equal(bals.length, 1);
    const pos = await c.getPositions(ctx, accs[0]!.id);
    assert.equal(pos.length, 1);
  }
  // Independent Reserve
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/Private/GetAccounts') return jsonBody([{ CurrencyCode: 'XBT', Balance: 1, AvailableBalance: 1 }]);
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new IndependentReserveConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', apiSecret: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // CoinJar
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/accounts') return jsonBody([{ id: 'a1', currency: 'BTC', balance: '1', available: '1' }]);
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new CoinJarConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Bitpanda
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/v1/account/balance') return jsonBody({ data: [{ cryptocurrency: 'BTC', total: '1', available: '1' }] });
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new BitpandaConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // InnovestX
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/v1/account/balances') return jsonBody({ balances: [{ asset: 'BTC', total: '1', free: '1' }] });
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new InnovestXConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', apiSecret: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Dhan
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/v2/holdings') return jsonBody([]);
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new DhanConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { accessToken: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Fyers
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/api/v3/holdings') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new FyersConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { accessToken: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // 5paisa
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/VendorsAPI/Service1.svc/V3/Holding') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new FivePaisaConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { accessToken: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // ICICI Direct
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/portfolio/holdings') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new IciciDirectConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { appKey: 'k', sessionToken: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Kotak
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/portfolio/v1/holdings') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new KotakConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { accessToken: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Paytm Money
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/orders/v1/holdings') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new PaytmMoneyConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { accessToken: 'tok' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // SSI
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/api/v1/Trading/AccountBalance') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new SsiConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', apiSecret: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // DNSE
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/api/v1/portfolio/assets') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new DnseConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', apiSecret: 's' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // TCBS
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/v1/portfolio') return jsonBody({});
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new TcbsConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
  // Capital.com
  {
    const http = new MockHttpClient((_r, url) => {
      if (url.pathname === '/api/v1/session') return { status: 200, headers: { CST: 'c', 'X-SECURITY-TOKEN': 't' }, data: {} };
      if (url.pathname === '/api/v1/accounts') return jsonBody([]);
      throw new Error(`Unexpected URL: ${url.toString()}`);
    });
    const c = new CapitalComConnector();
    const conn = await c.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', login: 'u', password: 'p' } }, http, clock });
    assert.equal(conn.status, 'connected');
  }
});
