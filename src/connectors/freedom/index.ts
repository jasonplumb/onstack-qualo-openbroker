import { createHmac } from 'node:crypto';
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

const BROKER_ID = 'FREEDOM';
const BASE_URL = 'https://tradernet.com/api';

type FreedomCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): FreedomCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Freedom24 credentials require apiKey (public key) and apiSecret (private key).', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function freedomGet<T>(
  http: ConnectorContext['http'],
  credentials: FreedomCredentials,
  command: string,
  query?: Record<string, string | number | undefined>,
  clock?: () => Date,
): Promise<T> {
  const timestamp = String(Math.floor((clock?.() ?? new Date()).getTime() / 1000));
  const signature = createHmac('sha256', credentials.apiSecret).update(timestamp).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}/${command}`,
      headers: {
        'X-NtApi-PublicKey': credentials.apiKey,
        'X-NtApi-Timestamp': timestamp,
        'X-NtApi-Sig': signature,
        accept: 'application/json',
      },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** Freedom24 (Tradernet) read-only connector. Uses a self-serve public/private API key pair. */
export class FreedomConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Freedom24',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://freedom24.com/tradernet-api',
    icon: 'assets/icons/FREEDOM.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Freedom24 uses a public/private API key pair.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await freedomGet(request.http, credentials, 'getPositionJson', undefined, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'freedom-main', brokerId: BROKER_ID, name: 'Freedom24 account', type: 'margin', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await freedomGet<{ result?: { ps?: { acc?: unknown } } }>(
      context.http,
      credentials,
      'getPositionJson',
      undefined,
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.result?.ps?.acc) as Array<Record<string, unknown>>) {
      const cash = optionalDecimalValue(row.s) ?? '0';
      if (Number(cash) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.curr, 'acc.curr').toUpperCase(),
        cash,
        buyingPower: cash,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported free cash s in the account currency.',
          buyingPower: 'Reported free cash s.',
          marketValue: 'Freedom24 cash rows do not include position market value.',
          totalValue: 'Freedom24 cash rows do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await freedomGet<{ result?: { ps?: { pos?: unknown } } }>(
      context.http,
      credentials,
      'getPositionJson',
      undefined,
      context.clock,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(response.result?.ps?.pos) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.i, 'pos.i');
      const rawQty = optionalDecimalValue(row.q) ?? '0';
      if (Number(rawQty) === 0) continue;
      const quantity = absDecimal(rawQty);
      const currency = optionalString(row.curr)?.toUpperCase() ?? optionalString(row.base_currency)?.toUpperCase() ?? 'USD';
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.name) ?? symbol,
        assetClass: 'other',
        currency,
        quantity,
        side: rawQty.startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.mkt_price),
        averagePrice: optionalDecimalValue(row.price_a) ?? optionalDecimalValue(row.bal_price_a),
        costBasis: optionalDecimalValue(row.open_bal),
        marketValue: optionalDecimalValue(row.market_value) ?? optionalDecimalValue(row.s),
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          assetClass: 'Freedom24 position rows do not include an asset class.',
          averagePrice: 'Reported price_a or bal_price_a when present.',
          costBasis: 'Reported open_bal when present.',
          marketValue: 'Reported market_value, or s when market_value is absent.',
          unrealizedPnl: 'Freedom24 position snapshot rows do not return unrealized profit and loss.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // The official Tradernet API index lists a trades-history page but does not publish its command schema.
    // No transaction endpoint is called so the connector never uses an unverified request.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Freedom24 API keys are deleted by the user in the API keys section.
  }
}
