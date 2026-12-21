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

const BROKER_ID = 'INDEXA';
const BASE_URL = 'https://api.indexacapital.com';

type IndexaCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): IndexaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Indexa credentials require apiKey (read-only personal token).', { brokerId: BROKER_ID });
  }
  return { apiKey };
}

async function indexaGet<T>(http: ConnectorContext['http'], credentials: IndexaCredentials, path: string): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { 'X-AUTH-TOKEN': credentials.apiKey, accept: 'application/json' } },
    BROKER_ID,
    [credentials.apiKey],
  );
}

function flattenPositions(portfolio: Record<string, unknown>): Array<Record<string, unknown>> {
  const positions: Array<Record<string, unknown>> = [];
  for (const account of asArray(portfolio.instrument_accounts) as Array<Record<string, unknown>>) {
    for (const position of asArray(account.positions) as Array<Record<string, unknown>>) {
      positions.push(position);
    }
  }
  return positions;
}

/** Indexa Capital read-only connector. Uses a self-serve read-only personal token (GET only). */
export class IndexaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Indexa Capital',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://indexacapital.com/en/api-rest-v1',
    icon: 'assets/icons/INDEXA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Indexa uses a personal read-only token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await indexaGet(request.http, credentials, '/users/me');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await indexaGet<{ accounts?: unknown }>(context.http, credentials, '/users/me');
    const accounts: Account[] = [];
    for (const row of asArray(response.accounts) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.account_number, 'account.account_number');
      const kind = (optionalString(row.type) ?? '').toLowerCase();
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: `Indexa ${kind === 'pension' ? 'pension' : 'fund'} account ${id}`,
        type: kind === 'pension' ? 'retirement' : 'other',
        currency: 'EUR',
        isDemo: false,
        status: (optionalString(row.status) ?? '').toLowerCase() === 'active' ? 'active' : 'unknown',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'indexa-main', brokerId: BROKER_ID, name: 'Indexa account', type: 'other', currency: 'EUR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await indexaGet<{ portfolio?: Record<string, unknown> }>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/portfolio`,
    );
    const portfolio = response.portfolio ?? {};
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'EUR',
        cash: optionalDecimalValue(portfolio.cash_amount) ?? '0',
        buyingPower: null,
        marketValue: optionalDecimalValue(portfolio.instruments_amount),
        totalValue: optionalDecimalValue(portfolio.total_amount),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'Indexa accounts are denominated in EUR.',
          cash: 'Reported portfolio.cash_amount.',
          buyingPower: 'Indexa portfolio summary does not return buying power.',
          marketValue: 'Reported portfolio.instruments_amount.',
          totalValue: 'Reported portfolio.total_amount.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await indexaGet<{ portfolio?: Record<string, unknown> }>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/portfolio`,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of flattenPositions(response as Record<string, unknown>)) {
      const instrument = (row.instrument ?? {}) as Record<string, unknown>;
      const symbol = optionalString(instrument.isin_code) ?? optionalString(instrument.name);
      if (symbol === null) continue;
      const titles = optionalDecimalValue(row.titles);
      if (titles === null || Number(titles) === 0) continue;
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(instrument.name) ?? symbol,
        assetClass: 'fund',
        currency: 'EUR',
        quantity: titles.startsWith('-') ? titles.slice(1) : titles,
        side: titles.startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.price),
        averagePrice: null,
        costBasis: null,
        marketValue: optionalDecimalValue(row.amount),
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Indexa positions are denominated in EUR.',
          symbol: 'Indexa positions use the instrument ISIN code, or the instrument name when the ISIN is absent.',
          averagePrice: 'Indexa portfolio does not report an average cost per unit.',
          costBasis: 'Indexa portfolio does not report per-position cost basis.',
          marketValue: 'Reported position amount.',
          unrealizedPnl: 'Indexa portfolio does not report unrealized profit and loss per position.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // Indexa API REST v1 documents users, accounts, portfolio, performance and fiscal results, but no transaction-history endpoint.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Indexa tokens are deleted by the user in User settings > Applications.
  }
}
