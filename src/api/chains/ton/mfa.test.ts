import { Address, beginCell } from '@ton/core';

const mockWallet = { address: `0:${'1'.repeat(64)}`, mfaRecoveryStartedHereUntil: 1_800_000_000 };
const mockAccount = { type: 'ton', byChain: { ton: mockWallet } };
const mockResolveExtension = jest.fn();
const mockRecovery = jest.fn();
const mockSend = jest.fn();
const mockSign = jest.fn();
const mockWalletInfo = jest.fn();
const mockTrace = jest.fn();
const mockExtensionAddress = Address.parse(`0:${'2'.repeat(64)}`);

jest.mock('../../common/accounts', () => ({
  fetchStoredWallet: () => Promise.resolve(mockWallet),
  fetchStoredChainAccount: () => Promise.resolve(mockAccount),
}));
jest.mock('./contracts/util', () => ({ resolveMfaExtensionAddress: () => mockResolveExtension() }));
jest.mock('./util/tonCore', () => ({ getTonClient: () => ({
  open: () => ({
    address: mockExtensionAddress, getRecoveryState: mockRecovery,
    getSeqno: () => Promise.resolve(10), sendExternalMessage: mockSend,
  }),
  getAddressInfo: () => Promise.resolve({ balance: '100000000' }),
}) }));
jest.mock('./util/signer', () => ({ getSigner: () => ({ signMfaSeedAuthRequest: mockSign }) }));
jest.mock('./util/sendExternal', () => ({ getExternalMsgHashNormalized: () => 'request-hash' }));
jest.mock('./toncenter/traces', () => ({ fetchTrace: () => mockTrace() }));
jest.mock('./transfer', () => ({ resolveTransactionError: () => 'network error' }));
jest.mock('./wallet', () => ({ getWalletInfo: () => mockWalletInfo() }));
jest.mock('../../common/preventTransferConcurrency', () => ({
  withoutTransferConcurrency: (_network: string, _address: string, task: () => unknown) => task(),
}));
jest.mock('../../../util/schedulers', () => ({
  ...jest.requireActual('../../../util/schedulers'), pause: () => Promise.resolve(),
}));

import { cancelMfaRecovery, fetchMfaRecoveryState, startOrFinishMfaRecovery } from './mfa';

beforeEach(() => {
  jest.clearAllMocks();
  mockAccount.type = 'ton';
  mockResolveExtension.mockResolvedValue(`0:${'2'.repeat(64)}`);
  mockRecovery.mockResolvedValue({ isRecoveryStarted: true, blockedUntil: 1_800_000_000 });
  mockSign.mockResolvedValue(beginCell().endCell());
  mockSend.mockResolvedValue(undefined);
});

test('only the recovery started here gets the local warning', async () => {
  expect((await fetchMfaRecoveryState('0-mainnet')).isStartedHere).toBe(true);
  mockRecovery.mockResolvedValue({ isRecoveryStarted: true, blockedUntil: 1_800_000_001 });
  expect((await fetchMfaRecoveryState('0-mainnet')).isStartedHere).toBe(false);
});

test('a missing extension is not successful removal while W5 signature auth is disabled', async () => {
  mockResolveExtension.mockResolvedValue(undefined);
  mockWalletInfo.mockResolvedValue({ isSignatureAllowed: false });
  expect((await fetchMfaRecoveryState('0-mainnet')).phase).toBe('unknown');
  mockWalletInfo.mockResolvedValue({ isSignatureAllowed: true });
  expect((await fetchMfaRecoveryState('0-mainnet')).phase).toBe('removed');
});

test.each(['ledger', 'view'])('does not sign a recovery request for %s', async (type) => {
  mockAccount.type = type;
  mockRecovery.mockResolvedValue({ isRecoveryStarted: false, blockedUntil: 0 });
  await startOrFinishMfaRecovery('0-mainnet', 'token');
  expect(mockSign).not.toHaveBeenCalled();
});

test('a stale start intent cannot turn into a finish request', async () => {
  mockRecovery.mockResolvedValue({ isRecoveryStarted: true, blockedUntil: 1 });
  expect(await startOrFinishMfaRecovery('0-mainnet', 'token')).toEqual({ error: 'ConcurrentTransaction' });
  expect(mockSign).not.toHaveBeenCalled();
});

test('sending the cancellation without a confirmed state change is not success', async () => {
  expect(await cancelMfaRecovery('0-mainnet', 'token')).toEqual({ error: 'MfaRecoveryNotConfirmed' });
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('another request reaching the desired phase does not confirm our request', async () => {
  mockRecovery.mockResolvedValueOnce({ isRecoveryStarted: true, blockedUntil: 1_800_000_000 })
    .mockResolvedValue({ isRecoveryStarted: false, blockedUntil: 4_000_000_000 });
  mockTrace.mockResolvedValue({ trace: undefined });
  expect(await cancelMfaRecovery('0-mainnet', 'token')).toEqual({ error: 'MfaRecoveryNotConfirmed' });
});

test('confirms the signed cancellation only after its transaction and cooldown are observed', async () => {
  mockRecovery.mockResolvedValueOnce({ isRecoveryStarted: true, blockedUntil: 1_800_000_000 })
    .mockResolvedValue({ isRecoveryStarted: false, blockedUntil: 4_000_000_000 });
  mockTrace.mockResolvedValue({ trace: {
    trace: { tx_hash: 'signed-request' }, transactions: { 'signed-request': {
      description: { aborted: false, compute_ph: { success: true } },
    } },
  } });
  expect((await cancelMfaRecovery('0-mainnet', 'token'))).toMatchObject({ phase: 'cooldown' });
});
