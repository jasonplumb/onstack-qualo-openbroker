import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AssetClass,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Order,
  OrderLeg,
  OrderQuery,
  OrderSide,
  OrderStatus,
  OrderType,
  Position,
  TimeInForce,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireDecimalValue,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'INTERACTIVE_BROKERS';
const FLEX_BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';

type IbkrCredentials = Credentials & { token: string; queryId: string };

function normalizeCredentials(input: Credentials): IbkrCredentials {
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  const queryId = typeof input.queryId === 'string' ? input.queryId.trim() : '';
  if (token.length === 0 || queryId.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Interactive Brokers credentials require token and queryId.',
      { brokerId: BROKER_ID },
    );
  }
  return { token, queryId };
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttrs(text: string): Record<string, string> {
  const output: Record<string, string> = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    output[match[1]!] = decodeXml(match[2]!);
  }
  return output;
}

function elements(xml: string, tag: string): Record<string, string>[] {
  const re = new RegExp(`<${tag}(?=[\\s/>])([^>]*?)(?:/>|>[\\s\\S]*?</${tag}>)`, 'g');
  const output: Record<string, string>[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) output.push(parseAttrs(match[1] ?? ''));
  return output;
}

function tagText(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
  if (match === null) return null;
  const text = decodeXml(match[1] ?? '').trim();
  return text.length > 0 ? text : null;
}

function safeFlexError(message: string, credentials: IbkrCredentials): string {
  return message.split(credentials.token).join('[redacted]').slice(0, 300);
}

async function fetchReport(
  http: HttpClient,
  credentials: IbkrCredentials,
  overrides: Record<string, string | number | undefined> = {},
): Promise<string> {
  const headers = { 'User-Agent': 'openbroker/0.1' };
  const send = await requestJson<unknown>(
    http,
    {
      url: `${FLEX_BASE}/SendRequest`,
      query: { t: credentials.token, q: credentials.queryId, v: 3, ...overrides },
      headers,
    },
    BROKER_ID,
    [credentials.token],
  );
  const sendXml = typeof send === 'string' ? send : '';
  const status = tagText(sendXml, 'Status');
  if (status !== 'Success') {
    const message = safeFlexError(
      tagText(sendXml, 'ErrorMessage') ?? 'Interactive Brokers Flex request failed.',
      credentials,
    );
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  const reference = tagText(sendXml, 'ReferenceCode');
  if (reference === null) {
    throw new OpenBrokerError(
      'INVALID_BROKER_RESPONSE',
      'Interactive Brokers Flex response did not include ReferenceCode.',
      { brokerId: BROKER_ID },
    );
  }
  const statement = await requestJson<unknown>(
    http,
    {
      url: `${FLEX_BASE}/GetStatement`,
      query: { t: credentials.token, q: reference, v: 3 },
      headers,
    },
    BROKER_ID,
    [credentials.token],
  );
  const xml = typeof statement === 'string' ? statement : '';
  if (!xml.includes('<FlexQueryResponse') && !xml.includes('<FlexStatement')) {
    const message = safeFlexError(
      tagText(xml, 'ErrorMessage') ?? 'Interactive Brokers returned no Flex statement.',
      credentials,
    );
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', message, { brokerId: BROKER_ID });
  }
  return xml;
}

function statementAccounts(xml: string): Array<{ id: string; alias: string | null; currency: string | null }> {
  const found = new Map<string, { id: string; alias: string | null; currency: string | null }>();
  for (const row of [...elements(xml, 'AccountInformation'), ...elements(xml, 'FlexStatement')]) {
    const id = optionalString(row.accountId) ?? optionalString(row.account);
    if (id === null) continue;
    if (!found.has(id)) {
      found.set(id, {
        id,
        alias: optionalString(row.accountAlias) ?? optionalString(row.name),
        currency: optionalString(row.currency),
      });
    }
  }
  return [...found.values()];
}

function rowsFor(xml: string, tag: string, accountId: string): Record<string, string>[] {
  return elements(xml, tag).filter(
    (row) => row.accountId === undefined || row.accountId === accountId || row.accountId === '',
  );
}

function assetClassFromIbkr(raw: string | null): AssetClass {
  switch (raw?.toUpperCase()) {
    case 'STK':
      return 'equity';
    case 'ETF':
      return 'etf';
    case 'FUND':
      return 'fund';
    case 'OPT':
    case 'FOP':
      return 'option';
    case 'FUT':
      return 'other';
    case 'BOND':
      return 'bond';
    case 'CRYPTO':
      return 'crypto';
    default:
      return 'other';
  }
}

function parseIbkrTimestamp(value: unknown): string | null {
  const raw = optionalString(value);
  if (raw === null) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})[;T-](\d{2})(\d{2})(\d{2})$/.exec(raw);
  if (compact !== null) {
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}.000Z`;
  }
  return optionalIsoTimestamp(BROKER_ID, raw, 'timestamp');
}

function requireIbkrTimestamp(value: unknown, field: string): string {
  const parsed = parseIbkrTimestamp(value);
  if (parsed === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Interactive Brokers response is missing ${field}.`, {
      brokerId: BROKER_ID,
    });
  }
  return parsed;
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text.includes('filled') && !text.includes('unfilled')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject') || text.includes('inactive')) return 'rejected';
  if (text.includes('submit') || text.includes('pending') || text.includes('open') || text.includes('presubmitted')) {
    return 'open';
  }
  return 'unknown';
}

function orderTypeFromIbkr(raw: string | null): OrderType {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'MKT' || text === 'MARKET') return 'market';
  if (text === 'LMT' || text === 'LIMIT') return 'limit';
  if (text === 'STP' || text === 'STOP') return 'stop';
  if (text === 'STP LMT' || text === 'STOPLIMIT' || text === 'STOP LIMIT') return 'stop_limit';
  if (text.includes('TRAIL')) return 'trailing_stop';
  return 'other';
}

function timeInForceFromIbkr(raw: string | null): TimeInForce {
  switch (raw?.toUpperCase()) {
    case 'DAY':
      return 'day';
    case 'GTC':
      return 'gtc';
    case 'GTD':
      return 'gtd';
    case 'OPG':
      return 'opg';
    case 'CLS':
      return 'cls';
    case 'IOC':
      return 'ioc';
    case 'FOK':
      return 'fok';
    default:
      return 'other';
  }
}

function transactionTypeFromCash(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('interest')) return 'interest';
  if (text.includes('fee') || text.includes('commission') || text.includes('tax')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

/**
 * Interactive Brokers Flex Web Service connector, read only.
 * Uses a user-created Flex token and Flex Query ID. The API returns XML reports.
 */
export class InteractiveBrokersConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Interactive Brokers',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.interactivebrokers.com/docs/web-api/flex-web-service/introduction',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Interactive Brokers uses a Flex Web Service token and query ID.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const xml = await fetchReport(request.http, credentials);
    const accounts = statementAccounts(xml);
    return { status: 'connected', credentials, accountCount: accounts.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const xml = await fetchReport(context.http, credentials);
    const accounts = statementAccounts(xml);
    if (accounts.length === 0) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Interactive Brokers returned no account information.', {
        brokerId: BROKER_ID,
      });
    }
    const cashRows = elements(xml, 'CashReportCurrency');
    return accounts.map((account) => {
      const currency =
        account.currency ?? optionalString(cashRows[0]?.currency) ?? 'USD';
      return {
        id: account.id,
        brokerId: BROKER_ID,
        name: account.alias ?? `Interactive Brokers ${account.id}`,
        type: 'individual',
        currency,
        isDemo: false,
        status: 'active',
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const xml = await fetchReport(context.http, credentials);
    const positions = rowsFor(xml, 'OpenPosition', accountId);
    const cashRows = rowsFor(xml, 'CashReportCurrency', accountId);
    const now = context.clock().toISOString();

    const marketByCurrency = new Map<string, string>();
    for (const row of positions) {
      const currency = optionalString(row.currency) ?? 'USD';
      const value = optionalDecimalValue(row.positionValue) ?? '0';
      marketByCurrency.set(currency, addDecimals(marketByCurrency.get(currency) ?? '0', value));
    }

    if (cashRows.length > 0) {
      return cashRows.map((row) => {
        const currency = requireString(BROKER_ID, row.currency, 'CashReportCurrency.currency');
        const cash = optionalDecimalValue(row.endingCash) ?? optionalDecimalValue(row.endingSettledCash) ?? '0';
        const marketValue = marketByCurrency.get(currency) ?? null;
        const totalValue = marketValue === null ? null : addDecimals(cash, marketValue);
        return {
          accountId,
          brokerId: BROKER_ID,
          currency,
          cash,
          buyingPower: null,
          marketValue,
          totalValue,
          updatedAt: now,
          fieldNotes: notes({
            cash:
              row.endingCash === undefined
                ? 'Interactive Brokers did not return endingCash; endingSettledCash or 0 is used.'
                : 'Reported endingCash from the Flex Cash Report.',
            buyingPower: 'Interactive Brokers Flex reports do not include a buying power field in this mapping.',
            marketValue:
              marketValue === null
                ? 'No OpenPosition rows were returned for this currency.'
                : 'Derived as the sum of OpenPosition positionValue for this currency.',
            totalValue:
              totalValue === null
                ? 'Could not derive totalValue because marketValue is unavailable.'
                : 'Derived as endingCash + marketValue.',
          }),
        };
      });
    }

    const summary = rowsFor(xml, 'EquitySummaryInBase', accountId)[0];
    const totalEquity = optionalDecimalValue(summary?.totalEquity) ?? '0';
    const currency = statementAccounts(xml).find((entry) => entry.id === accountId)?.currency ?? 'USD';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: '0',
        buyingPower: null,
        marketValue: marketByCurrency.get(currency) ?? null,
        totalValue: totalEquity,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Flex report did not include CashReportCurrency rows for this account.',
          buyingPower: 'Interactive Brokers Flex reports do not include a buying power field in this mapping.',
          marketValue: 'Derived from OpenPosition positionValue rows when present.',
          totalValue: 'Reported totalEquity from EquitySummaryInBase.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const xml = await fetchReport(context.http, credentials);
    const now = context.clock().toISOString();
    return rowsFor(xml, 'OpenPosition', accountId).map((row) => {
      const symbol = requireString(BROKER_ID, row.symbol, 'OpenPosition.symbol');
      const rawQuantity = requireDecimalValue(BROKER_ID, row.position, 'OpenPosition.position');
      const quantity = absDecimal(rawQuantity);
      const side: 'long' | 'short' = rawQuantity.trim().startsWith('-') ? 'short' : 'long';
      const price = optionalDecimalValue(row.markPrice);
      const averagePrice = optionalDecimalValue(row.costBasisPrice);
      const marketValue = optionalDecimalValue(row.positionValue);
      const costBasis = optionalDecimalValue(row.costBasisMoney);
      const unrealizedPnl = optionalDecimalValue(row.unrealizedPnl);
      const currency = optionalString(row.currency) ?? 'USD';
      const rawAssetClass = optionalString(row.assetCategory);
      const assetClass = assetClassFromIbkr(rawAssetClass);
      const name = optionalString(row.description);
      return {
        id: optionalString(row.conid) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass,
        currency,
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: name === null ? 'Interactive Brokers did not return a position description.' : undefined,
          assetClass:
            rawAssetClass === null
              ? 'Interactive Brokers did not return assetCategory.'
              : assetClass === 'other'
                ? `Interactive Brokers assetCategory ${rawAssetClass} is not mapped to a specific asset class.`
                : undefined,
          currency: optionalString(row.currency) === null ? 'Interactive Brokers did not return currency; USD is used.' : undefined,
          price: price === null ? 'Interactive Brokers did not return markPrice.' : 'Reported markPrice.',
          averagePrice:
            averagePrice === null
              ? 'Interactive Brokers did not return costBasisPrice.'
              : 'Reported costBasisPrice.',
          costBasis:
            costBasis === null
              ? 'Interactive Brokers did not return costBasisMoney.'
              : 'Reported costBasisMoney.',
          marketValue:
            marketValue === null
              ? 'Interactive Brokers did not return positionValue.'
              : 'Reported positionValue.',
          unrealizedPnl:
            unrealizedPnl === null
              ? 'Interactive Brokers did not return unrealizedPnl.'
              : 'Reported unrealizedPnl.',
          asOf: 'The Flex report does not always include a position timestamp; the read time is used.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const xml = await fetchReport(context.http, credentials);
    const limit = normalizeLimit(query?.limit, 100);
    normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];

    for (const row of rowsFor(xml, 'Trade', accountId)) {
      const symbol = optionalString(row.symbol) ?? '';
      const currency = optionalString(row.currency) ?? 'USD';
      const rawQuantity = optionalDecimalValue(row.quantity);
      const quantity = rawQuantity === null ? null : absDecimal(rawQuantity);
      const price = optionalDecimalValue(row.tradePrice);
      const side = optionalString(row.buySell)?.toUpperCase();
      const type: 'buy' | 'sell' = side === 'SELL' ? 'sell' : 'buy';
      const commission = optionalDecimalValue(row.commission);
      const gross =
        quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null;
      const amount = gross === null ? null : type === 'buy' ? subtractDecimals('0', gross) : gross;
      const tradeDate = requireIbkrTimestamp(row.dateTime ?? row.tradeDate, 'Trade.dateTime');
      const assetClass = assetClassFromIbkr(optionalString(row.assetCategory));
      const name = optionalString(row.description);
      output.push({
        id: `ibkr-trade-${optionalString(row.tradeID) ?? optionalString(row.ibExecID) ?? `${tradeDate}-${symbol}`}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: symbol.length > 0 ? symbol : null,
        name,
        currency,
        quantity,
        price,
        costBasis: null,
        amount,
        fee: commission === null ? null : absDecimal(commission),
        tradeDate,
        settlementDate: null,
        description: name ?? `Interactive Brokers ${type} ${symbol}`.trim(),
        fieldNotes: notes({
          name: name === null ? 'Interactive Brokers trade did not include a description.' : undefined,
          symbol: symbol.length === 0 ? 'Interactive Brokers trade did not include a symbol.' : undefined,
          costBasis: 'Interactive Brokers Flex trades do not report a cost basis field in this mapping.',
          amount:
            amount === null
              ? 'Interactive Brokers trade did not include quantity or tradePrice.'
              : 'Derived as quantity × tradePrice, signed by side.',
          fee: commission === null ? 'Interactive Brokers trade did not include commission.' : 'Reported commission.',
          settlementDate: 'Interactive Brokers Flex trades do not include a settlement date in this mapping.',
          type:
            side !== 'BUY' && side !== 'SELL'
              ? 'Interactive Brokers buySell was not BUY or SELL; buy is used.'
              : undefined,
        }),
      });
    }

    for (const row of rowsFor(xml, 'CashTransaction', accountId)) {
      const rawType = optionalString(row.type);
      const type = transactionTypeFromCash(rawType);
      const dateValue = row.dateTime ?? row.reportDate ?? row.settleDate;
      const tradeDate = requireIbkrTimestamp(dateValue, 'CashTransaction.dateTime');
      const currency = optionalString(row.currency) ?? 'USD';
      const amount = optionalDecimalValue(row.amount);
      const fee = type === 'fee' && amount !== null ? absDecimal(amount) : null;
      const symbol = optionalString(row.symbol);
      const description = optionalString(row.description) ?? `Interactive Brokers ${rawType ?? 'cash transaction'}`;
      output.push({
        id: `ibkr-cash-${optionalString(row.transactionID) ?? `${tradeDate}-${rawType ?? 'cash'}`}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee,
        tradeDate,
        settlementDate: optionalString(row.settleDate) === null ? null : parseIbkrTimestamp(row.settleDate),
        description,
        fieldNotes: notes({
          symbol: symbol === null ? 'Interactive Brokers cash transaction did not include a symbol.' : undefined,
          name: 'Interactive Brokers cash transactions do not include an instrument name.',
          quantity: 'Not applicable to a cash transaction.',
          price: 'Not applicable to a cash transaction.',
          costBasis: 'Not applicable to a cash transaction.',
          amount: amount === null ? 'Interactive Brokers cash transaction did not include amount.' : 'Reported amount.',
          fee:
            fee === null
              ? 'Interactive Brokers cash transactions report fees as their own amount.'
              : 'The fee is the amount field; no separate fee is returned.',
          settlementDate:
            optionalString(row.settleDate) === null ? 'Interactive Brokers cash transaction has no settleDate.' : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Interactive Brokers transaction type ${rawType} is not mapped to a more specific type.`
              : undefined,
        }),
      });
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const xml = await fetchReport(context.http, credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const orders: Order[] = [];
    for (const row of rowsFor(xml, 'Order', accountId)) {
      const symbol = requireString(BROKER_ID, row.symbol, 'Order.symbol');
      const sideRaw = optionalString(row.buySell)?.toUpperCase();
      const side: OrderSide = sideRaw === 'SELL' ? 'sell' : 'buy';
      const createdAt = requireIbkrTimestamp(row.orderTime ?? row.lastExecutionTime, 'Order.orderTime');
      const rawStatus = optionalString(row.orderStatus) ?? optionalString(row.status);
      const status = orderStatus(rawStatus);
      const rawType = optionalString(row.orderType);
      const type = orderTypeFromIbkr(rawType);
      const rawTif = optionalString(row.timeInForce);
      const timeInForce = timeInForceFromIbkr(rawTif);
      const quantityRaw = optionalDecimalValue(row.quantity);
      const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
      const filledRaw = optionalDecimalValue(row.filledQuantity);
      const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
      const limitPrice = optionalDecimalValue(row.limitPrice);
      const stopPrice = optionalDecimalValue(row.stopPrice);
      const averageFillPrice = optionalDecimalValue(row.avgFillPrice ?? row.avgPrice);
      const currency = optionalString(row.currency) ?? 'USD';
      const name = optionalString(row.description);
      const assetClass = assetClassFromIbkr(optionalString(row.assetCategory));
      const updatedAt = parseIbkrTimestamp(row.lastExecutionTime ?? row.orderTime);
      const leg: OrderLeg = {
        symbol,
        name,
        assetClass,
        side,
        quantity,
        filledQuantity,
        averageFillPrice,
        status,
      };
      orders.push({
        id: optionalString(row.orderId) ?? optionalString(row.ibOrderID) ?? `${createdAt}-${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass,
        side,
        type,
        status,
        timeInForce,
        currency,
        quantity,
        filledQuantity,
        limitPrice,
        stopPrice,
        triggerPrice: null,
        averageFillPrice,
        fee: optionalDecimalValue(row.commission),
        createdAt,
        updatedAt,
        submittedAt: parseIbkrTimestamp(row.orderTime),
        filledAt: status === 'filled' ? parseIbkrTimestamp(row.lastExecutionTime ?? row.orderTime) : null,
        cancelledAt: null,
        expiresAt: null,
        description: name ?? `Interactive Brokers ${type} ${side} order for ${symbol}`,
        legs: [leg],
        fieldNotes: notes({
          name: name === null ? 'Interactive Brokers order did not include a description.' : undefined,
          currency: optionalString(row.currency) === null ? 'Interactive Brokers order did not include currency; USD is used.' : undefined,
          limitPrice: limitPrice === null ? 'Interactive Brokers order did not include limitPrice.' : 'Reported limitPrice.',
          stopPrice: stopPrice === null ? 'Interactive Brokers order did not include stopPrice.' : 'Reported stopPrice.',
          triggerPrice: 'Interactive Brokers order payloads do not include a separate trigger price.',
          averageFillPrice:
            averageFillPrice === null ? 'Interactive Brokers order did not include avgFillPrice.' : 'Reported avgFillPrice.',
          fee: optionalDecimalValue(row.commission) === null ? 'Interactive Brokers order did not include commission.' : 'Reported commission.',
          updatedAt: updatedAt === null ? 'Interactive Brokers order did not include lastExecutionTime or orderTime.' : 'Reported lastExecutionTime or orderTime.',
          filledAt: status === 'filled' ? 'The last execution or order time is used as filledAt.' : 'Order is not filled.',
          cancelledAt: 'Interactive Brokers Flex order payloads do not include a cancel time.',
          expiresAt: 'Interactive Brokers Flex order payloads do not include an expiry timestamp.',
          timeInForce:
            timeInForce === 'other' && rawTif !== null
              ? `Interactive Brokers timeInForce ${rawTif} is not mapped to a normalized value.`
              : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Interactive Brokers orderType ${rawType} is not mapped to a more specific type.`
              : undefined,
          status:
            status === 'unknown' && rawStatus !== null
              ? `Interactive Brokers order status ${rawStatus} is not mapped to a normalized status.`
              : undefined,
        }),
      });
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Interactive Brokers Flex tokens are deleted by the user in Client Portal.
  }
}
