import './perps';

import type { ApiFuturesActivity, ApiTransactionActivity } from '../../../api/types';
import type { GlobalState } from '../../types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { addActionHandler } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { selectPerpsOpenedTrade } from '../../selectors/perps';

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
  getActions: jest.fn(() => ({})),
}));

type ActionHandler = (global: GlobalState, actions: AnyLiteral, payload: AnyLiteral) => GlobalState | undefined;

const ACCOUNT_ID = '0-mainnet';
const ROW_ID = 'journal-1::backend-perps';
const TRANSFER_ID = '0xburn';

const reconciliation = {
  operationId: 'perps:journal-1',
  sourceActionIds: [ROW_ID, TRANSFER_ID],
  hiddenSourceActionIds: [TRANSFER_ID],
  reason: 'perps-transfer' as const,
};

const transfer = {
  kind: 'transaction',
  id: TRANSFER_ID,
  timestamp: 1_000,
  amount: -100_000_000n,
  fee: 0n,
  tokenId: ARBITRUM_USDC_MAINNET.tokenId,
  fromAddress: '0xWallet',
  toAddress: '0xBridge',
  normalizedAddress: '0xBridge',
  isIncoming: false,
  status: 'completed',
  type: 'perps_deposit',
  shouldHide: true,
  extra: { reconciliation },
} as ApiTransactionActivity;

function makeFuturesRow(patch: Partial<ApiFuturesActivity> = {}) {
  return {
    kind: 'perps',
    id: ROW_ID,
    timestamp: 900,
    status: 'pendingTrusted',
    direction: 'deposit',
    stage: 'pending',
    source: 'bridge',
    tokenId: ARBITRUM_USDC_MAINNET.tokenId,
    amount: '99.8',
    hashes: [TRANSFER_ID],
    operation: {
      kind: 'open', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5,
    },
    extra: { reconciliation },
    ...patch,
  } as ApiFuturesActivity;
}

function buildGlobal(activity: ApiFuturesActivity, futures: 'on' | 'unknown' = 'on') {
  return {
    ...INITIAL_STATE,
    isFuturesEnabled: futures === 'on' ? true : undefined,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: {} } } },
    byAccountId: {
      [ACCOUNT_ID]: { activities: { byId: { [activity.id]: activity, [TRANSFER_ID]: transfer } } },
    },
  } as unknown as GlobalState;
}

function openRow(global: GlobalState) {
  const [, handler] = (addActionHandler as jest.Mock).mock.calls.find(([name]) => name === 'openFuturesWalletActivity');

  return (handler as ActionHandler)(global, {}, { id: ROW_ID });
}

describe('openFuturesWalletActivity', () => {
  it('opens the receipt of an operation under way as one still under way', () => {
    const result = openRow(buildGlobal(makeFuturesRow()))!;

    expect(selectPerpsOpenedTrade(result)).toMatchObject({
      fill: { activityId: 'journal-1', eventKind: 'opened', positionSide: 'long', leverage: 5 },
      isPending: true,
    });
  });

  it('follows its row once open, as the backend settles an operation that another device sent', () => {
    const opened = openRow(buildGlobal(makeFuturesRow()))!;
    const settled = makeFuturesRow({ status: 'completed', stage: 'executed' } as Partial<ApiFuturesActivity>);
    const activities = opened.byAccountId[ACCOUNT_ID].activities!;
    const global = {
      ...opened,
      byAccountId: {
        [ACCOUNT_ID]: { activities: { ...activities, byId: { ...activities.byId, [ROW_ID]: settled } } },
      },
    } as GlobalState;

    expect(selectPerpsOpenedTrade(global)?.isPending).toBe(false);
  });

  it('opens the trade of the history that the order of the row made in its market', () => {
    const tradedRow = makeFuturesRow({ operation: { ...makeFuturesRow().operation!, orderId: 7 } });
    const global = buildGlobal(tradedRow);
    function makeHistoryFill(coin: string, px: string) {
      return { activityId: `trade-${coin}`, assetId: `hyperliquid:hl:${coin}`, coin, oid: 7, time: 1_000, px };
    }
    global.byAccountId[ACCOUNT_ID].perps = {
      history: { fills: [makeHistoryFill('ETH', '3000'), makeHistoryFill('BTC', '60000')] },
    } as GlobalState['byAccountId'][string]['perps'];

    const result = openRow(global)!;

    expect(selectPerpsOpenedTrade(result)?.fill).toMatchObject({ activityId: 'trade-BTC', px: '60000' });
  });

  it('opens the receipt of a finished operation as finished', () => {
    const finished = makeFuturesRow({ status: 'completed', stage: 'executed' } as Partial<ApiFuturesActivity>);
    const result = openRow(buildGlobal(finished))!;

    expect(selectPerpsOpenedTrade(result)?.isPending).toBe(false);
  });

  it('opens the transfer under a row that has no receipt', () => {
    const leverageChange = makeFuturesRow({ operation: { ...makeFuturesRow().operation!, kind: 'leverage' } });
    const result = openRow(buildGlobal(leverageChange))!;

    expect(result.perps.openedActivity).toBeUndefined();
    expect(result.byAccountId[ACCOUNT_ID].currentActivityId).toBe(TRANSFER_ID);
  });

  it('opens the transfer while Futures is not known to be on, where no receipt can show', () => {
    const result = openRow(buildGlobal(makeFuturesRow(), 'unknown'))!;

    expect(result.perps.openedActivity).toBeUndefined();
    expect(result.byAccountId[ACCOUNT_ID].currentActivityId).toBe(TRANSFER_ID);
  });

  it('opens nothing for a row with neither a receipt nor a transfer the wallet holds', () => {
    const orderOnly = makeFuturesRow({
      operation: { ...makeFuturesRow().operation!, kind: 'leverage' },
      extra: { reconciliation: { ...reconciliation, hiddenSourceActionIds: [] } },
    });

    expect(openRow(buildGlobal(orderOnly))).toBeUndefined();
  });
});
