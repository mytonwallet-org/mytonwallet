const mockResolveExtensionAddress = jest.fn();
const mockFetchStoredChainAccount = jest.fn();
const mockUpdateStoredWallet = jest.fn();
const mockFetchRecovery = jest.fn();
const mockStartRecovery = jest.fn();
const mockCancelRecovery = jest.fn();

jest.mock('../chains', () => ({
  __esModule: true,
  default: { ton: { mfa: {
    resolveExtensionAddress: (...args: unknown[]) => mockResolveExtensionAddress(...args),
    fetchMfaRecoveryState: (...args: unknown[]) => mockFetchRecovery(...args),
    startOrFinishMfaRecovery: (...args: unknown[]) => mockStartRecovery(...args),
    cancelMfaRecovery: (...args: unknown[]) => mockCancelRecovery(...args),
  } } },
}));

jest.mock('../common/accounts', () => ({
  fetchStoredAccount: jest.fn(),
  fetchStoredAddress: jest.fn(),
  fetchStoredChainAccount: (...args: unknown[]) => mockFetchStoredChainAccount(...args),
  setAccountValue: jest.fn(),
  updateStoredWallet: (...args: unknown[]) => mockUpdateStoredWallet(...args),
}));

jest.mock('../common/mfa', () => ({}));

jest.mock('./other', () => ({
  getBackendAuthToken: jest.fn(),
  getStoredBackendAuthToken: jest.fn(() => Promise.resolve(undefined)),
}));

import type { ApiMfa } from '../types';

import {
  cancelMfaRecovery, fetchMfaRecoveryState, initMfa, refreshMfaStateAndNotify, startOrFinishMfaRecovery,
} from './mfa';

const ACCOUNT_ID = '4-mainnet';
const MFA_ADDRESS = '0:38976748c39aa4c7e2f5b5fb13680c4283554df6611caddc25081546d70397c0';

describe('refreshMfaStateAndNotify', () => {
  const onUpdate = jest.fn();
  let storedMfa: ApiMfa | undefined;

  beforeEach(() => {
    initMfa(onUpdate);
    storedMfa = undefined;
    mockFetchRecovery.mockResolvedValue({ phase: 'idle', blockedUntil: 0, isGasSufficient: true });
    mockFetchStoredChainAccount.mockImplementation(() => Promise.resolve({
      type: 'ton',
      byChain: { ton: { address: 'wallet', mfa: storedMfa } },
    }));
    mockUpdateStoredWallet.mockImplementation((_accountId, _chain, { mfa }: { mfa?: ApiMfa }) => {
      storedMfa = mfa;
      return Promise.resolve();
    });
  });

  afterEach(() => {
    onUpdate.mockReset();
    mockResolveExtensionAddress.mockReset();
    mockFetchStoredChainAccount.mockReset();
    mockUpdateStoredWallet.mockReset();
  });

  it('reports MFA that the storage already has when nothing was reported yet', async () => {
    storedMfa = { address: MFA_ADDRESS };
    mockResolveExtensionAddress.mockResolvedValue(MFA_ADDRESS);

    const reportedMfa = await refreshMfaStateAndNotify(ACCOUNT_ID);

    expect(mockUpdateStoredWallet).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateAccount',
      accountId: ACCOUNT_ID,
      chain: 'ton',
      mfa: { address: MFA_ADDRESS },
      mfaRecovery: { phase: 'idle', blockedUntil: 0, isGasSufficient: true },
    });
    expect(reportedMfa).toEqual({ address: MFA_ADDRESS });
  });

  it('does not report the state it reported before', async () => {
    storedMfa = { address: MFA_ADDRESS };
    mockResolveExtensionAddress.mockResolvedValue(MFA_ADDRESS);

    await refreshMfaStateAndNotify(ACCOUNT_ID, { address: MFA_ADDRESS });

    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton',
      mfaRecovery: { phase: 'idle', blockedUntil: 0, isGasSufficient: true },
    });
  });

  it('reports the removal of MFA it reported before', async () => {
    storedMfa = { address: MFA_ADDRESS };
    mockResolveExtensionAddress.mockResolvedValue(undefined);

    const reportedMfa = await refreshMfaStateAndNotify(ACCOUNT_ID, { address: MFA_ADDRESS });

    expect(storedMfa).toBeUndefined();
    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateAccount',
      accountId: ACCOUNT_ID,
      chain: 'ton',
      mfa: false,
      mfaRecovery: false,
    });
    expect(reportedMfa).toBe(false);
  });

  it('reports the removal of MFA that another flow stored after the absence was reported', async () => {
    storedMfa = { address: MFA_ADDRESS };
    mockResolveExtensionAddress.mockResolvedValue(undefined);

    const reportedMfa = await refreshMfaStateAndNotify(ACCOUNT_ID, false);

    expect(storedMfa).toBeUndefined();
    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateAccount',
      accountId: ACCOUNT_ID,
      chain: 'ton',
      mfa: false,
      mfaRecovery: false,
    });
    expect(reportedMfa).toBe(false);
  });

  it('does not report the absence of MFA it reported before', async () => {
    mockResolveExtensionAddress.mockResolvedValue(undefined);

    await refreshMfaStateAndNotify(ACCOUNT_ID, false);

    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton', mfaRecovery: false,
    });
  });
});

describe('recovery ownership in SDK storage', () => {
  const running = { phase: 'inProgress', blockedUntil: 1_800_000_000, isGasSufficient: true };
  beforeEach(() => {
    initMfa(jest.fn());
    mockUpdateStoredWallet.mockReset().mockResolvedValue(undefined);
    mockFetchStoredChainAccount.mockResolvedValue({ type: 'ton', byChain: { ton: { address: 'wallet' } } });
  });

  it('stores the deadline of a confirmed local start and returns it to every UI', async () => {
    mockStartRecovery.mockResolvedValue(running);
    expect(await startOrFinishMfaRecovery(ACCOUNT_ID, 'token')).toEqual({ ...running, isStartedHere: true });
    expect(mockUpdateStoredWallet).toHaveBeenCalledWith(ACCOUNT_ID, 'ton', {
      mfaRecoveryStartedHereUntil: running.blockedUntil,
    });
  });

  it('does not claim an unconfirmed start as initiated here', async () => {
    mockStartRecovery.mockResolvedValue({ error: 'MfaRecoveryNotConfirmed' });
    await startOrFinishMfaRecovery(ACCOUNT_ID, 'token');
    expect(mockUpdateStoredWallet).not.toHaveBeenCalled();
  });

  it('retires the local marker when the recovery is stopped', async () => {
    mockCancelRecovery.mockResolvedValue({ ...running, phase: 'cooldown' });
    expect(await cancelMfaRecovery(ACCOUNT_ID, 'token')).toEqual({
      ...running, phase: 'cooldown', isStartedHere: false,
    });
    expect(mockUpdateStoredWallet).toHaveBeenCalledWith(ACCOUNT_ID, 'ton', { mfaRecoveryStartedHereUntil: undefined });
  });

  it.each(['ledger', 'view'])('does not expose recovery state for %s', async (type) => {
    mockFetchStoredChainAccount.mockResolvedValue({ type, byChain: { ton: { address: 'wallet' } } });
    mockFetchRecovery.mockClear();
    expect(await fetchMfaRecoveryState(ACCOUNT_ID)).toBeUndefined();
    expect(mockFetchRecovery).not.toHaveBeenCalled();
  });
});
