import { absDecimal } from '../../core/decimal.js';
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
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  asArray,
  notes,
  optionalDecimalValue,
  optionalString,
  requireString,
} from '../util.js';

const BROKER_ID = 'TRADEJINI';
const BASE_URL = 'https://api.tradejini.com/v2';

type TradejiniCredentials = { apiKey: string; accessToken: string };

function normalizeCredentials(input: Credentials): TradejiniCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (apiKey.length === 0 || accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Tradejini credentials require apiKey and accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, accessToken };
}

type TradejiniEnvelope = { s?: string; msg?: string; d?: unknown };

async function tradejiniGet(
  http: ConnectorContext['http'],
  credentials: TradejiniCredentials,
  path: string,
): Promise<TradejiniEnvelope> {
  const response = await requestJson<TradejiniEnvelope>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { Authorization: `Bearer ${credentials.apiKey}:${credentials.accessToken}`, accept: 'application/json' },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.accessToken],
  );
  if (response.s === 'error') {
    const message = (response.msg ?? '').toLowerCase();
    throw new OpenBrokerError(
      message.includes('unauthorized') ? 'AUTH_FAILED' : 'BROKER_ERROR',
      'Tradejini API returned an error.',
      { brokerId: BROKER_ID },
    );
  }
  return response;
}

/** Tradejini (CubePlus) REST v2 connector, read only. Uses an individual app key and access token. */
export class TradejiniConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Tradejini',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.tradejini.com/docs',
    icon: 'assets/icons/TRADEJINI.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Tradejini uses an app key and access token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await tradejiniGet(request.http, credentials, '/api/oms/limits');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      {
        id: 'tradejini-main',
        brokerId: BROKER_ID,
        name: 'Tradejini account',
        type: 'margin',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tradejiniGet(context.http, credentials, '/api/oms/limits');
    const now = context.clock().toISOString();
    const rows = asArray(response.d) as Array<Record<string, unknown>>;
    const output: Balance[] = [];
    for (const row of rows) {
      const segment = optionalString(row.segment) ?? 'NSE';
      const cash = optionalDecimalValue(row.availCash) ?? '0';
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: optionalDecimalValue(row.availMargin) ?? cash,
        marketValue: null,
        totalValue: optionalDecimalValue(row.totalCredits) ?? cash,
        updatedAt: now,
        fieldNotes: notes({
          currency: 'Tradejini limits are reported in INR.',
          cash: `Reported availCash for segment ${segment}.`,
          buyingPower: `Reported availMargin for segment ${segment}.`,
          marketValue: 'Tradejini limits do not return position market value.',
          totalValue: `Reported totalCredits for segment ${segment}.`,
        }),
      });
    }
    if (output.length > 0) return output;
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash: '0',
        buyingPower: '0',
        marketValue: null,
        totalValue: '0',
        updatedAt: now,
        fieldNotes: notes({ cash: 'Tradejini returned no limit rows.' }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdingsResponse = await tradejiniGet(context.http, credentials, '/api/oms/holdings');
    const positionsResponse = await tradejiniGet(context.http, credentials, '/api/oms/positions');
    const positions: Position[] = [];
    const holdingsData = (holdingsResponse.d ?? {}) as Record<string, unknown>;
    for (const row of asArray(holdingsData.holdings) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.symId, 'holding.symId');
      const quantity = optionalDecimalValue(row.qty) ?? '0';
      if (Number(quantity) === 0) continue;
      positions.push({
        id: `${accountId}:holding:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'equity',
        currency: 'INR',
        quantity: absDecimal(quantity),
        side: quantity.startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: optionalDecimalValue(row.avgPrice),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Tradejini holdings are denominated in INR.',
          price: 'Tradejini holdings do not return a market price.',
          costBasis: 'Tradejini holdings do not return total cost basis.',
          marketValue: 'Tradejini holdings do not return market value.',
          unrealizedPnl: 'Tradejini holdings do not return unrealised profit and loss.',
        }),
      });
    }
    for (const row of asArray(positionsResponse.d) as Array<Record<string, unknown>>) {
      const netQty = optionalDecimalValue(row.netQty) ?? '0';
      if (Number(netQty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symId, 'position.symId');
      positions.push({
        id: `${accountId}:position:${symbol}:${optionalString(row.product) ?? 'day'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'other',
        currency: 'INR',
        quantity: absDecimal(netQty),
        side: netQty.startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: optionalDecimalValue(row.netAvgPrice),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          assetClass: 'Tradejini position rows do not return an asset class.',
          currency: 'Tradejini positions are reported in INR.',
          price: 'Tradejini positions do not return a market price.',
          costBasis: 'Tradejini positions do not return cost basis.',
          marketValue: 'Tradejini positions do not return market value.',
          unrealizedPnl: 'Tradejini positions return realizedPnl only, not unrealised profit and loss.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // Tradejini trades return a time of day only (no date), so a trade row cannot be placed on a transaction date.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tradejini access tokens expire after 24 hours; apps are managed in the developer portal.
  }
}
