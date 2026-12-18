import { OpenBrokerError } from '../../core/errors.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Order,
  OrderLeg,
  OrderQuery,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  parseOrderQuery,
  parseQueryRange,
  sortTransactionsNewestFirst,
} from '../util.js';

const AS_OF = '2026-12-12T16:00:00.000Z';

const ACCOUNTS: Account[] = [
  {
    id: 'demo-invest',
    brokerId: 'DEMO',
    name: 'Demo Invest',
    type: 'individual',
    currency: 'USD',
    isDemo: true,
    status: 'active',
  },
  {
    id: 'demo-isa',
    brokerId: 'DEMO',
    name: 'Demo Stocks & Shares ISA',
    type: 'isa',
    currency: 'GBP',
    isDemo: true,
    status: 'active',
  },
];

const BALANCES: Balance[] = [
  {
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    currency: 'USD',
    cash: '1200.5',
    buyingPower: '1200.5',
    marketValue: '1157.5',
    totalValue: '2358',
    updatedAt: AS_OF,
  },
  {
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    currency: 'GBP',
    cash: '2450',
    buyingPower: '2450',
    marketValue: '1348.8',
    totalValue: '3798.8',
    updatedAt: AS_OF,
  },
];

const POSITIONS: Position[] = [
  {
    id: 'demo-aapl',
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    assetClass: 'equity',
    currency: 'USD',
    quantity: '5',
    side: 'long',
    price: '231.5',
    averagePrice: '205',
    costBasis: '1025',
    marketValue: '1157.5',
    unrealizedPnl: '132.5',
    asOf: AS_OF,
  },
  {
    id: 'demo-vwrl',
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    symbol: 'VWRL',
    name: 'Vanguard FTSE All-World UCITS ETF',
    assetClass: 'etf',
    currency: 'GBP',
    quantity: '12',
    side: 'long',
    price: '112.4',
    averagePrice: '101.25',
    costBasis: '1215',
    marketValue: '1348.8',
    unrealizedPnl: '133.8',
    asOf: AS_OF,
  },
];

const TRANSACTIONS: Transaction[] = [
  {
    id: 'demo-tx-1',
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    type: 'deposit',
    status: 'settled',
    symbol: null,
    name: null,
    currency: 'USD',
    quantity: null,
    price: null,
    costBasis: null,
    amount: '5000',
    fee: null,
    tradeDate: '2026-01-05T10:00:00.000Z',
    settlementDate: '2026-01-05T10:00:00.000Z',
    description: 'Initial demo deposit',
    fieldNotes: {
      symbol: 'Not applicable to a cash deposit.',
      name: 'Not applicable to a cash deposit.',
      quantity: 'Not applicable to a cash deposit.',
      price: 'Not applicable to a cash deposit.',
      costBasis: 'Not applicable to a cash deposit.',
      fee: 'No fee was charged on this deposit.',
    },
  },
  {
    id: 'demo-tx-2',
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    type: 'buy',
    status: 'settled',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    quantity: '5',
    price: '205',
    costBasis: '1025',
    amount: '-1025',
    fee: '0',
    tradeDate: '2026-02-10T14:30:00.000Z',
    settlementDate: '2026-02-12T14:30:00.000Z',
    description: 'Buy 5 AAPL',
  },
  {
    id: 'demo-tx-3',
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    type: 'dividend',
    status: 'settled',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    quantity: '5',
    price: '0.25',
    costBasis: null,
    amount: '1.25',
    fee: null,
    tradeDate: '2026-11-14T09:00:00.000Z',
    settlementDate: '2026-11-14T09:00:00.000Z',
    description: 'AAPL cash dividend',
    fieldNotes: {
      costBasis: 'Not applicable to a dividend payment.',
      fee: 'No withholding or fee was applied in this demo.',
    },
  },
  {
    id: 'demo-tx-4',
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    type: 'deposit',
    status: 'settled',
    symbol: null,
    name: null,
    currency: 'GBP',
    quantity: null,
    price: null,
    costBasis: null,
    amount: '3000',
    fee: null,
    tradeDate: '2026-01-06T09:00:00.000Z',
    settlementDate: '2026-01-06T09:00:00.000Z',
    description: 'Initial ISA demo deposit',
    fieldNotes: {
      symbol: 'Not applicable to a cash deposit.',
      name: 'Not applicable to a cash deposit.',
      quantity: 'Not applicable to a cash deposit.',
      price: 'Not applicable to a cash deposit.',
      costBasis: 'Not applicable to a cash deposit.',
      fee: 'No fee was charged on this deposit.',
    },
  },
  {
    id: 'demo-tx-5',
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    type: 'buy',
    status: 'settled',
    symbol: 'VWRL',
    name: 'Vanguard FTSE All-World UCITS ETF',
    currency: 'GBP',
    quantity: '12',
    price: '101.25',
    costBasis: '1215',
    amount: '-1215',
    fee: '0',
    tradeDate: '2026-02-11T11:00:00.000Z',
    settlementDate: '2026-02-13T11:00:00.000Z',
    description: 'Buy 12 VWRL',
  },
  {
    id: 'demo-tx-6',
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    type: 'fee',
    status: 'settled',
    symbol: null,
    name: null,
    currency: 'GBP',
    quantity: null,
    price: null,
    costBasis: null,
    amount: '-2.5',
    fee: '2.5',
    tradeDate: '2026-11-30T08:00:00.000Z',
    settlementDate: '2026-11-30T08:00:00.000Z',
    description: 'Demo monthly account fee',
    fieldNotes: {
      symbol: 'Not applicable to an account fee.',
      name: 'Not applicable to an account fee.',
      quantity: 'Not applicable to an account fee.',
      price: 'Not applicable to an account fee.',
      costBasis: 'Not applicable to an account fee.',
    },
  },
];

const DEMO_ORDER_LEGS: Record<string, OrderLeg[]> = {
  'demo-order-1': [
    {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      assetClass: 'equity',
      side: 'buy',
      quantity: '5',
      filledQuantity: '5',
      averageFillPrice: '205',
      status: 'filled',
    },
  ],
  'demo-order-2': [
    {
      symbol: 'VWRL',
      name: 'Vanguard FTSE All-World UCITS ETF',
      assetClass: 'etf',
      side: 'buy',
      quantity: '12',
      filledQuantity: '0',
      averageFillPrice: null,
      status: 'open',
    },
  ],
};

const ORDERS: Order[] = [
  {
    id: 'demo-order-1',
    accountId: 'demo-invest',
    brokerId: 'DEMO',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    assetClass: 'equity',
    side: 'buy',
    type: 'market',
    status: 'filled',
    timeInForce: 'day',
    currency: 'USD',
    quantity: '5',
    filledQuantity: '5',
    limitPrice: null,
    stopPrice: null,
    triggerPrice: null,
    averageFillPrice: '205',
    fee: '0',
    createdAt: '2026-12-10T14:30:00.000Z',
    updatedAt: '2026-12-10T14:30:00.000Z',
    submittedAt: '2026-12-10T14:30:00.000Z',
    filledAt: '2026-12-10T14:30:00.000Z',
    cancelledAt: null,
    expiresAt: null,
    description: 'Buy 5 AAPL',
    legs: DEMO_ORDER_LEGS['demo-order-1'] ?? [],
    fieldNotes: {
      limitPrice: 'Not applicable to a market order.',
      stopPrice: 'Not applicable to a market order.',
      triggerPrice: 'Not applicable to a market order.',
      cancelledAt: 'The order was filled, not cancelled.',
      expiresAt: 'Day market order filled before expiry.',
    },
  },
  {
    id: 'demo-order-2',
    accountId: 'demo-isa',
    brokerId: 'DEMO',
    symbol: 'VWRL',
    name: 'Vanguard FTSE All-World UCITS ETF',
    assetClass: 'etf',
    side: 'buy',
    type: 'limit',
    status: 'open',
    timeInForce: 'day',
    currency: 'GBP',
    currency: 'GBP',
    quantity: '12',
    filledQuantity: '0',
    limitPrice: '95',
    stopPrice: null,
    triggerPrice: null,
    averageFillPrice: null,
    fee: null,
    createdAt: '2026-12-12T09:00:00.000Z',
    updatedAt: '2026-12-12T09:00:00.000Z',
    submittedAt: '2026-12-12T09:00:00.000Z',
    filledAt: null,
    cancelledAt: null,
    expiresAt: '2026-12-12T14:30:00.000Z',
    expiresAt: '2026-12-12T16:30:00.000Z',
    description: 'Buy limit 12 VWRL',
    legs: DEMO_ORDER_LEGS['demo-order-2'] ?? [],
    fieldNotes: {
      stopPrice: 'Not applicable to a limit order.',
      triggerPrice: 'Not applicable to a limit order.',
      averageFillPrice: 'The order has not filled.',
      fee: 'The order has not filled, so no fee is known.',
      filledAt: 'The order has not filled.',
      cancelledAt: 'The order is still open.',
    },
  },
];

function clone<T>(value: T): T {
  return structuredClone(value);
}

/** A key-free connector that proves the full connect -> sync -> normalized data flow. */
export class DemoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: 'DEMO',
    name: 'open broker (demo)',
    version: '1.0.0',
    authType: 'none',
    capabilities: { read: true, write: false },
    icon: 'assets/icons/DEMO.svg',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'The demo connector does not use OAuth.', {
        brokerId: this.metadata.id,
      });
    }
    return { status: 'connected', credentials: { mode: 'demo' }, accountCount: ACCOUNTS.length };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return clone(ACCOUNTS);
  }

  async getBalances(_context: ConnectorContext, accountId: string): Promise<Balance[]> {
    return clone(BALANCES.filter((balance) => balance.accountId === accountId));
  }

  async getPositions(_context: ConnectorContext, accountId: string): Promise<Position[]> {
    return clone(POSITIONS.filter((position) => position.accountId === accountId));
  }

  async getTransactions(
    _context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const limit = normalizeLimit(query?.limit, 100);
    normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    return sortTransactionsNewestFirst(
      TRANSACTIONS.filter(
        (transaction) =>
          transaction.accountId === accountId && inRange(transaction.tradeDate, range),
      ),
    )
      .slice(0, limit)
      .map(clone);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    return filterOrders(
      ORDERS.filter((order) => order.accountId === accountId),
      parsed,
    ).map(clone);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Nothing remote to revoke for the demo connector.
  }
}
