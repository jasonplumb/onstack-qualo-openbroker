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
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'FIO';
const BASE_URL = 'https://fioapi.fio.cz/v1/rest';

type FioCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): FioCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Fio credentials require apiKey (Fio API token).', { brokerId: BROKER_ID });
  }
  return { apiKey };
}

interface FioResponse {
  accountStatement?: {
    info?: Record<string, unknown>;
    transactionList?: { transaction?: unknown };
  };
}

function column(row: Record<string, unknown>, name: string): string | null {
  const cell = row[name];
  if (typeof cell !== 'object' || cell === null) return null;
  const value = (cell as Record<string, unknown>).value;
  if (typeof value === 'number') return String(value);
  return optionalString(value);
}

function fioDate(value: string | null): string | null {
  if (value === null) return null;
  const match = /^(\d{4}-\d{2}-\d{2})([+-]\d{4})?$/.exec(value.trim());
  if (match === null) return null;
  const date = match[1] as string;
  const offset = match[2];
  const iso = offset === undefined ? `${date}T00:00:00Z` : `${date}T00:00:00${offset.slice(0, 3)}:${offset.slice(3)}`;
  return new Date(Date.parse(iso)).toISOString();
}

async function fioGet(
  http: ConnectorContext['http'],
  token: string,
  fromDate: string | null,
  toDate: string,
): Promise<FioResponse> {
  const path =
    fromDate === null
      ? `${BASE_URL}/last/${encodeURIComponent(token)}/transactions.json`
      : `${BASE_URL}/periods/${encodeURIComponent(token)}/${fromDate}/${toDate}/transactions.json`;
  const response = await requestJson<FioResponse>(http, { url: path, headers: { accept: 'application/json' } }, BROKER_ID, [token]);
  if (typeof response !== 'object' || response === null || response.accountStatement === undefined) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Fio did not return an accountStatement.', { brokerId: BROKER_ID });
  }
  return response;
}

/** Fio banka API connector, read only. Uses a self-serve Internetbanking token with the account monitoring permission. */
export class FioConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Fio banka',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.fio.cz/bankovni-sluzby/api-bankovnictvi',
    icon: 'assets/icons/FIO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Fio uses an API token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await fioGet(request.http, credentials.apiKey, null, '');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await fioGet(context.http, credentials.apiKey, null, '');
    const info = response.accountStatement?.info ?? {};
    const currency = optionalString(info.currency)?.toUpperCase() ?? 'CZK';
    return [
      {
        id: 'fio-main',
        brokerId: BROKER_ID,
        name: optionalString(info.iban) ?? optionalString(info.statementId) ?? 'Fio bank account',
        type: 'cash',
        currency,
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await fioGet(context.http, credentials.apiKey, null, '');
    const info = response.accountStatement?.info ?? {};
    const balance = optionalDecimalValue(info.closingBalance) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(info.currency)?.toUpperCase() ?? 'CZK',
        cash: balance,
        buyingPower: balance,
        marketValue: null,
        totalValue: balance,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported closingBalance from the latest account statement.',
          buyingPower: 'Reported closingBalance.',
          marketValue: 'Fio API is a bank-account API and returns no securities positions.',
          totalValue: 'Reported closingBalance.',
        }),
      },
    ];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    // The Fio API covers bank account statements, not securities positions.
    return [];
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const fromDate = range.fromMs === null ? null : new Date(range.fromMs).toISOString().slice(0, 10);
    const toDate = new Date(range.toMs ?? context.clock().getTime()).toISOString().slice(0, 10);
    const response = await fioGet(context.http, credentials.apiKey, fromDate, toDate);
    const info = response.accountStatement?.info ?? {};
    const statementCurrency = optionalString(info.currency)?.toUpperCase() ?? 'CZK';
    const rows = asArray(response.accountStatement?.transactionList?.transaction) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const row of rows) {
      const dateValue = fioDate(column(row, 'column0'));
      if (dateValue === null) continue;
      const idValue = column(row, 'column22') ?? column(row, 'column17') ?? `${dateValue}-${output.length}`;
      const amount = optionalDecimalValue(column(row, 'column1'));
      const typeText = column(row, 'column8');
      const negative = amount !== null && amount.startsWith('-');
      const description = column(row, 'column16') ?? column(row, 'column7') ?? typeText ?? 'Fio transaction';
      output.push({
        id: `fio-${idValue}`,
        accountId,
        brokerId: BROKER_ID,
        type: negative ? 'withdrawal' : 'deposit',
        status: 'settled',
        symbol: null,
        name: description,
        currency: column(row, 'column14')?.toUpperCase() ?? statementCurrency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate: requireIsoTimestamp(BROKER_ID, dateValue, 'transaction.column0'),
        settlementDate: null,
        description,
        fieldNotes: notes({
          type: 'Fio transaction type is mapped to withdrawal for negative amounts and deposit for positive amounts.',
          symbol: 'Fio transactions are bank account movements and have no security symbol.',
          quantity: 'Fio transactions report a cash amount, not a unit quantity.',
          price: 'Fio transactions do not report a price per unit.',
          costBasis: 'Fio transactions do not report cost basis.',
          amount: 'Reported column1 (Objem).',
          fee: 'Fio transactions do not report a separate fee.',
          settlementDate: 'Fio transactions do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Fio tokens are deleted by the user in Internetbanking (Settings > API).
  }
}
