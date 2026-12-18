import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'MOTILAL_OSWAL';
const BASE_URL = 'https://invest.motilaloswal.com/moAPI';

type MotilalOswalCredentials = { apiKey: string; apiSecret?: string; accessToken?: string };

function normalizeCredentials(input: Credentials): MotilalOswalCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : (typeof input.accessToken === 'string' ? input.accessToken.trim() : '');
  if (apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Motilal Oswal credentials require apiKey (or accessToken).', { brokerId: BROKER_ID });
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : undefined;
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : (typeof input.jwt === 'string' ? input.jwt.trim() : undefined);
  return { apiKey, apiSecret, accessToken };
}

async function motilaloswalGet<T>(http: HttpClient, credentials: MotilalOswalCredentials, path: string): Promise<T> {
  const headers: Record<string, string> = { 'X-API-KEY': credentials.apiKey };
  if (credentials.accessToken) headers['Authorization'] = `Bearer ${credentials.accessToken}`;
  return requestJson<T>(http, { url: `${BASE_URL}${path}`, headers }, BROKER_ID, [credentials.apiKey]);
}

interface MotilalOswalHolding { symbol?: string; quantity?: number | string; avgPrice?: number | string; ltp?: number | string }
interface MotilalOswalCash { cash?: number | string; buyingPower?: number | string }

export class MotilalOswalConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Motilal Oswal',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://invest.motilaloswal.com/moAPI/APIDocumentation/Introduction',
    icon: `assets/icons/${BROKER_ID}.svg`,
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Motilal Oswal uses an API key.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await motilaloswalGet<{ data?: MotilalOswalHolding[] }>(request.http, credentials, '/api/v1/holdings');
    if (!data || typeof data !== 'object') throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Motilal Oswal returned no data.', { brokerId: BROKER_ID });
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await motilaloswalGet<{ data?: MotilalOswalHolding[] }>(context.http, credentials, '/api/v1/holdings');
    return [{ id: 'motilal-oswal', brokerId: BROKER_ID, name: 'Motilal Oswal account', type: 'individual', currency: 'INR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await motilaloswalGet<{ data?: MotilalOswalCash }>(context.http, credentials, '/api/v1/funds');
    const now = context.clock().toISOString();
    const cash = optionalDecimalValue(data?.data?.cash) ?? '0';
    const bp = optionalDecimalValue(data?.data?.buyingPower) ?? cash;
    return [{ accountId, brokerId: BROKER_ID, currency: 'INR', cash, buyingPower: bp, marketValue: null, totalValue: null, updatedAt: now, fieldNotes: notes({ marketValue: 'Motilal Oswal funds endpoint does not return a market value.', totalValue: 'Motilal Oswal funds endpoint does not return a total account value.' }) }];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await motilaloswalGet<{ data?: MotilalOswalHolding[] }>(context.http, credentials, '/api/v1/holdings');
    const now = context.clock().toISOString();
    const rows = Array.isArray(data?.data) ? data.data : [];
    return rows.map((p) => {
      const symbol = requireString(BROKER_ID, optionalString(p.symbol), 'holding.symbol');
      const qty = optionalDecimalValue(p.quantity) ?? '0';
      const avg = optionalDecimalValue(p.avgPrice);
      const ltp = optionalDecimalValue(p.ltp);
      return { id: `${accountId}:${symbol}`, accountId, brokerId: BROKER_ID, symbol, name: null, assetClass: 'equity', currency: 'INR', quantity: qty, side: Number(qty) >= 0 ? 'long' as const : 'short' as const, price: ltp, averagePrice: avg, costBasis: null, marketValue: null, unrealizedPnl: null, asOf: now, fieldNotes: notes({ name: 'Motilal Oswal holdings do not include an instrument name.', costBasis: 'Motilal Oswal holdings do not report cost basis.', marketValue: 'Motilal Oswal holdings do not report a market value.', unrealizedPnl: 'Motilal Oswal holdings do not report unrealized profit and loss.' }) };
    });
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
