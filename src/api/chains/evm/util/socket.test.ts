import type {
  AbstractWebsocketClient, InMessageCallback, WalletWatcher, WalletWatcherInternal,
} from '../../../common/websocket/abstractWsClient';
import type { ApiBalanceByTokenId } from '../../../types';
import type { AlchemySocketClientMessage, AlchemySocketServerMessage } from '../types';

import { ETH } from '../../../../config';
import Deferred from '../../../../util/Deferred';
import {
  applyPendingBalances, capturePendingTransferBalances, clearPendingBalances, registerPendingTransfer,
} from '../../../common/pendingBalances';
import { tokensPreload } from '../../../common/tokens';
import { BalanceStream } from '../../../common/websocket/balanceStream';
import { getErc20Balance, getWalletBalance } from '../wallet';
import { getEvmProvider } from './client';
import { getAlchemySocket } from './socket';

const mockSocket = {
  isConnected: true,
  send: jest.fn<void, [AlchemySocketClientMessage]>(),
  close: jest.fn(),
  onMessage: jest.fn<void, [InMessageCallback<AlchemySocketServerMessage>]>(),
  onConnect: jest.fn(),
  onDisconnect: jest.fn(),
};

jest.mock('../../../../util/reconnectingWebsocket', () => ({
  __esModule: true,
  default: jest.fn(() => mockSocket),
}));

jest.mock('../wallet', () => ({
  getErc20Balance: jest.fn(),
  getWalletBalance: jest.fn(),
}));

jest.mock('./client', () => ({ getEvmProvider: jest.fn() }));

const mockSend = jest.fn();

const ADDRESS = '0x5819e5Ff34198F315322e1863Be6C3dC927cC5C3';
const TOKEN_ADDRESS = '0xabC0000000000000000000000000000000000aBC';
const ACCOUNT_ID = 'socket-send-mainnet';
const TOKEN_ID = `ethereum:${TOKEN_ADDRESS}`;
const POLLING_OPTIONS = {
  pollOnStart: true, minPollDelay: 1, pollingPeriod: 60_000, forcedPollingPeriod: 60_000,
};
const BALANCE = 2000000000000000n;

async function connectWatcher() {
  const onBalanceUpdate = jest.fn();
  const watcher = getAlchemySocket('mainnet', 'ethereum').watchWallets(
    [{ address: ADDRESS, chain: 'ethereum' }],
    { onBalanceUpdate },
  );
  await jest.advanceTimersByTimeAsync(1000);

  const receive = mockSocket.onMessage.mock.calls[0][0];
  const subscriptions = mockSocket.send.mock.calls.map(([message]) => message);
  subscriptions.forEach((message) => receive({ jsonrpc: '2.0', id: message.id, result: message.id }));

  async function receiveBalanceNotification(type: 'native' | 'erc20', blockNumber?: string) {
    const subscription = subscriptions.find((message) => message.method === 'eth_subscribe'
      && message.params[0] === (type === 'native' ? 'alchemy_minedTransactions' : 'logs'))!;

    await receive({
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: {
        subscription: subscription.id,
        result: type === 'native' ? {
          transaction: {
            accessList: [],
            blockHash: '0xblock',
            blockNumber: blockNumber ?? '',
            chainId: '0x1',
            from: ADDRESS,
            gas: '0x1',
            gasPrice: '0x1',
            hash: '0xtransaction',
            input: '0x',
            maxFeePerGas: '0x1',
            maxPriorityFeePerGas: '0x1',
            nonce: '0x1',
            r: '0x1',
          },
        } : { address: TOKEN_ADDRESS, topics: ['transfer', 'from', 'to'], blockNumber },
      },
    });
    await jest.advanceTimersByTimeAsync(0);
  }

  return { watcher, onBalanceUpdate, receiveBalanceNotification };
}

describe('AlchemySocket balance updates', () => {
  let watcher: WalletWatcher;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockSend.mockReset().mockResolvedValue('0x6b');
    jest.mocked(getEvmProvider).mockReturnValue({ send: mockSend } as unknown as ReturnType<typeof getEvmProvider>);
    jest.mocked(getWalletBalance).mockResolvedValue(BALANCE);
    jest.mocked(getErc20Balance).mockResolvedValue(BALANCE);
  });

  afterEach(async () => {
    watcher?.destroy();
    clearPendingBalances(ACCOUNT_ID);
    await jest.runAllTimersAsync();
    jest.useRealTimers();
  });

  it.each([
    ['native', '0x69', 105],
    ['erc20', '0x6a', 106],
    ['erc20', undefined, 107],
    ['native', '0x69invalid', 107],
  ] as const)('passes the block for %s notification %s', async (type, blockNumber, expectedBlock) => {
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const { onBalanceUpdate, receiveBalanceNotification } = connection;

    await receiveBalanceNotification(type, blockNumber);

    expect(onBalanceUpdate).toHaveBeenCalledWith({
      address: ADDRESS,
      tokenAddress: type === 'native' ? undefined : TOKEN_ADDRESS.toLowerCase(),
      balance: BALANCE,
      blockNumber: expectedBlock,
      finality: 'confirmed',
    });
    if (type === 'native') {
      expect(getWalletBalance).toHaveBeenCalledWith('ethereum', 'mainnet', ADDRESS.toLowerCase(), expectedBlock);
    } else {
      expect(getErc20Balance).toHaveBeenCalledWith(
        'mainnet', 'ethereum', ADDRESS.toLowerCase(), TOKEN_ADDRESS.toLowerCase(), expectedBlock,
      );
    }
  });

  it.each([
    ['native', 'UNKNOWN_ERROR'],
    ['erc20', 'CALL_EXCEPTION'],
  ] as const)('pins a failed %s balance retry to the RPC block', async (type, code) => {
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const { onBalanceUpdate, receiveBalanceNotification } = connection;
    const getBalance = jest.mocked(type === 'native' ? getWalletBalance : getErc20Balance);
    const latestBalance = BALANCE + 1n;
    getBalance.mockRejectedValueOnce(Object.assign(new Error('Pinned balance unavailable'), { code }))
      .mockResolvedValue(latestBalance);

    await receiveBalanceNotification(type, '0x69');

    expect(getBalance).toHaveBeenCalledTimes(2);
    const expectedArgs = type === 'native'
      ? ['ethereum', 'mainnet', ADDRESS.toLowerCase()]
      : ['mainnet', 'ethereum', ADDRESS.toLowerCase(), TOKEN_ADDRESS.toLowerCase()];
    expect(getBalance).toHaveBeenNthCalledWith(1, ...expectedArgs, 105);
    expect(getBalance).toHaveBeenNthCalledWith(2, ...expectedArgs, 107);
    expect(onBalanceUpdate).toHaveBeenCalledTimes(1);
    expect(onBalanceUpdate).toHaveBeenLastCalledWith({
      address: ADDRESS,
      tokenAddress: type === 'native' ? undefined : TOKEN_ADDRESS.toLowerCase(),
      balance: latestBalance,
      blockNumber: 107,
      finality: 'confirmed',
    });

    await receiveBalanceNotification(type);

    expect(getBalance).toHaveBeenCalledTimes(3);
    expect(getBalance).toHaveBeenLastCalledWith(...expectedArgs, 107);
    expect(onBalanceUpdate).toHaveBeenCalledTimes(2);
    expect(onBalanceUpdate).toHaveBeenLastCalledWith({
      address: ADDRESS,
      tokenAddress: type === 'native' ? undefined : TOKEN_ADDRESS.toLowerCase(),
      balance: latestBalance,
      blockNumber: 107,
      finality: 'confirmed',
    });
  });

  it.each(['native', 'erc20'] as const)('keeps a confirmed %s debit through a lagging socket retry', async (type) => {
    tokensPreload.resolve();
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const { onBalanceUpdate, receiveBalanceNotification } = connection;
    const displayed: ApiBalanceByTokenId[] = [];
    const baseline = { [ETH.tokenId]: 1000n, [TOKEN_ID]: 500n };
    const stream = new BalanceStream({
      chain: 'ethereum', network: 'mainnet', address: ADDRESS, sendUpdateTokens: jest.fn(),
      fallbackPollingOptions: POLLING_OPTIONS,
      fetchBalancesCb: jest.fn().mockResolvedValue({
        balances: baseline, blockByTokenId: { [ETH.tokenId]: 100, [TOKEN_ID]: 100 },
      }),
      wsClient: {
        watchWallets: (_wallets: unknown, callbacks: Partial<WalletWatcherInternal>) => {
          onBalanceUpdate.mockImplementation(callbacks.onBalanceUpdate);
          return { isConnected: true, destroy: jest.fn() };
        },
      } as unknown as AbstractWebsocketClient<any, any, any, any, any>,
    });
    stream.onUpdate((balances) => displayed.push(applyPendingBalances({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum', balances,
    }).balances));
    stream.start();
    await jest.advanceTimersByTimeAsync(0);

    try {
      const tokenId = type === 'native' ? ETH.tokenId : TOKEN_ID;
      registerPendingTransfer(
        ACCOUNT_ID, 'ethereum', { tokenId, amount: 100n, fee: 10n },
        capturePendingTransferBalances(ACCOUNT_ID, 'ethereum', tokenId),
        (update) => { if (update.type === 'updateBalances') displayed.push(update.balances); },
      );
      const confirmedBalance = type === 'native' ? 890n : 400n;
      expect(displayed.at(-1)?.[tokenId]).toBe(confirmedBalance);

      const getBalance = jest.mocked(type === 'native' ? getWalletBalance : getErc20Balance);
      getBalance.mockResolvedValueOnce(confirmedBalance);
      await receiveBalanceNotification(type, '0x69');
      await jest.advanceTimersByTimeAsync(100);
      expect(displayed.at(-1)?.[tokenId]).toBe(confirmedBalance);

      getBalance.mockRejectedValueOnce(new Error('Node has not reached the notification block'))
        .mockResolvedValueOnce(baseline[tokenId]);
      mockSend.mockResolvedValueOnce('0x68');
      await receiveBalanceNotification(type, '0x69');
      await jest.advanceTimersByTimeAsync(100);
      expect(displayed.at(-1)?.[tokenId]).toBe(confirmedBalance);
      expect(displayed.slice(1).every((balances) => balances[tokenId] === confirmedBalance)).toBe(true);

      // A newer canonical balance can restore the amount, including after a reverted send
      const restoredBalance = type === 'native' ? 990n : 500n;
      getBalance.mockResolvedValueOnce(restoredBalance);
      await receiveBalanceNotification(type, '0x6a');
      await jest.advanceTimersByTimeAsync(100);
      expect(displayed.at(-1)?.[tokenId]).toBe(restoredBalance);
    } finally {
      stream.destroy();
    }
  });

  it.each(['native', 'erc20'] as const)('drops an in-flight %s read after watcher replacement', async (type) => {
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const balance = new Deferred<bigint>();
    const getBalance = jest.mocked(type === 'native' ? getWalletBalance : getErc20Balance);
    getBalance.mockReturnValueOnce(balance.promise);
    const notification = connection.receiveBalanceNotification(type, '0x69');
    watcher.destroy();
    const replacement = await connectWatcher();
    watcher = replacement.watcher;
    balance.resolve(BALANCE);
    await notification;
    await jest.advanceTimersByTimeAsync(100);
    expect(connection.onBalanceUpdate).not.toHaveBeenCalled();
    expect(replacement.onBalanceUpdate).not.toHaveBeenCalled();
  });

  it.each(['native', 'erc20'] as const)('discards an invalid %s fallback block', async (type) => {
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const getBalance = jest.mocked(type === 'native' ? getWalletBalance : getErc20Balance);
    getBalance.mockRejectedValueOnce(new Error('Pinned balance unavailable'));
    mockSend.mockResolvedValueOnce('0xinvalid');
    await connection.receiveBalanceNotification(type, '0x69');
    await jest.advanceTimersByTimeAsync(100);
    expect(connection.onBalanceUpdate).not.toHaveBeenCalled();
    expect(getBalance).toHaveBeenCalledTimes(1);
  });

  it.each(['native', 'erc20'] as const)('does not replace a failed %s fallback read with zero', async (type) => {
    const connection = await connectWatcher();
    watcher = connection.watcher;
    const getBalance = jest.mocked(type === 'native' ? getWalletBalance : getErc20Balance);
    getBalance.mockRejectedValueOnce(new Error('Notification block unavailable'))
      .mockRejectedValueOnce(new Error('RPC block unavailable'));
    await connection.receiveBalanceNotification(type, '0x69');
    await jest.advanceTimersByTimeAsync(100);
    expect(getBalance).toHaveBeenCalledTimes(2);
    expect(getBalance.mock.calls[1].at(-1)).toBe(107);
    expect(connection.onBalanceUpdate).not.toHaveBeenCalled();
  });
});
