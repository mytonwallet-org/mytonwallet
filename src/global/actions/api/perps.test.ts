import './perps';
import '../apiUpdates/perps';
import '../ui/perps';

import type {
  ApiPerpsAccountPosition,
  ApiPerpsFill,
  ApiPerpsFundingRequirements,
  ApiPerpsMarketAsset,
  ApiPerpsOperation,
  ApiPerpsQuote,
} from '../../../api/types';
import type { Account, GlobalState, PerpsTradeState } from '../../types';

import Deferred from '../../../util/Deferred';
import { buildPerpsMarketFixture } from '../../../../tests/helpers/perpsMarket';
import { callApi, callApiWithThrow } from '../../../api';
import { persistPerpsSubmission } from '../../helpers/perpsSubmission';
import { addActionHandler, getGlobal, getPromiseActions, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import {
  addPerpsReceipt, updateAccountPerps, updatePerpsMarket, updatePerpsSnapshot,
} from '../../reducers/perps';
import { selectPerpsBannerOperation } from '../../selectors/perps';
import { switchAccount } from './auth';

jest.mock('./auth', () => ({ switchAccount: jest.fn() }));

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  getPromiseActions: jest.fn(),
  setGlobal: jest.fn(),
}));

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
  callApiWithThrow: jest.fn(),
}));

jest.mock('../../cache', () => ({ persistCache: jest.fn() }));

jest.mock('../../helpers/perpsSubmission', () => ({
  ...jest.requireActual('../../helpers/perpsSubmission'),
  persistPerpsSubmission: jest.fn(),
}));

jest.mock('../../helpers/enclave', () => ({
  withEnclaveSessionRelease: (handler: AnyFunction) => handler,
}));

type Handler = (global: GlobalState, actions: AnyLiteral, payload?: AnyLiteral) => unknown;

const ACCOUNT_ID = '0-mainnet';
const BTC_ASSET_ID = 'hyperliquid:hl:BTC';

// The handlers register on import, before `clearAllMocks` empties the calls
const handlers = new Map<string, Handler>(
  (addActionHandler as jest.Mock).mock.calls.map(([name, handler]) => [name as string, handler as Handler]),
);

let currentGlobal: GlobalState;

function getHandler(name: string): Handler {
  return handlers.get(name)!;
}

function buildActions() {
  return {
    apiUpdate: jest.fn(),
    preparePerpsTrade: jest.fn(),
    loadPerpsSnapshot: jest.fn(),
    loadPerpsHistory: jest.fn(),
    loadPerpsMarket: jest.fn(),
    loadPerpsMarketDetail: jest.fn(),
    loadPerpsFundingRequirements: jest.fn(),
    openPerpsOperation: jest.fn(),
    openFuturesPosition: jest.fn(),
    showError: jest.fn(),
    showDialog: jest.fn(),
  };
}

function reportSubmission(actions: AnyLiteral, stage: ApiPerpsOperation['stage'] = 'trade') {
  const { calls } = (persistPerpsSubmission as jest.Mock).mock;
  const operation: ApiPerpsOperation = calls[calls.length - 1][0];
  getHandler('apiUpdate')(currentGlobal, actions, {
    type: 'perpsOperationUpdated', operation: { ...operation, stage },
  });

  return operation.id;
}

function buildOperation(operation: Partial<ApiPerpsOperation>) {
  return {
    id: 'op-1',
    accountId: ACCOUNT_ID,
    assetId: 'hyperliquid:hl:BTC',
    kind: 'open',
    state: 'running',
    stage: 'preparing',
    createdAt: 1,
    ...operation,
  } as ApiPerpsOperation;
}

function setOperations(accountId: string, operations: ApiPerpsOperation[]) {
  currentGlobal = {
    ...currentGlobal,
    currentAccountId: accountId,
    byAccountId: {
      ...currentGlobal.byAccountId,
      [accountId]: {
        ...currentGlobal.byAccountId[accountId],
        perpsOperations: Object.fromEntries(operations.map((operation) => [operation.id, operation])),
      },
    },
  };
}

function setTrade(trade: Partial<PerpsTradeState>, snapshotTime = 1) {
  const global = updatePerpsSnapshot(updatePerpsMarket({
    ...INITIAL_STATE,
    isFuturesEnabled: true,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { arbitrum: { address: '0x1' } } } } },
  }, buildPerpsMarketFixture([
    { id: 'hyperliquid:hl:BTC', maxLeverage: 20, tradingAvailability: { isAvailable: true } } as ApiPerpsMarketAsset,
  ])), ACCOUNT_ID, {
    ...buildPerpsMarketFixture(),
    positions: [],
    totalEquity: '0',
    totalPnl: '0',
    timestamp: snapshotTime,
    unavailableDexs: [],
    tradingAvailability: { isAvailable: true },
  });

  currentGlobal = {
    ...global,
    perps: {
      ...global.perps,
      trade: {
        id: 'trade-1',
        accountId: ACCOUNT_ID,
        step: 'password',
        kind: 'open',
        assetId: 'hyperliquid:hl:BTC',
        side: 'long',
        amount: '100',
        leverage: 2,
        ...trade,
      },
    },
  };
}

// An open position whose new amount is below its collateral, with a Near Intents token kept from an increase
function setNearReduce() {
  setTrade({
    step: 'form',
    kind: 'edit',
    amount: '50',
    currentAmount: '100',
    currentCollateral: '100',
    depositTokenId: 'ton-usdt',
  });
  currentGlobal = {
    ...currentGlobal,
    perps: {
      ...currentGlobal.perps,
      depositAssets: [{
        tokenId: 'ton-usdt', symbol: 'USDT', decimals: 6, blockchain: 'ton',
      } as NonNullable<GlobalState['perps']['depositAssets']>[number]],
    },
  };
}

function buildQuote(quote: Partial<ApiPerpsQuote> = {}) {
  return {
    id: 'quote-1',
    accountId: ACCOUNT_ID,
    assetId: 'hyperliquid:hl:BTC',
    kind: 'open',
    expiresAt: Date.now() + 60_000,
    ...quote,
  } as ApiPerpsQuote;
}

beforeEach(() => {
  jest.clearAllMocks();
  (getGlobal as jest.Mock).mockImplementation(() => currentGlobal);
  (setGlobal as jest.Mock).mockImplementation((global: GlobalState) => {
    currentGlobal = global;
  });
});

describe('submitPerpsTrade', () => {
  it('keeps an order in its modal until the SDK submits it, then follows it in a toast', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote({ funding: 'balance' }) });
      (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
        setOperations(ACCOUNT_ID, [operation]);
      });
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      const operation: ApiPerpsOperation = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];

      expect(currentGlobal.perps.trade?.step).toBe('progress');
      expect(currentGlobal.perps.feedback).toBeUndefined();

      actions.apiUpdate({ type: 'perpsOperationUpdated', operation: { ...operation, stage: 'trade' } });
      expect(currentGlobal.perps.trade).toBeUndefined();
      expect(currentGlobal.perps.feedback).toMatchObject({ operationId: operation.id, phase: 'running' });

      result.resolve({ ...operation, state: 'completed', stage: 'finished' });
      await submission;
      expect(currentGlobal.perps.feedback?.phase).toBe('done');
    } finally {
      jest.useRealTimers();
    }
  });

  it('reviews an order again without closing its modal when the SDK refuses it before submitting', async () => {
    setTrade({ quote: buildQuote() });
    let hasClosed = false;
    (setGlobal as jest.Mock).mockImplementation((global: GlobalState) => {
      currentGlobal = global;
      if (!global.perps.trade) hasClosed = true;
    });
    (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
      setOperations(ACCOUNT_ID, [operation]);
    });
    const result = new Deferred<ApiPerpsOperation>();
    (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
    const actions = buildActions();
    actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
    const submission = getHandler('submitPerpsTrade')(
      currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
    );
    const operation: ApiPerpsOperation = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];

    expect(currentGlobal.perps.trade?.step).toBe('progress');

    result.resolve({ ...operation, state: 'failed', error: 'PerpsReviewChanged' });
    await submission;
    expect(hasClosed).toBe(false);
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', operationId: undefined });
    expect(actions.preparePerpsTrade).toHaveBeenCalled();
    expect(selectPerpsBannerOperation(currentGlobal)).toBeUndefined();
  });

  it('follows an order rejected after its submission in a toast without the submission update', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote({ funding: 'balance' }) });
      (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
        setOperations(ACCOUNT_ID, [operation]);
      });
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      (callApiWithThrow as jest.Mock).mockImplementation((_, __, ___, ____, id: string) => Promise.resolve(
        buildOperation({ id, state: 'failed', stage: 'finished', createdAt: Date.now(), error: 'PerpsOrderRejected' }),
      ));

      await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

      expect(currentGlobal.perps.trade).toBeUndefined();
      expect(currentGlobal.perps.feedback?.phase).toBe('failed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('hands a running order to its home card at exactly ten seconds', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote({ funding: 'balance' }) });
      currentGlobal = {
        ...currentGlobal,
        isFuturesOpen: true,
        perps: { ...currentGlobal.perps, navigation: { screen: 'market', assetId: 'hyperliquid:hl:BTC' } },
      };
      (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
        setOperations(ACCOUNT_ID, [operation]);
      });
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      const id = reportSubmission(actions);

      jest.advanceTimersByTime(9_999);
      expect(currentGlobal.perps.feedback?.phase).toBe('running');
      expect(selectPerpsBannerOperation(currentGlobal)).toBeUndefined();
      jest.advanceTimersByTime(1);
      expect(currentGlobal.perps.feedback).toBeUndefined();
      expect(currentGlobal.perps.navigation.screen).toBe('home');
      expect(selectPerpsBannerOperation(currentGlobal)?.id).toBe(id);

      result.resolve(buildOperation({ id, state: 'completed' }));
      await submission;
      expect(currentGlobal.perps.feedback).toBeUndefined();
      expect(currentGlobal.perps.awaitingPositionId).toBe(id);
      (callApi as jest.Mock).mockResolvedValue({
        ...buildPerpsMarketFixture(), positions: [{ assetId: 'hyperliquid:hl:BTC' }],
        timestamp: Date.now(), unavailableDexs: [], tradingAvailability: { isAvailable: true },
      });
      await getHandler('loadPerpsSnapshot')(currentGlobal, actions);
      expect(currentGlobal.perps.awaitingPositionId).toBeUndefined();
      expect(selectPerpsBannerOperation(currentGlobal)).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(['account', 'market', 'trade', 'section'] as const)(
    'does not move the user after they change the %s during execution',
    async (change) => {
      jest.useFakeTimers();
      try {
        setTrade({ quote: buildQuote({ funding: 'balance' }) });
        currentGlobal = {
          ...currentGlobal,
          isFuturesOpen: true,
          perps: { ...currentGlobal.perps, navigation: { screen: 'market', assetId: 'hyperliquid:hl:BTC' } },
        };
        const result = new Deferred<ApiPerpsOperation>();
        (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
        const actions = buildActions();
        const submission = getHandler('submitPerpsTrade')(
          currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
        );
        const id = reportSubmission(actions);
        if (change === 'account') currentGlobal = { ...currentGlobal, currentAccountId: '1-mainnet' };
        if (change === 'section') currentGlobal = { ...currentGlobal, isFuturesOpen: false };
        if (change === 'market') {
          currentGlobal.perps = {
            ...currentGlobal.perps, navigation: { screen: 'market', assetId: 'hyperliquid:hl:ETH' },
          };
        }
        if (change === 'trade') {
          currentGlobal.perps = {
            ...currentGlobal.perps,
            trade: { id: 'new-trade' } as PerpsTradeState,
          };
        }
        const navigation = currentGlobal.perps.navigation;

        jest.advanceTimersByTime(10_000);
        result.resolve(buildOperation({ id, state: 'unknown' }));
        await submission;

        expect(currentGlobal.perps.navigation).toBe(navigation);
        expect(currentGlobal.perps.trade?.id).toBe(change === 'trade' ? 'new-trade' : undefined);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(['PerpsOrderRejected', 'PerpsQuoteExpired'])(
    'keeps a newer toast after an earlier %s and timer', async (error) => {
      jest.useFakeTimers();
      try {
        setTrade({ quote: buildQuote({ funding: 'balance' }) });
        const earlier = new Deferred<ApiPerpsOperation>();
        const newer = new Deferred<ApiPerpsOperation>();
        (callApiWithThrow as jest.Mock).mockReturnValueOnce(earlier.promise).mockReturnValueOnce(newer.promise);
        const actions = buildActions();
        const first = getHandler('submitPerpsTrade')(
          currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
        );
        const firstId = reportSubmission(actions);
        jest.advanceTimersByTime(1_000);
        setTrade({ id: 'new-trade', quote: buildQuote({ id: 'new-quote', funding: 'balance' }) });
        const second = getHandler('submitPerpsTrade')(
          currentGlobal, actions, { enclaveToken: 'token', quoteId: 'new-quote' },
        );
        reportSubmission(actions);
        const secondFeedback = currentGlobal.perps.feedback;

        earlier.resolve(buildOperation({ id: firstId, state: 'failed', error }));
        await first;
        jest.advanceTimersByTime(9_000);
        expect(currentGlobal.perps.feedback).toBe(secondFeedback);
        expect(currentGlobal.perps.trade).toBeUndefined();

        newer.resolve(buildOperation({ id: secondFeedback!.operationId, state: 'completed' }));
        await second;
        expect(currentGlobal.perps.feedback?.phase).toBe('done');
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('starts a wallet-funded deposit with a card while an earlier toast is visible', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote() });
      currentGlobal.perps.feedback = { accountId: ACCOUNT_ID, operationId: 'previous', phase: 'done' };
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      reportSubmission(actions);

      expect(currentGlobal.perps.feedback).toBeUndefined();
      const operation = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];
      result.resolve({ ...operation, state: 'unknown' });
      await submission;
      expect(currentGlobal.perps.feedback).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not confirm a partially filled close as a full success', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ kind: 'close', quote: buildQuote({ kind: 'close', funding: 'balance' }) });
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      const { id } = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];
      const partial = buildOperation({
        id, kind: 'close', stage: 'trade', orderStatus: 'filled', orderId: 42, createdAt: Date.now(),
        submittedOrderSize: '1', filledSize: '0.4',
      });

      actions.apiUpdate({ type: 'perpsOperationUpdated', operation: partial });
      expect(currentGlobal.perps.feedback?.phase).toBe('running');
      result.resolve({ ...partial, state: 'completed', error: 'PerpsPartialFill' });
      await submission;
      expect(currentGlobal.perps.feedback).toBeUndefined();
      expect(selectPerpsBannerOperation(currentGlobal)?.error).toBe('PerpsPartialFill');
    } finally {
      jest.useRealTimers();
    }
  });

  it('confirms a filled close while its payout is still pending', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ kind: 'close', quote: buildQuote({ kind: 'close', funding: 'balance' }) });
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      const { id } = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];
      const filled = buildOperation({
        id, kind: 'close', state: 'running', stage: 'withdrawal', orderStatus: 'filled', orderId: 42,
        submittedOrderSize: '1', filledSize: '1', createdAt: Date.now(),
      });

      actions.apiUpdate({ type: 'perpsOperationUpdated', operation: filled });
      expect(currentGlobal.perps.feedback?.phase).toBe('done');
      result.resolve({ ...filled, state: 'failed', error: 'PerpsExecutionUnknown' });
      await submission;
      expect(currentGlobal.perps.feedback?.phase).toBe('done');
      jest.advanceTimersByTime(3_000);
      expect(selectPerpsBannerOperation(currentGlobal)).toMatchObject({ id, stage: 'withdrawal' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps an outside failure visible when the user returns to Futures during its toast', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote({ funding: 'balance' }) });
      const actions = buildActions();
      actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));
      (callApiWithThrow as jest.Mock).mockImplementation(() => {
        const id = reportSubmission(actions);
        return Promise.resolve(
          buildOperation({ id, state: 'failed', createdAt: Date.now(), error: 'PerpsOrderRejected' }),
        );
      });

      await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

      expect(currentGlobal.perps.feedback?.phase).toBe('failed');
      expect(selectPerpsBannerOperation(currentGlobal)).toBeUndefined();
      currentGlobal = { ...currentGlobal, isFuturesOpen: true };
      expect(selectPerpsBannerOperation(currentGlobal)?.state).toBe('failed');
      jest.advanceTimersByTime(4_000);
      expect(selectPerpsBannerOperation(currentGlobal)?.state).toBe('failed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('sends nothing when the operation could not be saved', async () => {
    setTrade({ quote: buildQuote() });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => {
      throw new Error('Could not save the operation');
    });

    await getHandler('submitPerpsTrade')(currentGlobal, buildActions(), { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade?.step).toBe('review');
    expect(currentGlobal.byAccountId[ACCOUNT_ID].perpsReceipts).toEqual({});
  });

  it('saves the signed quote for the receipt together with the operation', async () => {
    setTrade({ quote: buildQuote() });
    let savedQuote: ApiPerpsQuote | undefined;
    (persistPerpsSubmission as jest.Mock).mockImplementation((operation: ApiPerpsOperation) => {
      savedQuote = getGlobal().byAccountId[ACCOUNT_ID].perpsReceipts?.[operation.id]?.quote;
    });
    (callApiWithThrow as jest.Mock).mockResolvedValue(undefined);

    await getHandler('submitPerpsTrade')(currentGlobal, buildActions(), { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(savedQuote).toMatchObject({ id: 'quote-1' });
  });

  it('fails the order in its modal when the worker does not answer', async () => {
    setTrade({ quote: buildQuote() });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockResolvedValue(undefined);
    const actions = buildActions();

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(actions.apiUpdate).toHaveBeenCalledWith({
      type: 'perpsOperationUpdated',
      operation: expect.objectContaining({ state: 'failed' }),
    });
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', error: 'PerpsExecutionUnknown' });
  });

  it('shows a completed toast for three seconds after a quick balance-funded order', async () => {
    jest.useFakeTimers();
    try {
      setTrade({ quote: buildQuote({ funding: 'balance' }) });
      const result = new Deferred<ApiPerpsOperation>();
      (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
      const actions = buildActions();
      const submission = getHandler('submitPerpsTrade')(
        currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
      );
      reportSubmission(actions);

      expect(currentGlobal.perps.feedback?.phase).toBe('running');

      const id = currentGlobal.perps.feedback!.operationId;
      result.resolve(buildOperation({ id, state: 'completed' }));
      await submission;
      expect(currentGlobal.perps.feedback?.phase).toBe('done');

      jest.advanceTimersByTime(2_999);
      expect(currentGlobal.perps.feedback?.phase).toBe('done');
      jest.advanceTimersByTime(1);
      expect(currentGlobal.perps.feedback).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reviews again after the SDK rejects an expired quote', async () => {
    setTrade({ quote: buildQuote() });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockRejectedValue(new Error('PerpsQuoteExpired'));
    const actions = buildActions();

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(actions.apiUpdate).toHaveBeenCalledWith({
      type: 'perpsOperationUpdated',
      operation: expect.objectContaining({ state: 'failed' }),
    });
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', operationId: undefined });
    expect(actions.preparePerpsTrade).toHaveBeenCalled();
  });

  it('reviews again when the SDK reports that the order changed', async () => {
    setTrade({ quote: buildQuote() });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockImplementation((_, __, ___, ____, operationId: string) => Promise.resolve(
      buildOperation({ id: operationId, state: 'failed', error: 'PerpsReviewChanged' }),
    ));
    const actions = buildActions();

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', operationId: undefined });
    expect(actions.preparePerpsTrade).toHaveBeenCalled();
  });

  it.each(['PerpsPositionChanged', 'PerpsPositionExists'])(
    'returns to the blocked review when execution reports %s', async (error) => {
      setTrade({ quote: buildQuote(), reviewNotice: 'PerpsReviewUpdated' });
      (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
      (callApiWithThrow as jest.Mock).mockImplementation((_, __, ___, ____, operationId: string) => Promise.resolve(
        buildOperation({ id: operationId, state: 'failed', error }),
      ));
      const actions = buildActions();

      await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

      expect(currentGlobal.perps.trade).toMatchObject({
        step: 'review', error: 'PerpsPositionChanged', quote: { id: 'quote-1' },
      });
      expect(currentGlobal.perps.trade?.reviewNotice).toBeUndefined();
      expect(actions.preparePerpsTrade).not.toHaveBeenCalled();
    },
  );

  it('opens the status when the exchange rejects the order after the receipt replaced the progress', async () => {
    setTrade({ quote: buildQuote({ kind: 'leverage' }) });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    const reason = '[HL_EXCHANGE_ERROR] Invalid nonce: duplicate nonce 1795355339367';
    (callApiWithThrow as jest.Mock).mockImplementation((...args: unknown[]) => {
      currentGlobal = {
        ...currentGlobal,
        perps: {
          ...currentGlobal.perps,
          trade: { ...currentGlobal.perps.trade!, step: 'receipt' },
        },
      };
      return Promise.resolve(buildOperation({
        id: args[4] as string, kind: 'leverage', state: 'failed', stage: 'finished', error: reason,
      }));
    });
    const actions = { ...buildActions(), showDialog: jest.fn() };

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'status' });
    expect(actions.showDialog).not.toHaveBeenCalled();
  });

  it('tells about a rejected order when the trade is already closed', async () => {
    setTrade({ quote: buildQuote({ kind: 'leverage' }) });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockImplementation((...args: unknown[]) => {
      currentGlobal = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } };
      return Promise.resolve(buildOperation({
        id: args[4] as string,
        kind: 'leverage',
        state: 'failed',
        error: '[HL_EXCHANGE_ERROR] Invalid nonce: duplicate nonce 1795355339367',
      }));
    });
    const actions = { ...buildActions(), showDialog: jest.fn() };

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(actions.showDialog).toHaveBeenCalledWith({ message: 'PerpsOrderRejected' });
  });

  it('never submits a quote that expired while the password was typed', async () => {
    setTrade({ quote: buildQuote({ expiresAt: Date.now() - 1 }) });
    const actions = buildActions();

    await getHandler('submitPerpsTrade')(currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(persistPerpsSubmission).not.toHaveBeenCalled();
    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(actions.preparePerpsTrade).toHaveBeenCalled();
  });

  it('never submits a new quote with the authorization of an earlier review', async () => {
    setTrade({ quote: buildQuote({ id: 'quote-2' }) });
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildOperation({}));

    await getHandler('submitPerpsTrade')(currentGlobal, buildActions(), { enclaveToken: 'token', quoteId: 'quote-1' });

    expect(persistPerpsSubmission).not.toHaveBeenCalled();
    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'password', quote: { id: 'quote-2' } });
  });
});

describe('preparePerpsTrade', () => {
  it.each(['quote', 'trade', 'screen', 'wallet', 'position error', 'fresh quote'])(
    'ignores an expiry callback after the %s changed', async (change) => {
      setTrade({
        step: change === 'screen' ? 'password' : 'review',
        error: change === 'position error' ? 'PerpsPositionChanged' : undefined,
        quote: buildQuote({ expiresAt: change === 'fresh quote' ? Date.now() + 60_000 : Date.now() - 1 }),
      });
      if (change === 'wallet') currentGlobal = { ...currentGlobal, currentAccountId: '1-mainnet' };
      (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({ id: 'quote-2' }));

      await getHandler('preparePerpsTrade')(currentGlobal, buildActions(), {
        tradeId: change === 'trade' ? 'old-trade' : 'trade-1',
        quoteId: change === 'quote' ? 'old-quote' : 'quote-1',
      });

      expect(currentGlobal.perps.trade?.quote?.id).toBe('quote-1');
      expect(callApiWithThrow).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['wallet', { accountId: '1-mainnet' }],
    ['asset', { assetId: 'hyperliquid:hl:ETH' }],
    ['kind', { kind: 'reduce' }],
    ['existence', { previousSize: undefined }],
    ['size', { previousSize: '2' }],
    ['side', { side: 'short' }],
    ['leverage', { previousLeverage: 3 }],
    ['margin mode', { isCross: true }],
    ['unchanged result', { kind: 'unchanged' }],
  ] as const)('blocks a reviewed position whose %s changed without replacing its values', async (_, change) => {
    setTrade({
      step: 'review',
      kind: 'edit',
      quote: buildQuote({ kind: 'increase', side: 'long', previousSize: '1', previousLeverage: 2, isCross: false }),
    });
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({
      id: 'quote-2', kind: 'increase', side: 'long', previousSize: '1', previousLeverage: 2, isCross: false, ...change,
    }));

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(currentGlobal.perps.trade).toMatchObject({
      step: 'review', error: 'PerpsPositionChanged', quote: { id: 'quote-1' },
    });
    expect(currentGlobal.perps.trade?.reviewNotice).toBeUndefined();
  });

  it('opens the review of an open paid with a Near Intents token', async () => {
    setTrade({ step: 'form', depositTokenId: 'ton-usdt' });
    currentGlobal = {
      ...currentGlobal,
      perps: {
        ...currentGlobal.perps,
        depositAssets: [{
          tokenId: 'ton-usdt', symbol: 'USDT', decimals: 6, blockchain: 'ton',
        } as NonNullable<GlobalState['perps']['depositAssets']>[number]],
      },
    };
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({ id: 'quote-2' }));

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(callApiWithThrow).toHaveBeenCalledWith(
      'perpsPrepareOrder',
      ACCOUNT_ID,
      expect.objectContaining({ depositFrom: expect.objectContaining({ symbol: 'USDT' }) }),
    );
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', quote: { id: 'quote-2' } });
  });

  it('opens the review of a reduce after a Near Intents token was picked for an increase', async () => {
    setNearReduce();
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({ id: 'quote-2', kind: 'reduce' }));

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(callApiWithThrow).toHaveBeenCalledWith(
      'perpsPrepareOrder', ACCOUNT_ID, expect.not.objectContaining({ depositFrom: expect.anything() }),
    );
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', quote: { id: 'quote-2' } });
  });

  it('does not replace the reviewed change with a change of another kind', async () => {
    setTrade({ step: 'review', kind: 'edit', quote: buildQuote({ kind: 'increase' }) });
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({ id: 'quote-2', kind: 'reduce' }));

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(currentGlobal.perps.trade).toMatchObject({ error: 'PerpsPositionChanged', quote: { id: 'quote-1' } });
  });

  it('tells that the review changed once the new quote arrives', async () => {
    setTrade({ step: 'review', kind: 'edit', quote: buildQuote({ kind: 'increase', previousSize: '1' }) });
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({
      id: 'quote-2', kind: 'increase', previousSize: '1.0', markPrice: '101', notional: '202',
    }));

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(currentGlobal.perps.trade).toMatchObject({
      step: 'review', reviewNotice: 'PerpsReviewUpdated', quote: { id: 'quote-2', markPrice: '101', notional: '202' },
    });
    expect(currentGlobal.perps.trade?.error).toBeUndefined();
  });

  it.each(['PerpsPositionChanged', 'PerpsPositionExists'])(
    'shows a position notice after %s instead of claiming that prices updated', async (error) => {
      setTrade({ step: 'review', quote: buildQuote(), reviewNotice: 'PerpsReviewUpdated' });
      (callApiWithThrow as jest.Mock).mockRejectedValue(new Error(error));

      await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

      expect(currentGlobal.perps.trade).toMatchObject({ error: 'PerpsPositionChanged', quote: { id: 'quote-1' } });
      expect(currentGlobal.perps.trade?.reviewNotice).toBeUndefined();
    },
  );

  it('drops the quote of the previous amount and lets the user review again', async () => {
    setTrade({ step: 'form' });
    const reply = new Deferred<ApiPerpsQuote>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);

    const preparing = getHandler('preparePerpsTrade')(currentGlobal, buildActions());
    currentGlobal = getHandler('setPerpsTradeAmount')(currentGlobal, buildActions(), { amount: '1000' }) as GlobalState;
    reply.resolve(buildQuote());
    await preparing;

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'form', amount: '1000' });
    expect(currentGlobal.perps.trade?.quote).toBeUndefined();
    expect(currentGlobal.perps.trade?.isPreparing).toBeUndefined();
  });

  it.each([
    ['the form, after a refresh of the Review screen', 'review', 'form'],
    ['the wallet list', 'form', 'selectAccount'],
  ] as const)('leaves the user on %s when the quote arrives', async (_, step, nextStep) => {
    setTrade({ step, quote: buildQuote() });
    const reply = new Deferred<ApiPerpsQuote>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);

    const preparing = getHandler('preparePerpsTrade')(currentGlobal, buildActions());
    currentGlobal = getHandler('setPerpsTradeStep')(currentGlobal, buildActions(), { step: nextStep }) as GlobalState;
    reply.resolve(buildQuote({ id: 'quote-2' }));
    await preparing;

    expect(currentGlobal.perps.trade).toMatchObject({ step: nextStep, quote: { id: 'quote-1' } });
    expect(currentGlobal.perps.trade?.isPreparing).toBeUndefined();
  });

  it.each([
    ['form', false], ['form', true], ['wallet', false], ['wallet', true],
  ] as const)('drops a late refresh on another %s, including failure %s', async (destination, hasFailed) => {
    setTrade({ step: 'review', quote: buildQuote() });
    const reply = new Deferred<ApiPerpsQuote>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);

    const preparing = getHandler('preparePerpsTrade')(currentGlobal, buildActions());
    currentGlobal = destination === 'wallet'
      ? { ...currentGlobal, currentAccountId: '1-mainnet' }
      : { ...currentGlobal, perps: { ...currentGlobal.perps, trade: { ...currentGlobal.perps.trade!, step: 'form' } } };
    if (hasFailed) {
      reply.reject(new Error('PerpsPositionChanged'));
    } else {
      reply.resolve(buildQuote({ id: 'quote-2', side: 'short' }));
    }
    await preparing;

    expect(currentGlobal.perps.trade?.quote?.id).toBe('quote-1');
    expect(currentGlobal.perps.trade?.error).toBeUndefined();
    expect(currentGlobal.perps.trade?.isPreparing).toBeUndefined();
  });

  it('shows a toast and opens no review when a close cannot be prepared, as on iOS', async () => {
    setTrade({ step: 'review', kind: 'close' });
    (callApiWithThrow as jest.Mock).mockRejectedValue(new Error('PerpsTradingUnavailable'));
    const actions = buildActions();

    await getHandler('preparePerpsTrade')(currentGlobal, actions);

    expect(currentGlobal.perps.trade).toBeUndefined();
    expect(actions.showError).toHaveBeenCalled();
  });

  it('tells the balance a refreshed quote needs', async () => {
    setTrade({ step: 'review', fundingSource: 'balance', quote: buildQuote() });
    (callApiWithThrow as jest.Mock).mockRejectedValue(
      Object.assign(new Error('PerpsInsufficientBalance'), { requiredBalance: '3.01', availableBalance: '0.5' }),
    );

    await getHandler('preparePerpsTrade')(currentGlobal, buildActions());

    expect(currentGlobal.perps.trade).toMatchObject({
      step: 'review',
      error: 'PerpsInsufficientBalance',
      errorDetails: { requiredBalance: '3.01', availableBalance: '0.5' },
    });
  });
});

describe('a withdrawal after a close', () => {
  it('shows that the funds stayed on the perps balance and stores no operation', () => {
    setTrade({});
    const actions = { ...buildActions(), showDialog: jest.fn() };

    getHandler('apiUpdate')(currentGlobal, actions, {
      type: 'walletWithdraw', accountId: ACCOUNT_ID, error: 'Exchange request timed out',
    });

    expect(actions.showDialog).toHaveBeenCalledWith({ message: 'PerpsWithdrawalLeftOnBalance' });
    expect(currentGlobal.byAccountId[ACCOUNT_ID].perpsOperations).toBeUndefined();
  });

  it('stays quiet when the withdrawal succeeds', () => {
    setTrade({});
    const actions = { ...buildActions(), showDialog: jest.fn() };

    getHandler('apiUpdate')(currentGlobal, actions, {
      type: 'walletWithdraw', accountId: ACCOUNT_ID, amount: '10',
    });

    expect(actions.showDialog).not.toHaveBeenCalled();
  });
});

describe('the receipt of a submitted trade', () => {
  it('replaces the progress of a leverage change once the operation goes out, as on iOS', () => {
    setTrade({ step: 'progress', kind: 'edit', operationId: 'op-1', quote: buildQuote({ kind: 'leverage' }) });

    getHandler('apiUpdate')(currentGlobal, buildActions(), {
      type: 'perpsOperationUpdated', operation: buildOperation({ stage: 'deposit' }),
    });

    expect(currentGlobal.perps.trade?.step).toBe('receipt');
    expect(currentGlobal.byAccountId[ACCOUNT_ID].perpsOperations?.['op-1']).toBeDefined();
    // A dev build rejects a second `setGlobal` of a global derived before the first one
    expect(setGlobal).toHaveBeenCalledTimes(1);
  });

  it('keeps the progress for an operation that failed before the submission', () => {
    setTrade({ step: 'progress', operationId: 'op-1' });

    getHandler('apiUpdate')(currentGlobal, buildActions(), {
      type: 'perpsOperationUpdated', operation: buildOperation({ state: 'failed', error: 'PerpsQuoteExpired' }),
    });

    expect(currentGlobal.perps.trade?.step).toBe('progress');
  });

  it('forgets the receipts of operations the journal dropped', () => {
    setTrade({ step: 'receipt', operationId: 'op-2' });
    const kept = buildOperation({ id: 'op-2', state: 'completed' });
    setOperations(ACCOUNT_ID, [kept]);
    currentGlobal = addPerpsReceipt(currentGlobal, ACCOUNT_ID, 'op-1', buildQuote());
    currentGlobal = addPerpsReceipt(currentGlobal, ACCOUNT_ID, 'op-2', buildQuote());

    getHandler('apiUpdate')(currentGlobal, buildActions(), { type: 'perpsOperationUpdated', operation: kept });

    expect(Object.keys(currentGlobal.byAccountId[ACCOUNT_ID].perpsReceipts!)).toEqual(['op-2']);
  });
});

describe('loadPerpsTradePreview', () => {
  it('loads the funding requirements when the account lacks funds', async () => {
    setTrade({ step: 'form' });
    (callApiWithThrow as jest.Mock).mockRejectedValue(new Error('PerpsInsufficientUsdc'));
    const actions = buildActions();

    await getHandler('loadPerpsTradePreview')(currentGlobal, actions);

    expect(currentGlobal.perps.trade?.error).toBe('PerpsInsufficientUsdc');
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalled();
  });

  it('estimates a reduce after a Near Intents token was picked for an increase', async () => {
    setNearReduce();
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote({ kind: 'reduce' }));

    await getHandler('loadPerpsTradePreview')(currentGlobal, buildActions());

    expect(callApiWithThrow).toHaveBeenCalledWith(
      'perpsPreviewOrder', ACCOUNT_ID, expect.not.objectContaining({ depositFrom: expect.anything() }),
    );
    expect(currentGlobal.perps.trade?.preview).toMatchObject({ kind: 'reduce' });
  });

  it('tells at once that a pending operation blocks the change the quote turned out to be', async () => {
    setTrade({ step: 'form' });
    setOperations(ACCOUNT_ID, [buildOperation({ id: 'op-2', state: 'running', stage: 'trade' })]);
    (callApiWithThrow as jest.Mock).mockResolvedValue(buildQuote());

    await getHandler('loadPerpsTradePreview')(currentGlobal, buildActions());

    expect(currentGlobal.perps.trade).toMatchObject({ error: 'PerpsOperationPending', preview: { id: 'quote-1' } });
  });

  it('drops an estimate of the previous amount and waits for the estimate of the new one', async () => {
    setTrade({ step: 'form' });
    const reply = new Deferred<ApiPerpsQuote>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);

    const loading = getHandler('loadPerpsTradePreview')(currentGlobal, buildActions());
    currentGlobal = getHandler('setPerpsTradeAmount')(currentGlobal, buildActions(), { amount: '1000' }) as GlobalState;
    reply.resolve(buildQuote());
    await loading;

    expect(currentGlobal.perps.trade).toMatchObject({ amount: '1000', isPreviewLoading: true });
    expect(currentGlobal.perps.trade?.preview).toBeUndefined();
  });

  it('keeps the minimum the SDK named until the amount changes', async () => {
    setTrade({ step: 'form', amount: '5' });
    (callApiWithThrow as jest.Mock).mockRejectedValue(
      Object.assign(new Error('PerpsAmountTooSmall'), { minimumAmount: '10.004', isMinimumExclusive: false }),
    );

    await getHandler('loadPerpsTradePreview')(currentGlobal, buildActions());
    expect(currentGlobal.perps.trade).toMatchObject({
      error: 'PerpsAmountTooSmall', errorDetails: { minimumAmount: '10.004', isMinimumExclusive: false },
    });

    currentGlobal = getHandler('setPerpsTradeAmount')(currentGlobal, buildActions(), { amount: '20' }) as GlobalState;
    expect(currentGlobal.perps.trade?.errorDetails).toBeUndefined();
  });
});

describe('loadPerpsFundingRequirements', () => {
  it('drops the requirements of the previous amount, which would block the new one', async () => {
    setTrade({ step: 'form', amount: '1000' });
    const reply = new Deferred<ApiPerpsFundingRequirements>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);

    const loading = getHandler('loadPerpsFundingRequirements')(currentGlobal, buildActions());
    currentGlobal = getHandler('setPerpsTradeAmount')(currentGlobal, buildActions(), { amount: '10' }) as GlobalState;
    reply.resolve({ needsUsdc: true } as ApiPerpsFundingRequirements);
    await loading;

    expect(currentGlobal.perps.trade?.amount).toBe('10');
    expect(currentGlobal.perps.trade?.funding).toBeUndefined();
  });
});

describe('confirmPerpsTrade', () => {
  it.each(['open', 'increase', 'leverage'] as const)(
    'keeps an unaccepted %s trade on review', (kind) => {
      setTrade({ step: 'review', quote: buildQuote({ kind }) });

      getHandler('confirmPerpsTrade')(currentGlobal, buildActions(), { quoteId: 'quote-1' });

      expect(currentGlobal.perps.trade?.step).toBe('review');
    },
  );

  it.each(['open', 'increase', 'leverage'] as const)('authorizes an accepted %s trade', (kind) => {
    setTrade({ step: 'review', quote: buildQuote({ kind }) });
    setRiskDisclosureAccepted();

    getHandler('confirmPerpsTrade')(currentGlobal, buildActions(), { quoteId: 'quote-1' });

    expect(currentGlobal.perps.trade?.step).toBe('password');
  });

  it.each(['close', 'reduce'] as const)('authorizes %s without risk consent', (kind) => {
    setTrade({ step: 'review', quote: buildQuote({ kind }) });

    getHandler('confirmPerpsTrade')(currentGlobal, buildActions(), { quoteId: 'quote-1' });

    expect(currentGlobal.perps.trade?.step).toBe('password');
  });

  function setRiskDisclosureAccepted() {
    currentGlobal = {
      ...currentGlobal,
      settings: { ...currentGlobal.settings, acceptedTermsVersions: { futures: 1 } },
    };
  }

  it.each(['position change', 'wallet switch', 'unchanged quote'])(
    'opens no authorization after a %s', (reason) => {
      setTrade({
        step: 'review',
        quote: buildQuote(reason === 'unchanged quote' ? { kind: 'unchanged' } : {}),
        error: reason === 'position change' ? 'PerpsPositionChanged' : undefined,
      });
      setRiskDisclosureAccepted();
      if (reason === 'wallet switch') currentGlobal = { ...currentGlobal, currentAccountId: '1-mainnet' };

      getHandler('confirmPerpsTrade')(currentGlobal, buildActions(), { quoteId: 'quote-1' });

      expect(currentGlobal.perps.trade?.step).toBe('review');
    },
  );

  it('requires another confirmation of the refreshed values after waiting for an expired quote', async () => {
    setTrade({ step: 'review', quote: buildQuote({ expiresAt: Date.now() - 1 }) });
    setRiskDisclosureAccepted();
    const reply = new Deferred<ApiPerpsQuote>();
    (callApiWithThrow as jest.Mock).mockReturnValue(reply.promise);
    const actions = buildActions();
    actions.preparePerpsTrade.mockImplementation(() => getHandler('preparePerpsTrade')(currentGlobal, actions));

    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-1' });
    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-1' });
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', isPreparing: true });

    reply.resolve(buildQuote({ id: 'quote-2', markPrice: '101' }));
    await actions.preparePerpsTrade.mock.results[0].value;
    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-1' });
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'review', quote: { id: 'quote-2', markPrice: '101' } });

    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-2' });
    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-2' });
    expect(currentGlobal.perps.trade?.step).toBe('password');
    expect(callApiWithThrow).toHaveBeenCalledTimes(1);
  });

  it('prepares the order again instead of asking for the password with an expired quote', () => {
    setTrade({ step: 'review', quote: buildQuote({ expiresAt: Date.now() - 1 }) });
    setRiskDisclosureAccepted();
    const actions = buildActions();

    getHandler('confirmPerpsTrade')(currentGlobal, actions, { quoteId: 'quote-1' });

    expect(actions.preparePerpsTrade).toHaveBeenCalled();
    expect(currentGlobal.perps.trade?.step).toBe('review');
  });
});

describe('reconcilePerpsOperations', () => {
  const running = {
    id: 'op-1', accountId: ACCOUNT_ID, assetId: 'hyperliquid:hl:BTC', kind: 'open', state: 'running',
    stage: 'trade', createdAt: 1,
  } as const;

  function setRunningOperation() {
    setTrade({});
    currentGlobal = {
      ...currentGlobal,
      byAccountId: { [ACCOUNT_ID]: { perpsOperations: { [running.id]: running } } },
    };
  }

  it.each([
    ['the SDK fails it', { ...running, state: 'failed', stage: 'finished' }],
    ['the SDK does not answer', undefined],
  ])('fails an operation an earlier launch left running when %s', async (_, reply) => {
    setRunningOperation();
    (callApi as jest.Mock).mockResolvedValue(reply);
    const actions = buildActions();

    await getHandler('reconcilePerpsOperations')(currentGlobal, actions);

    expect(callApi).toHaveBeenCalledWith('perpsReconcileOperation', ACCOUNT_ID, running);
    expect(actions.apiUpdate).toHaveBeenCalledWith({
      type: 'perpsOperationUpdated',
      operation: { ...running, state: 'failed', stage: 'finished' },
    });
  });

  it('keeps an operation of an earlier popup running while the SDK still executes it', async () => {
    setRunningOperation();
    (callApi as jest.Mock).mockResolvedValue({ ...running });
    const actions = buildActions();

    await getHandler('reconcilePerpsOperations')(currentGlobal, actions);

    expect(actions.apiUpdate).not.toHaveBeenCalled();
  });

  it('ignores a restored record of another operation', async () => {
    setTrade({});
    const saved = {
      id: 'op-1', accountId: ACCOUNT_ID, assetId: 'hyperliquid:hl:BTC', kind: 'open', state: 'unknown',
      stage: 'trade', createdAt: 1,
    } as const;
    currentGlobal = {
      ...currentGlobal,
      byAccountId: { [ACCOUNT_ID]: { perpsOperations: { [saved.id]: saved } } },
    };
    (callApi as jest.Mock).mockResolvedValue({ ...saved, assetId: 'hyperliquid:hl:ETH', state: 'completed' });
    const actions = buildActions();

    await getHandler('reconcilePerpsOperations')(currentGlobal, actions);

    expect(actions.apiUpdate).not.toHaveBeenCalled();
  });
});

describe('the withdrawal of released funds', () => {
  const partial = {
    id: 'op-1', accountId: ACCOUNT_ID, assetId: 'hyperliquid:hl:BTC', kind: 'reduce', state: 'partial',
    stage: 'withdrawal', createdAt: 1,
  } as const;

  function setPartialOperation(step: PerpsTradeState['step']) {
    setTrade({ step, operationId: partial.id });
    currentGlobal = {
      ...currentGlobal,
      byAccountId: {
        [ACCOUNT_ID]: { ...currentGlobal.byAccountId[ACCOUNT_ID], perpsOperations: { [partial.id]: partial } },
      },
    };
  }

  it('asks to confirm the amount the SDK prepared', async () => {
    setPartialOperation('status');
    (callApiWithThrow as jest.Mock).mockResolvedValue('12.5');

    await getHandler('preparePerpsWithdrawal')(currentGlobal, buildActions(), { operationId: partial.id });

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'withdrawal', withdrawalAmount: '12.5' });
  });

  it('prepares nothing while trading is unavailable', async () => {
    setPartialOperation('status');
    currentGlobal = updatePerpsSnapshot(currentGlobal, ACCOUNT_ID, {
      ...buildPerpsMarketFixture(),
      positions: [],
      totalEquity: '0',
      totalPnl: '0',
      timestamp: 2,
      unavailableDexs: [],
      tradingAvailability: { isAvailable: false, reason: 'PerpsTradingUnavailable' },
    });

    await getHandler('preparePerpsWithdrawal')(currentGlobal, buildActions(), { operationId: partial.id });

    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'status', error: 'PerpsTradingUnavailable' });
  });

  it('keeps the operation partial when the retry fails before submission', async () => {
    setPartialOperation('withdrawalPassword');
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockRejectedValue(new Error('PerpsQuoteExpired'));
    const actions = buildActions();

    await getHandler('submitPerpsWithdrawal')(currentGlobal, actions, {
      operationId: partial.id,
      enclaveToken: 'token',
    });

    expect(persistPerpsSubmission).toHaveBeenCalledWith(expect.objectContaining({ state: 'running' }));
    expect(actions.apiUpdate).toHaveBeenCalledWith({
      type: 'perpsOperationUpdated',
      operation: expect.objectContaining({ state: 'partial' }),
    });
  });
});

describe('the withdrawal from the Hyperliquid balance', () => {
  const quote = {
    id: 'withdrawal-1',
    accountId: ACCOUNT_ID,
    balance: '1.5',
    amount: '1.47',
    bridgeFee: '0.2',
    receiveAmount: '1.27',
    destination: '0x1',
    expiresAt: Date.now() + 60_000,
  };

  function buildWithdrawalActions() {
    return { ...buildActions(), preparePerpsBalanceWithdrawal: jest.fn(), showError: jest.fn() };
  }

  it('shows a toast instead of the review when there is nothing to withdraw', async () => {
    setTrade({ step: 'balanceWithdrawal', kind: undefined });
    (callApiWithThrow as jest.Mock).mockRejectedValue(new Error('PerpsNothingToWithdraw'));
    const actions = buildWithdrawalActions();

    await getHandler('preparePerpsBalanceWithdrawal')(currentGlobal, actions);

    expect(currentGlobal.perps.trade).toBeUndefined();
    expect(actions.showError).toHaveBeenCalled();
  });

  it('asks to confirm a refreshed quote again', async () => {
    setTrade({ step: 'balanceWithdrawal', kind: undefined, balanceWithdrawal: { ...quote, expiresAt: 0 } });
    (callApiWithThrow as jest.Mock).mockResolvedValue({ ...quote, id: 'withdrawal-2' });

    await getHandler('preparePerpsBalanceWithdrawal')(currentGlobal, buildWithdrawalActions());

    expect(currentGlobal.perps.trade).toMatchObject({
      step: 'balanceWithdrawal',
      reviewNotice: 'PerpsBalanceWithdrawalUpdated',
      balanceWithdrawal: { id: 'withdrawal-2' },
    });
  });

  it('keeps the withdrawal in its modal until the SDK submits it, then returns to the Futures home', async () => {
    setTrade({ step: 'balanceWithdrawalPassword', kind: undefined, balanceWithdrawal: quote });
    currentGlobal = {
      ...currentGlobal,
      isFuturesOpen: true,
      perps: {
        ...currentGlobal.perps,
        navigation: { screen: 'market', assetId: 'hyperliquid:hl:BTC' },
        feedback: { accountId: ACCOUNT_ID, operationId: 'previous', phase: 'done' },
      },
    };
    (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
      setOperations(ACCOUNT_ID, [operation]);
    });
    const result = new Deferred<ApiPerpsOperation>();
    (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
    const actions = buildWithdrawalActions();
    actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));

    const submission = getHandler('submitPerpsBalanceWithdrawal')(currentGlobal, actions, { enclaveToken: 'token' });

    expect(callApiWithThrow).toHaveBeenCalledWith(
      'perpsExecuteBalanceWithdrawal', ACCOUNT_ID, 'token', quote.id, expect.any(String),
    );
    expect(currentGlobal.perps.trade?.step).toBe('progress');

    const id = reportSubmission(actions, 'withdrawal');
    expect(currentGlobal.perps.trade).toBeUndefined();
    expect(currentGlobal.perps.navigation.screen).toBe('home');
    expect(currentGlobal.perps.feedback).toBeUndefined();

    result.resolve(buildOperation({ id, assetId: 'USDC', kind: 'withdraw', state: 'completed', stage: 'finished' }));
    await submission;
    expect(currentGlobal.perps.trade).toBeUndefined();
  });

  it('reviews a new quote without closing the modal when the balance changed before signing', async () => {
    setTrade({ step: 'balanceWithdrawalPassword', kind: undefined, balanceWithdrawal: quote });
    (persistPerpsSubmission as jest.Mock).mockImplementation((operation) => {
      setOperations(ACCOUNT_ID, [operation]);
    });
    const result = new Deferred<ApiPerpsOperation>();
    (callApiWithThrow as jest.Mock).mockReturnValue(result.promise);
    const actions = buildWithdrawalActions();
    actions.apiUpdate.mockImplementation((update) => getHandler('apiUpdate')(currentGlobal, actions, update));

    const submission = getHandler('submitPerpsBalanceWithdrawal')(currentGlobal, actions, { enclaveToken: 'token' });
    const operation: ApiPerpsOperation = (persistPerpsSubmission as jest.Mock).mock.calls[0][0];

    expect(currentGlobal.perps.trade?.step).toBe('progress');

    result.resolve({ ...operation, state: 'failed', error: 'PerpsReviewChanged' });
    await submission;
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'balanceWithdrawal', operationId: undefined });
    expect(actions.preparePerpsBalanceWithdrawal).toHaveBeenCalled();
    expect(selectPerpsBannerOperation(currentGlobal)).toBeUndefined();
  });

  it('shows why a withdrawal failed before its submission in the same modal', async () => {
    setTrade({ step: 'balanceWithdrawalPassword', kind: undefined, balanceWithdrawal: quote });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    (callApiWithThrow as jest.Mock).mockImplementation((_, ...args: string[]) => Promise.resolve(buildOperation({
      id: args[3], assetId: 'USDC', kind: 'withdraw', state: 'failed', error: 'PerpsWithdrawalPending',
    })));
    const actions = buildWithdrawalActions();

    await getHandler('submitPerpsBalanceWithdrawal')(currentGlobal, actions, { enclaveToken: 'token' });

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'balanceWithdrawal', error: 'PerpsWithdrawalPending' });
  });
});

describe('late SDK replies', () => {
  it('do not reach a trade started after the request', async () => {
    setTrade({ step: 'review', kind: 'close' });
    let resolveQuote: (quote: ApiPerpsQuote) => void = () => undefined;
    (callApiWithThrow as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveQuote = resolve;
    }));

    const preparing = getHandler('preparePerpsTrade')(currentGlobal, buildActions());
    currentGlobal = {
      ...currentGlobal,
      perps: {
        ...currentGlobal.perps,
        trade: { ...currentGlobal.perps.trade!, id: 'trade-2', assetId: 'hyperliquid:hl:ETH', step: 'form' },
      },
    };
    resolveQuote(buildQuote({ kind: 'close' }));
    await preparing;

    expect(currentGlobal.perps.trade).toMatchObject({ id: 'trade-2', step: 'form' });
    expect(currentGlobal.perps.trade?.quote).toBeUndefined();
  });

  it('do not change the trade of another account after the switch', async () => {
    setTrade({ quote: buildQuote() });
    (persistPerpsSubmission as jest.Mock).mockImplementation(() => undefined);
    let resolveOperation: (value: unknown) => void = () => undefined;
    (callApiWithThrow as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveOperation = resolve;
    }));
    const actions = buildActions();

    const submitting = getHandler('submitPerpsTrade')(
      currentGlobal, actions, { enclaveToken: 'token', quoteId: 'quote-1' },
    );
    currentGlobal = {
      ...currentGlobal,
      currentAccountId: '1-mainnet',
      perps: { ...currentGlobal.perps, trade: { ...currentGlobal.perps.trade!, id: 'trade-2', step: 'form' } },
    };
    resolveOperation({ id: 'op', accountId: ACCOUNT_ID, state: 'completed' });
    await submitting;

    expect(currentGlobal.perps.trade).toMatchObject({ id: 'trade-2', step: 'form' });
    expect(actions.loadPerpsSnapshot).not.toHaveBeenCalled();
  });
});

describe('reconcilePerpsOperations', () => {
  it('reads back every unfinished operation except those running in this session', async () => {
    setTrade({});
    const earlier = buildOperation({ id: 'earlier', createdAt: 1 });
    const unknown = buildOperation({ id: 'unknown', state: 'unknown', createdAt: Date.now() + 60_000 });
    const running = buildOperation({ id: 'running', createdAt: Date.now() + 60_000 });
    const completed = buildOperation({ id: 'completed', state: 'completed' });
    setOperations('1-mainnet', [earlier, unknown, running, completed]);
    (callApi as jest.Mock).mockImplementation((_, __, operation: ApiPerpsOperation) => Promise.resolve(operation));

    await getHandler('reconcilePerpsOperations')(currentGlobal, buildActions());
    await getHandler('reconcilePerpsOperations')(currentGlobal, buildActions());

    expect(callApi).toHaveBeenCalledTimes(4);
    expect((callApi as jest.Mock).mock.calls.map(([, , operation]) => operation.id))
      .toEqual(['earlier', 'unknown', 'earlier', 'unknown']);
  });

  it('runs once while the previous run is in progress', async () => {
    setTrade({});
    setOperations('2-mainnet', [buildOperation({ id: 'earlier', state: 'unknown', createdAt: 1 })]);
    let resolve: (value?: unknown) => void = () => undefined;
    (callApi as jest.Mock).mockReturnValue(new Promise((done) => {
      resolve = done;
    }));

    const first = getHandler('reconcilePerpsOperations')(currentGlobal, buildActions());
    const second = getHandler('reconcilePerpsOperations')(currentGlobal, buildActions());
    resolve();
    await Promise.all([first, second]);

    expect(callApi).toHaveBeenCalledTimes(1);
  });
});

describe('switchPerpsTradeAccount', () => {
  const OTHER_ACCOUNT_ID = '1-mainnet';
  const PERPS_ACCOUNT = { type: 'mnemonic', byChain: { arbitrum: { address: '0x2' } } } as Account;

  function setSwitchTrade(trade: Partial<PerpsTradeState> = {}, otherAccount = PERPS_ACCOUNT) {
    setTrade({ step: 'selectAccount', ...trade });
    const accounts = currentGlobal.accounts!;
    currentGlobal = {
      ...currentGlobal,
      accounts: { ...accounts, byId: { ...accounts.byId, [OTHER_ACCOUNT_ID]: otherAccount } },
    };
  }

  // The chosen wallet becomes current, and its snapshot has not loaded yet
  function mockSwitch(cb?: NoneToVoidFunction) {
    (switchAccount as jest.Mock).mockImplementation((_, accountId: string) => {
      cb?.();
      currentGlobal = { ...currentGlobal, currentAccountId: accountId };
    });
  }

  function buildSnapshot(balance: string) {
    return {
      ...buildPerpsMarketFixture(),
      positions: [],
      spendableUsdcByDex: { '': balance },
      totalEquity: '0',
      totalPnl: '0',
      timestamp: Date.now(),
      unavailableDexs: [],
      tradingAvailability: { isAvailable: true },
    };
  }

  function setSwitchTradeWithBalance() {
    setSwitchTrade();
    currentGlobal = updatePerpsMarket(currentGlobal, {
      ...buildPerpsMarketFixture([
        {
          id: 'hyperliquid:hl:BTC', dex: '', maxLeverage: 5, tradingAvailability: { isAvailable: true },
        } as ApiPerpsMarketAsset,
      ]),
      limits: { minPositionMarginUsdc: '5', minOpenDepositUsdc: '10.2', minIncreaseDepositUsdc: '10.2' },
    });
    currentGlobal = updatePerpsSnapshot(currentGlobal, ACCOUNT_ID, buildSnapshot('0'));
    mockSwitch();
  }

  it('moves the open form to the chosen wallet before the switch and starts it over', async () => {
    setSwitchTrade({ amount: '50' });
    let accountIdDuringSwitch: string | undefined;
    mockSwitch(() => {
      accountIdDuringSwitch = currentGlobal.perps.trade?.accountId;
    });
    const actions = buildActions();

    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });

    expect(accountIdDuringSwitch).toBe(OTHER_ACCOUNT_ID);
    expect(currentGlobal.perps.trade).toMatchObject({
      accountId: OTHER_ACCOUNT_ID, kind: 'open', step: 'form', amount: '', assetId: 'hyperliquid:hl:BTC', side: 'long',
    });
    expect(currentGlobal.perps.trade?.id).not.toBe('trade-1');
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalledTimes(1);
  });

  it('defaults to Futures Balance when the new wallet already has enough USDC loaded', async () => {
    setSwitchTradeWithBalance();
    currentGlobal = updatePerpsSnapshot(currentGlobal, OTHER_ACCOUNT_ID, buildSnapshot('20'));
    const actions = buildActions();

    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });

    expect(currentGlobal.perps.trade).toMatchObject({ step: 'form', fundingSource: 'balance' });
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['20', false, 'balance'],
    ['2', false, 'bridge'],
    ['20', true, 'bridge'],
  ])('uses the first balance of %s USDC with manual selection %s', async (balance, isManual, expected) => {
    setSwitchTradeWithBalance();
    const actions = buildActions();

    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });

    if (isManual) {
      getHandler('setPerpsTradeFundingSource')(currentGlobal, actions, { fundingSource: 'bridge' });
    }
    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot(balance));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);

    expect(currentGlobal.perps.trade?.fundingSource ?? 'bridge').toBe(expected);
    expect(actions.loadPerpsSnapshot).toHaveBeenCalledTimes(1);
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalledTimes(expected === 'balance' ? 2 : 1);
  });

  it('moves an automatic source back to the wallet once the Futures Balance no longer covers the order', async () => {
    setSwitchTradeWithBalance();
    const actions = buildActions();
    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });
    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot('20'));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);
    expect(currentGlobal.perps.trade?.fundingSource).toBe('balance');

    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot('2'));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);

    expect(currentGlobal.perps.trade?.fundingSource).toBe('bridge');
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalledTimes(3);
  });

  it('reloads the requirements of an empty form paid from the Futures Balance once the balance changes', async () => {
    setSwitchTradeWithBalance();
    const actions = buildActions();
    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });
    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot('20'));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);
    const trade = currentGlobal.perps.trade!;
    const funding = { usdcBalance: '20' } as PerpsTradeState['funding'];
    currentGlobal = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: { ...trade, funding } } };
    actions.loadPerpsFundingRequirements.mockClear();

    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot('20'));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);
    expect(actions.loadPerpsFundingRequirements).not.toHaveBeenCalled();

    (callApi as jest.Mock).mockResolvedValueOnce(buildSnapshot('30'));
    await getHandler('loadPerpsSnapshot')(currentGlobal, actions);
    expect(actions.loadPerpsFundingRequirements).toHaveBeenCalledTimes(1);
  });

  it('leaves alone a form the user closed during the switch', async () => {
    setSwitchTrade();
    mockSwitch(() => {
      currentGlobal = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } };
    });
    const actions = buildActions();

    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });

    expect(currentGlobal.perps.trade).toBeUndefined();
    expect(actions.loadPerpsFundingRequirements).not.toHaveBeenCalled();
  });

  it('ignores another wallet while a switch is in progress', async () => {
    setSwitchTrade({ accountId: OTHER_ACCOUNT_ID });

    await getHandler('switchPerpsTradeAccount')(currentGlobal, buildActions(), { accountId: '2-mainnet' });

    expect(switchAccount).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade?.accountId).toBe(OTHER_ACCOUNT_ID);
  });

  it('ignores a trade other than a new position', async () => {
    setSwitchTrade({ kind: 'edit' });
    const trade = currentGlobal.perps.trade;

    await getHandler('switchPerpsTradeAccount')(currentGlobal, buildActions(), { accountId: OTHER_ACCOUNT_ID });

    expect(switchAccount).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toBe(trade);
  });

  it.each([
    ['a view-only wallet', OTHER_ACCOUNT_ID, { ...PERPS_ACCOUNT, type: 'view' }],
    ['a wallet without an Arbitrum address', OTHER_ACCOUNT_ID, { ...PERPS_ACCOUNT, byChain: {} }],
    ['a wallet that does not exist', '2-mainnet', PERPS_ACCOUNT],
  ] as const)('refuses %s', async (_, accountId, otherAccount) => {
    setSwitchTrade({}, otherAccount as Account);
    const trade = currentGlobal.perps.trade;

    await getHandler('switchPerpsTradeAccount')(currentGlobal, buildActions(), { accountId });

    expect(switchAccount).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toBe(trade);
  });

  it('goes back to the form with its values when the user picks the current wallet', async () => {
    setSwitchTrade({ amount: '50', leverage: 5 });

    await getHandler('switchPerpsTradeAccount')(currentGlobal, buildActions(), { accountId: ACCOUNT_ID });

    expect(switchAccount).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toMatchObject({ id: 'trade-1', step: 'form', amount: '50', leverage: 5 });
  });

  it('opens the status of an operation that blocks the new wallet', async () => {
    setSwitchTrade();
    currentGlobal = {
      ...currentGlobal,
      byAccountId: {
        ...currentGlobal.byAccountId,
        [OTHER_ACCOUNT_ID]: { perpsOperations: { 'op-1': buildOperation({ accountId: OTHER_ACCOUNT_ID }) } },
      },
    };
    mockSwitch();
    const actions = buildActions();

    await getHandler('switchPerpsTradeAccount')(currentGlobal, actions, { accountId: OTHER_ACCOUNT_ID });

    expect(actions.openPerpsOperation).toHaveBeenCalledWith({ operationId: 'op-1' });
    expect(actions.loadPerpsFundingRequirements).not.toHaveBeenCalled();
  });

  it('keeps the Back button of the wallet list away from the form that moved to another wallet', () => {
    setSwitchTrade({ accountId: OTHER_ACCOUNT_ID });

    expect(getHandler('setPerpsTradeStep')(currentGlobal, buildActions(), { step: 'form' })).toBeUndefined();
  });
});

describe('startPerpsTrade', () => {
  it('opens an editable short with exact collateral and leverage only for the bound account', async () => {
    setTrade({}, Date.now());
    currentGlobal = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } };
    const actions = { ...buildActions(), switchToFutures: jest.fn(), loadPerpsDepositAssets: jest.fn() };
    const prefill = { accountId: ACCOUNT_ID, collateralUsdc: '42.75', leverage: 3 };
    const payload = { kind: 'open', assetId: 'hyperliquid:hl:BTC', side: 'short', prefill };
    const open = getHandler('startPerpsTrade');
    await open(currentGlobal, actions, { ...payload, prefill: { ...prefill, accountId: 'another-account' } });
    expect(currentGlobal.perps.trade).toBeUndefined();
    await open(currentGlobal, actions, payload);
    expect(currentGlobal.perps.trade).toMatchObject({
      accountId: ACCOUNT_ID, assetId: payload.assetId, step: 'form', side: 'short', amount: '42.75', leverage: 3,
    });
    expect(actions.preparePerpsTrade).not.toHaveBeenCalled();

    // A cold chat can change wallets while the SDK is loading the original wallet's snapshot.
    const snapshot = currentGlobal.byAccountId[ACCOUNT_ID].perps!.snapshot!;
    const otherId = '1-mainnet';
    const accounts = currentGlobal.accounts!;
    currentGlobal = {
      ...currentGlobal,
      accounts: { ...accounts, byId: { ...accounts.byId, [otherId]: accounts.byId[ACCOUNT_ID] } },
      byAccountId: { [otherId]: currentGlobal.byAccountId[ACCOUNT_ID] },
      perps: { ...currentGlobal.perps, trade: undefined },
    };
    const loading = new Deferred<typeof snapshot>();
    (callApi as jest.Mock).mockReturnValueOnce(loading.promise);
    (getPromiseActions as jest.Mock).mockReturnValueOnce({
      loadPerpsSnapshot: () => getHandler('loadPerpsSnapshot')(currentGlobal, actions),
    });
    const pending = open(currentGlobal, actions, payload);
    currentGlobal = { ...currentGlobal, currentAccountId: otherId };
    loading.resolve(snapshot);
    await pending;
    expect(currentGlobal.perps.trade).toBeUndefined();
  });

  it('declines a prepared ticket when refreshing stale positions finds the market already open', async () => {
    setTrade({});
    const assetId = 'hyperliquid:hl:BTC';
    const snapshot = currentGlobal.byAccountId[ACCOUNT_ID].perps!.snapshot!;
    currentGlobal = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } };
    const actions = { ...buildActions(), switchToFutures: jest.fn(), loadPerpsDepositAssets: jest.fn() };
    (callApi as jest.Mock).mockResolvedValueOnce({ ...snapshot, timestamp: Date.now(), positions: [{ assetId }] });
    (getPromiseActions as jest.Mock).mockReturnValueOnce({
      loadPerpsSnapshot: () => getHandler('loadPerpsSnapshot')(currentGlobal, actions),
    });
    await getHandler('startPerpsTrade')(currentGlobal, actions, {
      kind: 'open', side: 'short', assetId, prefill: { accountId: ACCOUNT_ID },
    });
    expect(currentGlobal.perps.trade).toBeUndefined();
    expect(actions.showError).toHaveBeenCalledWith({
      error: 'You already have a position in this market. Edit that position instead.',
    });
  });

  it('opens a cold ticket after a concurrent refresh publishes the newer snapshot', async () => {
    setTrade({}, Date.now());
    const snapshot = currentGlobal.byAccountId[ACCOUNT_ID].perps!.snapshot!;
    currentGlobal = { ...currentGlobal, byAccountId: {}, perps: { ...currentGlobal.perps, trade: undefined } };
    const actions = { ...buildActions(), switchToFutures: jest.fn(), loadPerpsDepositAssets: jest.fn() };
    const load = () => getHandler('loadPerpsSnapshot')(currentGlobal, actions);
    (getPromiseActions as jest.Mock).mockReturnValueOnce({ loadPerpsSnapshot: load });
    const first = new Deferred<typeof snapshot>();
    const second = new Deferred<typeof snapshot>();
    (callApi as jest.Mock).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const opening = getHandler('startPerpsTrade')(currentGlobal, actions, {
      kind: 'open', side: 'long', assetId: 'hyperliquid:hl:BTC', prefill: { accountId: ACCOUNT_ID },
    });
    const refresh = load();
    first.resolve(snapshot);
    await new Promise((resolve) => setTimeout(resolve, 0));
    second.resolve(snapshot);
    await Promise.all([opening, refresh]);
    expect(actions.showError).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toMatchObject({ step: 'form', side: 'long', accountId: ACCOUNT_ID });
  });

  it.each([['close', 'review'], ['edit', 'form']] as const)(
    'opens %s only when a fresh wallet snapshot still contains the position',
    async (kind, step) => {
      setTrade({}, Date.now());
      const position: ApiPerpsAccountPosition = {
        id: `${ACCOUNT_ID}/${BTC_ASSET_ID}`,
        assetId: BTC_ASSET_ID,
        dex: '',
        side: 'short',
        size: '0.001',
        collateral: '10',
        equity: '10',
        raw: {
          coin: 'BTC',
          entryPx: '30000',
          leverage: { type: 'isolated', value: 3 },
          liquidationPx: '40000',
          marginUsed: '10',
          maxTradeSzs: ['1', '1'],
          positionValue: '30',
          returnOnEquity: '0',
          szi: '-0.001',
          unrealizedPnl: '0',
        },
      };
      const snapshot = {
        ...buildPerpsMarketFixture(), ...currentGlobal.byAccountId[ACCOUNT_ID].perps!.snapshot!,
      };
      currentGlobal = updatePerpsSnapshot(
        { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } },
        ACCOUNT_ID, { ...snapshot, positions: [position] },
      );

      const actions = { ...buildActions(), switchToFutures: jest.fn(), loadPerpsDepositAssets: jest.fn() };
      const reload = { loadPerpsSnapshot: () => getHandler('loadPerpsSnapshot')(currentGlobal, actions) };
      (getPromiseActions as jest.Mock).mockReturnValueOnce(reload).mockReturnValueOnce(reload);
      (callApi as jest.Mock)
        .mockResolvedValueOnce({ ...snapshot, positions: [] })
        .mockResolvedValueOnce({ ...snapshot, positions: [position] });
      const startTrade = getHandler('startPerpsTrade');
      const payload = { kind, assetId: BTC_ASSET_ID, positionLink: { accountId: ACCOUNT_ID, side: 'short' } };

      await startTrade(currentGlobal, actions, payload);
      expect(currentGlobal.perps.trade).toBeUndefined();
      expect(actions.showError).toHaveBeenCalledTimes(1);
      expect(actions.switchToFutures).not.toHaveBeenCalled();

      await startTrade(currentGlobal, actions, payload);
      expect(currentGlobal.perps.trade).toMatchObject({
        accountId: ACCOUNT_ID, kind, step, assetId: BTC_ASSET_ID, side: 'short',
      });
      expect(actions.switchToFutures).toHaveBeenCalledTimes(1);
      expect(actions.preparePerpsTrade).toHaveBeenCalledTimes(kind === 'close' ? 1 : 0);
    },
  );

  it('closes a position while a filled close of another market waits for its withdrawal', () => {
    setTrade({});
    const position = {
      id: `${ACCOUNT_ID}/hyperliquid:hl:BTC`,
      assetId: 'hyperliquid:hl:BTC',
      side: 'long',
      collateral: '10',
      raw: { leverage: { value: 3 } },
    } as unknown as ApiPerpsAccountPosition;
    const withoutTrade = { ...currentGlobal, perps: { ...currentGlobal.perps, trade: undefined } };
    currentGlobal = updatePerpsSnapshot(withoutTrade, ACCOUNT_ID, {
      ...currentGlobal.byAccountId[ACCOUNT_ID].perps!.snapshot!,
      ...buildPerpsMarketFixture(),
      positions: [position],
    });
    setOperations(ACCOUNT_ID, [buildOperation({
      kind: 'close', assetId: 'hyperliquid:hl:ETH', state: 'partial', orderStatus: 'filled', orderId: 1,
    })]);
    const actions = buildActions();

    getHandler('startPerpsTrade')(currentGlobal, actions, { assetId: 'hyperliquid:hl:BTC', kind: 'close' });

    expect(actions.openPerpsOperation).not.toHaveBeenCalled();
    expect(currentGlobal.perps.trade).toMatchObject({ kind: 'close', step: 'review' });
    expect(actions.preparePerpsTrade).toHaveBeenCalled();
  });
});

describe('loadPerpsHistory', () => {
  it.each([
    ['remembers that the account has never traded', undefined, false, false],
    ['remembers that the account has traded', undefined, true, true],
    ['keeps past trades after a page without them', true, false, true],
  ])('%s', async (_, hasActivityHistory, hasActivity, expected) => {
    setTrade({});
    currentGlobal = updateAccountPerps(currentGlobal, ACCOUNT_ID, { hasActivityHistory });
    (callApi as jest.Mock).mockResolvedValue({ fills: [], hasActivity });

    await getHandler('loadPerpsHistory')(currentGlobal, buildActions());

    expect(currentGlobal.byAccountId[ACCOUNT_ID].perps?.hasActivityHistory).toBe(expected);
  });

  it('keeps the next page that arrives during a refresh', async () => {
    setTrade({});
    const newer = { activityId: 'newer', time: 2, coin: 'BTC', feeToken: 'USDC' } as ApiPerpsFill;
    const older = { activityId: 'older', time: 1, coin: 'BTC', feeToken: 'USDC' } as ApiPerpsFill;
    currentGlobal = updateAccountPerps(currentGlobal, ACCOUNT_ID, {
      history: { fills: [newer], nextCursor: 'cursor-1', fetchedAt: 1 },
    });
    const nextPage = new Deferred<unknown>();
    const refresh = new Deferred<unknown>();
    (callApi as jest.Mock).mockImplementation((_, __, options?: { cursor: string }) => (
      options ? nextPage.promise : refresh.promise
    ));

    const loadingNextPage = getHandler('loadPerpsHistory')(currentGlobal, buildActions(), { isNextPage: true });
    const refreshing = getHandler('loadPerpsHistory')(currentGlobal, buildActions());
    nextPage.resolve({ fills: [older], nextCursor: 'cursor-2' });
    refresh.resolve({ fills: [newer], nextCursor: 'cursor-1' });
    await Promise.all([loadingNextPage, refreshing]);

    expect(currentGlobal.byAccountId[ACCOUNT_ID].perps?.history).toMatchObject({
      fills: [newer, older], nextCursor: 'cursor-2',
    });
  });

  it('ends the loading of the previous account after a switch', async () => {
    setTrade({});
    const otherAccountId = '1-mainnet';
    currentGlobal = {
      ...updateAccountPerps(currentGlobal, ACCOUNT_ID, { history: { fills: [], fetchedAt: 1 } }),
      accounts: {
        ...currentGlobal.accounts!,
        byId: {
          ...currentGlobal.accounts!.byId,
          [otherAccountId]: { type: 'mnemonic', byChain: { arbitrum: { address: '0x2' } } },
        },
      },
    };
    const reply = new Deferred<unknown>();
    (callApi as jest.Mock).mockReturnValueOnce(reply.promise).mockResolvedValueOnce({ fills: [] });

    const loadingPrevious = getHandler('loadPerpsHistory')(currentGlobal, buildActions());
    currentGlobal = { ...currentGlobal, currentAccountId: otherAccountId };
    await getHandler('loadPerpsHistory')(currentGlobal, buildActions());
    reply.resolve({ fills: [] });
    await loadingPrevious;

    expect(currentGlobal.byAccountId[ACCOUNT_ID].perps?.history?.isLoading).toBeUndefined();
  });
});

describe('loadPerpsMarketDetail', () => {
  const BTC_ID = 'hyperliquid:hl:BTC';

  function buildDetail(markPx: string) {
    return { asset: { id: BTC_ID, context: { markPx } }, history: { fills: [] } };
  }

  it('puts the market of the first detail into the catalogue, and a refresh leaves the catalogue alone', async () => {
    setTrade({});
    (callApi as jest.Mock).mockResolvedValueOnce(buildDetail('101')).mockResolvedValueOnce(buildDetail('102'));

    await getHandler('loadPerpsMarketDetail')(currentGlobal, buildActions(), { assetId: BTC_ID });
    const { market } = currentGlobal.perps;
    await getHandler('loadPerpsMarketDetail')(currentGlobal, buildActions(), { assetId: BTC_ID });

    expect(market?.assets[0]).toMatchObject({ context: { markPx: '101' } });
    expect(currentGlobal.perps.market).toBe(market);
    expect(currentGlobal.byAccountId[ACCOUNT_ID].perps?.marketDetailById?.[BTC_ID]?.asset)
      .toMatchObject({ context: { markPx: '102' } });
  });

  it('asks for the description in the interface language, and reads again once the language changed', async () => {
    setTrade({});
    currentGlobal = { ...currentGlobal, settings: { ...currentGlobal.settings, langCode: 'ru' } };
    const reply = new Deferred<unknown>();
    (callApi as jest.Mock).mockReturnValueOnce(reply.promise).mockResolvedValueOnce(buildDetail('102'));
    const actions = buildActions();

    const loading = getHandler('loadPerpsMarketDetail')(currentGlobal, actions, { assetId: BTC_ID });
    currentGlobal = { ...currentGlobal, settings: { ...currentGlobal.settings, langCode: 'de' } };
    reply.resolve(buildDetail('101'));
    await loading;

    expect(callApi).toHaveBeenLastCalledWith('perpsGetAssetDetail', ACCOUNT_ID, BTC_ID, undefined, 'ru');
    expect(actions.loadPerpsMarketDetail).toHaveBeenCalledWith({ assetId: BTC_ID });

    await getHandler('loadPerpsMarketDetail')(currentGlobal, actions, { assetId: BTC_ID });

    expect(callApi).toHaveBeenLastCalledWith('perpsGetAssetDetail', ACCOUNT_ID, BTC_ID, undefined, 'de');
    expect(actions.loadPerpsMarketDetail).toHaveBeenCalledTimes(1);
  });
});

describe('updatePerpsAssets', () => {
  it.each([
    ['rebuilds the market from a newer catalogue', 'en', 2, true],
    ['skips the catalogue the market is built from', 'en', 1, false],
    ['skips a catalogue of another language', 'ru', 2, false],
  ])('%s', (_, langCode, fetchedAt, shouldLoad) => {
    setTrade({});
    currentGlobal = updatePerpsMarket(currentGlobal, buildPerpsMarketFixture(), 'en');
    const actions = buildActions();

    getHandler('apiUpdate')(currentGlobal, actions, {
      type: 'updatePerpsAssets', assets: { assetsByChain: {}, sections: [] }, langCode, fetchedAt,
    });

    expect(actions.loadPerpsMarket).toHaveBeenCalledTimes(shouldLoad ? 1 : 0);
  });
});
