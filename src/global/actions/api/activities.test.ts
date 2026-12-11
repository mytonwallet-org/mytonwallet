import './activities';

import type { ApiSwapActivity, ApiTransactionActivity } from '../../../api/types';
import type { GlobalState } from '../../types';

import { callApi } from '../../../api';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { addInitialAccountActivities } from '../../reducers';

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getActions: jest.fn(() => ({})),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
}));

type ActionHandler = (global: GlobalState, actions: AnyLiteral, payload?: AnyLiteral) => Promise<void>;

const ID = 'swap-1';
const RETRY_DELAY = 5000;

const handler = (addActionHandler as jest.Mock).mock.calls
  .find(([name]) => name === 'fetchActivityDetails')![1] as ActionHandler;

const WAITING = {
  id: ID,
  kind: 'swap',
  from: 'solana:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  to: 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
  cex: { payinAddress: 'payin' },
  hashes: ['signature'],
  transactionIds: {},
  networkFee: '0.005',
  shouldLoadDetails: true,
} as unknown as ApiSwapActivity;

const READ = {
  ...WAITING,
  networkFee: '0.503762',
  extra: { isGasless: true },
  shouldLoadDetails: undefined,
} as ApiSwapActivity;

let global: GlobalState;

function makeGlobal(currentActivityId?: string) {
  return {
    currentAccountId: 'acc',
    auth: {},
    accounts: { byId: { acc: { title: 'Test', type: 'mnemonic', byChain: {} } } },
    byAccountId: { acc: { currentActivityId, activities: { byId: { [ID]: WAITING } } } },
  } as unknown as GlobalState;
}

function getStoredActivity() {
  return global.byAccountId.acc.activities!.byId[ID] as ApiSwapActivity;
}

describe('fetchActivityDetails', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (callApi as jest.Mock).mockReset();
    (getGlobal as jest.Mock).mockImplementation(() => global);
    (setGlobal as jest.Mock).mockImplementation((newGlobal: GlobalState) => {
      global = newGlobal;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks again while the open activity still waits for its details', async () => {
    global = makeGlobal(ID);
    (callApi as jest.Mock).mockResolvedValueOnce(WAITING).mockResolvedValueOnce(READ);

    const loading = handler(global, {}, { id: ID });
    await jest.advanceTimersByTimeAsync(RETRY_DELAY);
    await loading;

    expect(callApi).toHaveBeenCalledTimes(2);
    expect(getStoredActivity()).toMatchObject({ networkFee: '0.503762', extra: { isGasless: true } });
    expect(getStoredActivity().shouldLoadDetails).toBeUndefined();
  });

  it('stops asking once the activity is closed', async () => {
    global = makeGlobal(ID);
    (callApi as jest.Mock).mockResolvedValue(WAITING);

    const loading = handler(global, {}, { id: ID });
    await jest.advanceTimersByTimeAsync(0);
    global = makeGlobal();
    await jest.advanceTimersByTimeAsync(RETRY_DELAY);
    await loading;

    expect(callApi).toHaveBeenCalledTimes(1);
  });

  it('gives up after a bounded number of attempts', async () => {
    global = makeGlobal(ID);
    (callApi as jest.Mock).mockResolvedValue(WAITING);

    const loading = handler(global, {}, { id: ID });
    await jest.advanceTimersByTimeAsync(RETRY_DELAY * 20);
    await loading;

    expect(callApi).toHaveBeenCalledTimes(6);
    expect(getStoredActivity().shouldLoadDetails).toBe(true);
  });

  it('does not start a second loading of the same activity', async () => {
    global = makeGlobal(ID);
    (callApi as jest.Mock).mockResolvedValue(WAITING);

    const first = handler(global, {}, { id: ID });
    const second = handler(global, {}, { id: ID });
    await jest.advanceTimersByTimeAsync(0);
    global = makeGlobal();
    await jest.advanceTimersByTimeAsync(RETRY_DELAY);
    await Promise.all([first, second]);

    expect(callApi).toHaveBeenCalledTimes(1);
  });
});

describe('fetchPastActivities', () => {
  const PAGE_SIZE = 50;

  const fetchPastActivities = (addActionHandler as jest.Mock).mock.calls
    .find(([name]) => name === 'fetchPastActivities')![1] as ActionHandler;

  function makeTransfer(id: string, timestamp: number): ApiTransactionActivity {
    return {
      kind: 'transaction', id, timestamp, amount: 1n, fee: 0n, fromAddress: 'sender', toAddress: 'wallet',
      normalizedAddress: 'sender', tokenId: 'ton:native', isIncoming: true, status: 'completed',
    };
  }

  function makeGlobalWithHistory(activities: ApiTransactionActivity[]) {
    return {
      ...INITIAL_STATE,
      currentAccountId: 'acc',
      accounts: { byId: { acc: { title: 'Test', type: 'mnemonic', byChain: { ton: { address: 'EQ-wallet' } } } } },
      byAccountId: {
        acc: {
          activities: {
            byId: Object.fromEntries(activities.map((activity) => [activity.id, activity])),
            idsMain: activities.map(({ id }) => id),
          },
        },
      },
    } as unknown as GlobalState;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    (callApi as jest.Mock).mockReset();
    (getGlobal as jest.Mock).mockImplementation(() => global);
    (setGlobal as jest.Mock).mockImplementation((newGlobal: GlobalState) => {
      global = newGlobal;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads on from the history a snapshot left, when it dropped the history the page was asked below', async () => {
    global = makeGlobalWithHistory([makeTransfer('old-500', 500), makeTransfer('old-480', 480)]);
    let resolvePage!: (page: { activities: ApiTransactionActivity[]; hasMore: boolean }) => void;
    (callApi as jest.Mock)
      .mockReturnValueOnce(new Promise((resolve) => {
        resolvePage = resolve;
      }))
      .mockResolvedValueOnce({ activities: [makeTransfer('new-970', 970)], hasMore: false });

    void fetchPastActivities(global, {}, { accountId: 'acc' });
    await jest.advanceTimersByTimeAsync(0);
    // More came while the app was away than the snapshot holds, so it shares nothing with the held history
    global = addInitialAccountActivities(
      global,
      'acc',
      [makeTransfer('new-1000', 1000), makeTransfer('new-980', 980)],
      true,
    );
    resolvePage({ activities: [makeTransfer('old-470', 470)], hasMore: false });
    await jest.advanceTimersByTimeAsync(0);

    expect(callApi).toHaveBeenNthCalledWith(1, 'fetchPastActivities', 'acc', PAGE_SIZE, undefined, 480);
    expect(callApi).toHaveBeenNthCalledWith(2, 'fetchPastActivities', 'acc', PAGE_SIZE, undefined, 980);
    expect(global.byAccountId.acc.activities!.idsMain).toEqual(['new-1000', 'new-980', 'new-970']);
  });
});
