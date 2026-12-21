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

const BROKER_ID = 'FYERS';
const BASE_URL = 'https://api-t1.fyers.in/api/v3';
const AUTH_CODES = new Set([-8, -15, -16, -17]);

type FyersCredentials = { clientId: string; accessToken: string };

function normalizeCredentials(input: Credentials): FyersCredentials {
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (clientId.length === 0 || accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'FYERS credentials require clientId (app id) and accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { clientId, accessToken };
}

type FyersEnvelope = { s?: string; code?: number; message?: string } & Record<string, unknown>;

async function fyersGet(
  http: ConnectorContext['http'],
  credentials: FyersCredentials,
  path: string,
): Promise<FyersEnvelope> {
  const response = await requestJson<FyersEnvelope>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { Authorization: `${credentials.clientId}:${credentials.accessToken}`, accept: 'application/json' },
    },
    BROKER_ID,
    [credentials.clientId, credentials.accessToken],
  );
  if (response.s !== 'ok') {
    const code = typeof response.code === 'number' ? response.code : 0;
    throw new OpenBrokerError(
      AUTH_CODES.has(code) ? 'AUTH_FAILED' : 'BROKER_ERROR',
      'FYERS API returned an error.',
      { brokerId: BROKER_ID, details: { brokerCode: code } },
    );
  }
  return response;
}

/** FYERS API v3 connector, read only. Uses a self-serve individual app id and access token. */
export class FyersConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'FYERS',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://fyers.in/api-docs/v3/api/',
    icon: 'assets/icons/FYERS.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'FYERS uses an individual app id and access token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await fyersGet(request.http, credentials, '/profile');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const profile = await fyersGet(context.http, credentials, '/profile');
    const data = (profile.data ?? {}) as Record<string, unknown>;
    const id = optionalString(data.fy_id) ?? 'fyers-main';
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: optionalString(data.name) ?? `FYERS ${id}`,
        type: 'margin',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await fyersGet(context.http, credentials, '/funds');
    const rows = asArray(response.fund_limit) as Array<Record<string, unknown>>;
    const pick = (id: number): string | null => {
      const row = rows.find((item) => Number(item.id) === id);
      return row === undefined ? null : optionalDecimalValue(row.equityAmount);
    };
    const cash = pick(3) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: pick(10) ?? cash,
        marketValue: null,
        totalValue: pick(1) ?? cash,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'FYERS reports the capital ledger in INR.',
          cash: 'Reported Clear Balance (fund_limit id 3, equityAmount).',
          buyingPower: 'Reported Available Balance (fund_limit id 10, equityAmount).',
          marketValue: 'FYERS funds do not split position market value; pledged value is in the Collaterals row (id 5).',
          totalValue: 'Reported Total Balance (fund_limit id 1, equityAmount).',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdingsResponse = await fyersGet(context.http, credentials, '/holdings');
    const positionsResponse = await fyersGet(context.http, credentials, '/positions');
    const positions: Position[] = [];
    for (const row of asArray(holdingsResponse.holdings) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.symbol, 'holding.symbol');
      const quantity = optionalDecimalValue(row.remainingQuantity) ?? optionalDecimalValue(row.quantity) ?? '0';
      if (Number(quantity) === 0) continue;
      positions.push({
        id: `${accountId}:holding:${optionalString(row.isin) ?? symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: optionalString(row.holdingType) === 'MF' ? 'fund' : 'equity',
        currency: 'INR',
        quantity: absDecimal(quantity),
        side: quantity.startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.ltp),
        averagePrice: optionalDecimalValue(row.costPrice),
        costBasis: null,
        marketValue: optionalDecimalValue(row.marketVal),
        unrealizedPnl: optionalDecimalValue(row.pl),
        asOf: now,
        fieldNotes: notes({
          currency: 'FYERS holdings are denominated in INR.',
          quantity: 'Reported remainingQuantity, or quantity when remainingQuantity is absent.',
          costBasis: 'FYERS holdings do not return total cost basis.',
          marketValue: 'Reported marketVal.',
          unrealizedPnl: 'Reported pl.',
        }),
      });
    }
    for (const row of asArray(positionsResponse.netPositions) as Array<Record<string, unknown>>) {
      const netQty = optionalDecimalValue(row.netQty) ?? '0';
      if (Number(netQty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      positions.push({
        id: `${accountId}:position:${optionalString(row.id) ?? symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'other',
        currency: 'INR',
        quantity: absDecimal(netQty),
        side: netQty.startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.ltp),
        averagePrice: optionalDecimalValue(row.netAvg) ?? optionalDecimalValue(row.avgPrice),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: optionalDecimalValue(row.unrealized_profit),
        asOf: now,
        fieldNotes: notes({
          assetClass: 'FYERS net positions do not return an asset class.',
          currency: 'FYERS net positions are reported in INR.',
          costBasis: 'FYERS positions do not return cost basis.',
          marketValue: 'FYERS positions do not return market value.',
          unrealizedPnl: row.unrealized_profit === undefined ? 'FYERS did not return unrealized_profit.' : 'Reported unrealized_profit.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // The FYERS public reference lists a Ledger Report, but its request path and HTTP method are not stated on the page.
    // No ledger request is made so the connector never calls an unverified endpoint shape.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // FYERS access tokens expire daily at 06:30 IST; apps are managed in the FYERS API dashboard.
  }
}
