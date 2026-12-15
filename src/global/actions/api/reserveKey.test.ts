import '../ui/enclave';
import './reserveKey';

import type { ApiCheckTransactionDraftResult } from '../../../api/types';
import type { GlobalState, ReserveKeyPublication } from '../../types';
import { ReserveKeyPublicationState } from '../../types';

import { MINUTE, SECOND } from '../../../util/dateFormat';
import Deferred from '../../../util/Deferred';
import { callApi, callApiWithThrow, onApiReady } from '../../../api';
import { enclave } from '../../../enclave';
import { persistCache } from '../../cache';
import { addActionHandler, getGlobal, getPromiseActions, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { updateAccountState } from '../../reducers';

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
  callApiWithThrow: jest.fn(),
  onApiReady: jest.fn(),
}));

jest.mock('../../cache', () => ({
  persistCache: jest.fn(),
}));

jest.mock('../../../enclave', () => ({
  enclave: { releaseSession: jest.fn() },
}));

const NOW = 1_800_000_000_000;
const SENT_LONG_AGO = NOW - 12 * MINUTE;
const ACCOUNT_ID = '0-mainnet';
const OTHER_ACCOUNT_ID = '1-mainnet';
const WALLET = 'UQ-wallet';
const OTHER_WALLET = 'UQ-other-wallet';
const ENCLAVE_TOKEN = 'enclave-token';
const RECORD = { address: WALLET, boc: 'record-boc', bodyHash: 'record-hash', mlHash: 'ml', slhHash: 'slh' };
const DRAFT = { address: WALLET, bodyHash: RECORD.bodyHash };
const FOUND = { ...DRAFT, txHash: 'record-tx' };
const ESTIMATE = {
  explainedFee: {
    fullFee: { nativeSum: 3_000_000n },
    realFee: { nativeSum: 2_000_000n, terms: { native: 2_000_000n }, precision: 'approximate' },
  },
} as unknown as ApiCheckTransactionDraftResult;

// The real handlers live in action modules this test does not load
addActionHandler('showToast', jest.fn());
addActionHandler('dismissHomeBanner', jest.fn());

const runApiReady = (onApiReady as jest.Mock).mock.calls[0][0] as NoneToVoidFunction;

let api: Record<string, (...args: unknown[]) => unknown>;

describe('reserve key publication', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();
    api = {
      checkReserveKeyRegistrationDraft: () => ESTIMATE,
      findReserveKeyPublication: () => false,
      submitTransfer: () => ({ activityId: 'record-activity' }),
    };
    (callApi as jest.Mock).mockImplementation((method: string, ...args: unknown[]) => api[method]?.(...args));
    (callApiWithThrow as jest.Mock).mockResolvedValue(RECORD);
    (persistCache as jest.Mock).mockReturnValue(true);
    setGlobal(buildGlobal());
  });

  afterEach(async () => {
    // The module keeps its pollers between tests, and each of them stops once its account is gone
    setGlobal(INITIAL_STATE);
    await jest.runOnlyPendingTimersAsync();
    jest.useRealTimers();
  });

  describe('submitReserveKeyPublication', () => {
    it('sends the prepared record once and remembers it when the network confirms it', async () => {
      await openPasswordScreen();
      await submit();

      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW });
      expect(getSentTransfers()).toEqual([['submitTransfer', 'ton', {
        accountId: ACCOUNT_ID,
        enclaveToken: ENCLAVE_TOKEN,
        toAddress: WALLET,
        amount: 1_000_000n,
        payload: { type: 'base64', data: RECORD.boc },
        fee: 3_000_000n,
        realFee: 2_000_000n,
      }]]);
      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, isFresh: true });

      api.findReserveKeyPublication = () => FOUND;
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getPublication()).toEqual({ ...FOUND, submittedAt: NOW });
    });

    it('remembers a record already on chain without sending it', async () => {
      api.findReserveKeyPublication = () => FOUND;

      await openPasswordScreen();
      await submit();

      expect(getPublication()).toEqual(FOUND);
      expect(getSentTransfers()).toEqual([]);
      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, isFresh: true });
    });

    it('sends nothing when the mark cannot be saved, and takes the mark back', async () => {
      (persistCache as jest.Mock).mockReturnValue(false);

      await openPasswordScreen();
      await submit();

      expect(getPublication()).toEqual(DRAFT);
      expect(getSentTransfers()).toEqual([]);
      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, error: '$wallet_storage_full' });
    });

    it.each([
      ['no answer', () => undefined],
      ['an error', () => ({ error: 'UnsuccesfulTransfer' })],
      ['a throw', () => Promise.reject(new Error('Worker stopped'))],
    ])('keeps the mark of a transfer that ended with %s, as it may have reached the network', async (
      _,
      submitTransfer,
    ) => {
      api.submitTransfer = submitTransfer;

      await openPasswordScreen();
      await submit().catch(() => undefined);

      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW });
      expect(getGlobal().currentReserveKeyPublication?.state).toBe(ReserveKeyPublicationState.Initial);
    });

    it.each([
      ['a reason the app has a text for', 'InsufficientBalance', 'Insufficient balance'],
      ['a reason only the SDK words', 'exitcode=33 seqno mismatch', 'Unexpected'],
    ])('takes the mark back and says why once the SDK refuses the transfer with %s', async (_, error, text) => {
      api.submitTransfer = () => ({ error });

      await openPasswordScreen();
      await submit();

      expect(getPublication()).toEqual(DRAFT);
      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, error: text });
      expect(getGlobal().currentReserveKeyPublication?.isLocked).toBeUndefined();

      const lookups = getLookups();
      await jest.advanceTimersByTimeAsync(MINUTE);

      expect(getLookups()).toEqual(lookups);
    });

    it.each([
      ['a success', { activityId: 'record-activity' }],
      ['an error', { error: 'UnsuccesfulTransfer' }],
      ['no answer', undefined],
      ['a second factor request', { mfaRequestHash: 'mfa-request' }],
    ])('starts the wait for the network once the SDK lets the transfer go with %s', async (_, outcome) => {
      const transfer = new Deferred<unknown>();
      api.submitTransfer = () => transfer.promise;

      await openPasswordScreen();
      const submission = submit();
      await jest.advanceTimersByTimeAsync(2 * MINUTE);
      transfer.resolve(outcome);
      await submission;

      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW + 2 * MINUTE });
    });

    it('keeps the screen from closing only for the hold after the transfer leaves', async () => {
      const transfer = new Deferred<unknown>();
      api.submitTransfer = () => transfer.promise;

      await openPasswordScreen();
      const submission = submit();
      await jest.advanceTimersByTimeAsync(0);

      expect(getGlobal().currentReserveKeyPublication?.isLocked).toBe(true);

      await jest.advanceTimersByTimeAsync(15 * SECOND);

      expect(getGlobal().currentReserveKeyPublication?.isLocked).toBeUndefined();

      transfer.resolve({ activityId: 'record-activity' });
      await submission;
    });

    it('waits for the second factor in place and returns to it after the screen reopens', async () => {
      api.submitTransfer = () => ({ mfaRequestHash: 'mfa-request' });

      await openPasswordScreen();
      await submit();

      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.ConfirmMfa, mfaRequestHash: 'mfa-request' });

      await getPromiseActions().closeReserveKeyModal();
      await getPromiseActions().openReserveKeyModal();

      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.ConfirmMfa, mfaRequestHash: 'mfa-request' });

      // The wait for the network starts once the second factor lets the transfer go
      jest.setSystemTime(NOW + MINUTE);
      api.fetchMfaRequest = () => ({ isConfirmed: true });
      await getPromiseActions().updateReserveKeyMfaRequestStatus();

      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, isFresh: true });
      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW + MINUTE });
    });

    it.each([
      ['waits for the network', { ...DRAFT, submittedAt: NOW }],
      ['is already on chain', FOUND],
    ])('sends nothing for an account whose record %s', async (_, publication) => {
      setGlobal(buildGlobal(publication));
      await getPromiseActions().openReserveKeyModal();
      await getPromiseActions().loadReserveKeyEstimate();
      await getPromiseActions().startReserveKeyPublication();

      expect(getGlobal().currentReserveKeyPublication?.state).toBe(ReserveKeyPublicationState.Initial);

      setGlobal({
        ...getGlobal(),
        currentReserveKeyPublication: {
          ...getGlobal().currentReserveKeyPublication!, state: ReserveKeyPublicationState.Password,
        },
      });
      await submit();

      expect(getSentTransfers()).toEqual([]);
      expect(callApiWithThrow).not.toHaveBeenCalled();
      expect(getPublication()).toEqual(publication);
      expect(getGlobal().currentReserveKeyPublication?.state).toBe(ReserveKeyPublicationState.Initial);
    });

    it('sends nothing once the account changes while the record is prepared', async () => {
      const prepared = new Deferred<typeof RECORD>();
      (callApiWithThrow as jest.Mock).mockReturnValue(prepared.promise);

      await openPasswordScreen();
      const submission = submit();
      await jest.advanceTimersByTimeAsync(0);
      setGlobal({ ...getGlobal(), currentAccountId: OTHER_ACCOUNT_ID });
      await submission;
      prepared.resolve(RECORD);
      await jest.advanceTimersByTimeAsync(0);

      expect(getGlobal().currentReserveKeyPublication).toBeUndefined();
      expect(getPublication()).toBeUndefined();
      expect(getSentTransfers()).toEqual([]);
      expect(enclave.releaseSession).toHaveBeenCalledWith(ENCLAVE_TOKEN);
    });

    it('sends nothing once the wallet loses the right to publish during the lookup', async () => {
      const lookup = new Deferred<false>();
      api.findReserveKeyPublication = () => lookup.promise;

      await openPasswordScreen();
      const submission = submit();
      await jest.advanceTimersByTimeAsync(0);
      setGlobal(updateAccountState(getGlobal(), ACCOUNT_ID, {
        reserveKeySupport: { address: WALLET, isSupported: false },
      }));
      lookup.resolve(false);
      await submission;

      expect(getPublication()).toEqual(DRAFT);
      expect(getSentTransfers()).toEqual([]);
      expect(getGlobal().currentReserveKeyPublication)
        .toMatchObject({ state: ReserveKeyPublicationState.Initial, error: '$qp_not_eligible' });
    });
  });

  describe('publication poller', () => {
    it.each([
      { answer: 'a record', found: FOUND, expected: { ...FOUND, submittedAt: SENT_LONG_AGO } },
      { answer: 'no record', found: false, expected: DRAFT },
      { answer: 'no answer', found: undefined, expected: { ...DRAFT, submittedAt: SENT_LONG_AGO } },
    ])('settles a record sent long ago by $answer from the network', async ({ found, expected }) => {
      setGlobal(buildGlobal({ ...DRAFT, submittedAt: SENT_LONG_AGO }));
      api.findReserveKeyPublication = () => found;

      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getPublication()).toEqual(expected);
    });

    it('keeps a record sent long ago while its transfer is still in the SDK', async () => {
      const transfer = new Deferred<{ activityId: string }>();
      api.submitTransfer = () => transfer.promise;

      await openPasswordScreen();
      void submit();
      await jest.advanceTimersByTimeAsync(0);
      jest.setSystemTime(NOW + 12 * MINUTE);
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW });

      transfer.resolve({ activityId: 'record-activity' });
      await jest.advanceTimersByTimeAsync(0);

      expect(getPublication()).toEqual({ ...DRAFT, submittedAt: NOW + 12 * MINUTE + 3 * SECOND });
    });

    it('asks again after a restarted worker leaves the previous lookup without an answer', async () => {
      setGlobal(buildGlobal({ ...DRAFT, submittedAt: NOW }));
      api.findReserveKeyPublication = () => new Promise(() => undefined);

      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);
      api.findReserveKeyPublication = () => FOUND;
      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getLookups()).toHaveLength(2);
      expect(getPublication()).toEqual({ ...FOUND, submittedAt: NOW });
    });

    it('asks for the support again after a restarted worker leaves the previous request unanswered', async () => {
      setGlobal(updateAccountState(buildGlobal(), ACCOUNT_ID, { reserveKeySupport: undefined }));
      api.checkReserveKeySupport = () => new Promise(() => undefined);

      runApiReady();
      await jest.advanceTimersByTimeAsync(0);
      api.checkReserveKeySupport = () => true;
      runApiReady();
      await jest.advanceTimersByTimeAsync(0);

      expect(getGlobal().byAccountId[ACCOUNT_ID].reserveKeySupport).toEqual({ address: WALLET, isSupported: true });
    });

    it('starts one poller for a pending record however often the API reports ready', async () => {
      setGlobal(buildGlobal({ ...DRAFT, submittedAt: NOW }));

      runApiReady();
      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getLookups()).toEqual([['findReserveKeyPublication', ACCOUNT_ID, DRAFT.bodyHash, false]]);
    });
  });
});

async function openPasswordScreen() {
  await getPromiseActions().openReserveKeyModal();
  await getPromiseActions().loadReserveKeyEstimate();
  await getPromiseActions().startReserveKeyPublication();
}

function submit() {
  return getPromiseActions().submitReserveKeyPublication({ enclaveToken: ENCLAVE_TOKEN });
}

function getPublication() {
  return getGlobal().settings.byAccountId[ACCOUNT_ID]?.reserveKeyRegistration;
}

function getSentTransfers() {
  return (callApi as jest.Mock).mock.calls.filter(([method]) => method === 'submitTransfer');
}

function getLookups() {
  return (callApi as jest.Mock).mock.calls.filter(([method]) => method === 'findReserveKeyPublication');
}

function buildGlobal(publication?: ReserveKeyPublication): GlobalState {
  const buildAccount = (address: string) => ({ type: 'mnemonic', byChain: { ton: { version: 'W5', address } } });
  const buildState = (address: string) => ({ reserveKeySupport: { address, isSupported: true } });

  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: buildAccount(WALLET), [OTHER_ACCOUNT_ID]: buildAccount(OTHER_WALLET) } },
    byAccountId: { [ACCOUNT_ID]: buildState(WALLET), [OTHER_ACCOUNT_ID]: buildState(OTHER_WALLET) },
    settings: {
      ...INITIAL_STATE.settings,
      byAccountId: publication ? { [ACCOUNT_ID]: { reserveKeyRegistration: publication } } : {},
    },
  } as unknown as GlobalState;
}
