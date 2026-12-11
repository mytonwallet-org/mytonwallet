import type { ApiAccountWithChain } from '../../types';

import { fetchStoredWallet } from '../../common/accounts';
import { swapReplaceActivities } from '../../common/swap';
import { BalanceStream } from '../../common/websocket/balanceStream';
import { MINUTE } from '../../constants';
import { getTokenActivitySlice } from './activities';
import { setupActivePolling } from './polling';
import { getHasTokenAccounts, getIsWalletActive } from './wallet';

jest.mock('../../common/accounts', () => ({
  fetchStoredWallet: jest.fn(),
}));

jest.mock('../../common/swap', () => ({
  swapReplaceActivities: jest.fn(),
}));

jest.mock('../../common/tokens', () => ({
  sendUpdateTokens: jest.fn(),
}));

jest.mock('../../common/txCallbacks', () => ({
  txCallbacks: { runCallbacks: jest.fn() },
}));

jest.mock('../../common/websocket/balanceStream', () => ({
  BalanceStream: jest.fn().mockImplementation(() => ({
    onUpdate: jest.fn(),
    onLoadingChange: jest.fn(),
    start: jest.fn(),
    destroy: jest.fn(),
    markWalletActiveAndForcePoll: jest.fn(),
  })),
}));

jest.mock('./activities', () => ({
  getTokenActivitySlice: jest.fn(),
}));

jest.mock('./util/nftStream', () => ({
  NftStream: jest.fn().mockImplementation(() => ({
    onUpdate: jest.fn(),
    destroy: jest.fn(),
  })),
}));

jest.mock('./util/socket', () => ({
  getHeliusSocket: jest.fn(),
}));

jest.mock('./wallet', () => ({
  fetchAccountAssets: jest.fn(),
  getHasTokenAccounts: jest.fn(),
  getIsWalletActive: jest.fn(),
}));

const WAIT_ATTEMPTS = 50;
const WAIT_STEP_MS = 10;
// The second activity load waits for the throttle's one-second pause
const BALANCE_WAIT_ATTEMPTS = 300;

describe('Solana polling', () => {
  it('forces active balance polling every 3 minutes in focus and 10 minutes in the background', () => {
    const account = {
      type: 'view',
      byChain: { solana: { address: 'solana-address', index: 0 } },
    } as ApiAccountWithChain<'solana'>;

    const stopPolling = setupActivePolling('0-mainnet', account, jest.fn(), jest.fn(), { 'solana-sol': 1 });

    expect(BalanceStream).toHaveBeenCalledWith(expect.objectContaining({
      fallbackPollingOptions: expect.objectContaining({
        forcedPollingPeriod: { focused: 3 * MINUTE, notFocused: 10 * MINUTE },
      }),
    }));

    stopPolling();
  });

  describe('initial activities', () => {
    const account = {
      type: 'view',
      byChain: { solana: { address: 'solana-address', index: 0 } },
    } as ApiAccountWithChain<'solana'>;

    beforeEach(() => {
      jest.mocked(fetchStoredWallet).mockResolvedValue({ address: 'solana-address' } as never);
      jest.mocked(swapReplaceActivities).mockImplementation((_, activities) => Promise.resolve(activities));
      jest.mocked(getTokenActivitySlice).mockResolvedValue({ activities: [], hasMore: false });
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    async function loadInitialActivities(accountId: string) {
      const onUpdate = jest.fn();
      const stopPolling = setupActivePolling(accountId, account, onUpdate, jest.fn(), {});
      for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt++) {
        if (onUpdate.mock.calls.some(([update]) => update.type === 'initialActivities')) break;
        await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
      }
      stopPolling();

      return onUpdate;
    }

    it('skips the history call for a mainnet address that never signed and owns no token account', async () => {
      jest.mocked(getIsWalletActive).mockResolvedValue(false);
      jest.mocked(getHasTokenAccounts).mockResolvedValue(false);

      const onUpdate = await loadInitialActivities('0-mainnet');

      expect(getTokenActivitySlice).not.toHaveBeenCalled();
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
        type: 'initialActivities', mainActivities: [], mainHistoryHasMore: false,
      }));
    });

    it('loads history when an address that never signed owns a token account', async () => {
      jest.mocked(getIsWalletActive).mockResolvedValue(false);
      jest.mocked(getHasTokenAccounts).mockResolvedValue(true);

      await loadInitialActivities('0-mainnet');

      expect(getTokenActivitySlice).toHaveBeenCalled();
    });

    it('loads history when the token account probe fails', async () => {
      jest.mocked(getIsWalletActive).mockResolvedValue(false);
      jest.mocked(getHasTokenAccounts).mockRejectedValue(new Error('rpc down'));

      await loadInitialActivities('0-mainnet');

      expect(getTokenActivitySlice).toHaveBeenCalled();
    });

    it('loads history when the signature probe fails', async () => {
      jest.mocked(getIsWalletActive).mockRejectedValue(new Error('backend down'));
      jest.mocked(getHasTokenAccounts).mockResolvedValue(false);

      await loadInitialActivities('0-mainnet');

      expect(getTokenActivitySlice).toHaveBeenCalled();
    });

    it('loads history without probing once the balance of a skipped address changes', async () => {
      jest.mocked(getIsWalletActive).mockResolvedValue(false);
      jest.mocked(getHasTokenAccounts).mockResolvedValue(false);
      const stopPolling = setupActivePolling('0-mainnet', account, jest.fn(), jest.fn(), {});
      const balanceStream = jest.mocked(BalanceStream).mock.results.at(-1)!.value;
      await waitFor(() => jest.mocked(getHasTokenAccounts).mock.calls.length > 0);

      balanceStream.onUpdate.mock.calls[0][0]({ 'solana-sol': 1n });
      await waitFor(() => jest.mocked(getTokenActivitySlice).mock.calls.length > 0, BALANCE_WAIT_ATTEMPTS);
      stopPolling();

      expect(getTokenActivitySlice).toHaveBeenCalled();
      expect(getIsWalletActive).toHaveBeenCalledTimes(1);
    });
  });
});

async function waitFor(isDone: () => boolean, attempts = WAIT_ATTEMPTS) {
  for (let attempt = 0; attempt < attempts && !isDone(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
}
