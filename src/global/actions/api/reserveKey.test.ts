import '../ui/enclave';
import './reserveKey';

import type { ApiCheckTransactionDraftResult } from '../../../api/types';
import type { GlobalState, ReserveKeyPublication } from '../../types';
import { ReserveKeyPublicationState } from '../../types';

import { TONCOIN } from '../../../config';
import { MINUTE, SECOND } from '../../../util/dateFormat';
import Deferred from '../../../util/Deferred';
import { callApi, callApiWithThrow, onApiReady } from '../../../api';
import { enclave } from '../../../enclave';
import { persistCache } from '../../cache';
import { RESERVE_KEY_BANNER_ID } from '../../helpers/reserveKey';
import { addActionHandler, getGlobal, getPromiseActions, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { updateAccountSettings, updateAccountState } from '../../reducers';
import { selectReserveKeyWarningAddress } from '../../selectors';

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
const dismissHomeBanner = jest.fn();
addActionHandler('dismissHomeBanner', dismissHomeBanner);

const runApiReady = (onApiReady as jest.Mock).mock.calls[0][0] as NoneToVoidFunction;

let api: Record<string, (...args: unknown[]) => unknown>;

describe('reserve key publication', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();
    api = {
      prepareReserveKeyRegistration: () => RECORD,
      checkReserveKeyRegistrationDraft: () => ESTIMATE,
      findReserveKeyPublication: () => false,
      hasReserveKeyRecord: () => false,
      submitTransfer: () => ({ activityId: 'record-activity' }),
    };
    (callApi as jest.Mock).mockImplementation((method: string, ...args: unknown[]) => api[method]?.(...args));
    (callApiWithThrow as jest.Mock).mockImplementation((method: string, ...args: unknown[]) => (
      Promise.resolve(api[method]?.(...args))
    ));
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
        .toMatchObject({ state: ReserveKeyPublicationState.Initial });

      api.findReserveKeyPublication = () => FOUND;
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getPublication()).toEqual({ ...FOUND, submittedAt: NOW });
    });

    it.each([
      ['prepareReserveKeyRegistration', 'ReserveKeyLookupFailed', 'An error on the server side. Please try again.'],
      ['findReserveKeyPublication', 'ReserveKeyLookupFailed', 'An error on the server side. Please try again.'],
      ['prepareReserveKeyRegistration', 'ReserveKeyUnsupportedVersion', '$qp_unsupported_version'],
      ['findReserveKeyPublication', 'ReserveKeyUnsupportedVersion', '$qp_unsupported_version'],
      ['prepareReserveKeyRegistration', 'ReserveKeyMismatch', '$qp_mismatch'],
      ['findReserveKeyPublication', 'ReserveKeyMismatch', '$qp_mismatch'],
      ['prepareReserveKeyRegistration', 'Unknown SDK message', 'Unexpected'],
    ])('reports %s failure %s without submitting', async (method, code, reason) => {
      api[method] = () => Promise.reject(new Error(code));
      await openPasswordScreen();
      await submit();
      expect(getGlobal().currentReserveKeyPublication).toMatchObject({
        state: ReserveKeyPublicationState.Initial, error: reason,
      });
      expect(getPublication()?.txHash).toBeUndefined();
      await getPromiseActions().startReserveKeyPublication();
      if (code === 'ReserveKeyUnsupportedVersion') {
        expect(getGlobal().currentReserveKeyPublication).toMatchObject({
          state: ReserveKeyPublicationState.Initial, error: reason,
        });
        await getPromiseActions().closeReserveKeyModal();
        expect(getGlobal().currentReserveKeyPublication).toBeUndefined();
      } else {
        expect(getGlobal().currentReserveKeyPublication?.state).toBe(ReserveKeyPublicationState.Password);
      }
      expect(getSentTransfers()).toEqual([]);
    });

    it.each([FOUND, { ...FOUND, bodyHash: 'legacy' }])(
      'records the verified $bodyHash publication without a second authorization or a transfer', async (found) => {
        api.findReserveKeyPublication = () => found;

        await openPasswordScreen();
        await submit();

        expect(getPublication()).toEqual(found);
        expect(getSentTransfers()).toEqual([]);
        expect(getGlobal().currentReserveKeyPublication?.error).toBeUndefined();
        expect(getGlobal().currentReserveKeyPublication?.state).toBe(ReserveKeyPublicationState.Initial);
      },
    );

    it.each([
      { current: { ...FOUND, bodyHash: 'legacy' }, isConfirmed: true },
      { current: { ...DRAFT, bodyHash: 'other' }, isConfirmed: false },
      { current: { ...DRAFT, submittedAt: NOW }, isConfirmed: false },
      { current: FOUND, isConfirmed: false },
    ])('accepts only an identical confirmation after a concurrent change %#', async ({ current, isConfirmed }) => {
      const lookup = new Deferred<typeof FOUND>();
      api.findReserveKeyPublication = () => lookup.promise;

      await openPasswordScreen();
      const submission = submit();
      await jest.advanceTimersByTimeAsync(0);
      expect(getPublication()).toEqual(DRAFT);
      setGlobal(updateAccountSettings(getGlobal(), ACCOUNT_ID, { reserveKeyRegistration: current }));
      lookup.resolve({ ...FOUND, bodyHash: 'legacy' });
      await submission;

      expect(getPublication()).toEqual(current);
      expect(getGlobal().currentReserveKeyPublication?.error === undefined).toBe(isConfirmed);
      expect(getSentTransfers()).toEqual([]);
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
        .toMatchObject({ state: ReserveKeyPublicationState.Initial });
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
      api.prepareReserveKeyRegistration = () => prepared.promise;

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

  describe('openReserveKeyModal', () => {
    it('shows the fee of an earlier opening and starts only on a fee of this one', async () => {
      await getPromiseActions().openReserveKeyModal();
      await getPromiseActions().loadReserveKeyEstimate();
      await getPromiseActions().closeReserveKeyModal();
      api.checkReserveKeyRegistrationDraft = () => new Promise(() => undefined);

      await getPromiseActions().openReserveKeyModal();
      await getPromiseActions().startReserveKeyPublication();

      const flow = getGlobal().currentReserveKeyPublication!;
      expect(flow.previousEstimate).toEqual(ESTIMATE);
      expect(flow.state).toBe(ReserveKeyPublicationState.Initial);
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

  describe('invitation', () => {
    beforeEach(async () => {
      // The accounts set up for each case ask on their own, so each case starts once that answer is in
      await jest.advanceTimersByTimeAsync(0);
      setInvitedGlobal();
    });

    it('shows nothing until the record lookup answers that no wallet of the key has a record', async () => {
      const answer = new Deferred<boolean>();
      api.hasReserveKeyRecord = () => answer.promise;

      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toEqual([['hasReserveKeyRecord', ACCOUNT_ID]]);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBeUndefined();

      answer.resolve(false);
      await jest.advanceTimersByTimeAsync(0);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBe(WALLET);
    });

    it('closes the invitation for good when a wallet of the key has a record', async () => {
      api.hasReserveKeyRecord = () => true;

      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);

      expect(getGlobal().byAccountId[ACCOUNT_ID].reserveKeyRecord).toMatchObject({ address: WALLET, hasRecord: true });
      expect(dismissHomeBanner).toHaveBeenCalledWith(
        expect.anything(), expect.anything(), { accountId: ACCOUNT_ID, id: RESERVE_KEY_BANNER_ID },
      );
      expect(selectReserveKeyWarningAddress(getGlobal())).toBeUndefined();
    });

    it('asks again after a failed lookup, at the pace of iOS and Android, and shows nothing meanwhile', async () => {
      api.hasReserveKeyRecord = () => undefined;

      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBeUndefined();
      api.hasReserveKeyRecord = () => false;
      await jest.advanceTimersByTimeAsync(14 * SECOND);
      expect(getRecordLookups()).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(SECOND);

      expect(getRecordLookups()).toHaveLength(2);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBe(WALLET);
    });

    it('keeps the pace of the next lookup when the account is checked again meanwhile', async () => {
      api.hasReserveKeyRecord = () => undefined;

      checkInvitation();
      await jest.advanceTimersByTimeAsync(SECOND);
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(14 * SECOND);

      expect(getRecordLookups()).toHaveLength(2);
    });

    it('drops an answer that comes back after the account moved to another address', async () => {
      const answer = new Deferred<boolean>();
      api.hasReserveKeyRecord = () => answer.promise;

      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      const global = getGlobal();
      setGlobal({
        ...global,
        accounts: { byId: { ...global.accounts!.byId, [ACCOUNT_ID]: global.accounts!.byId[OTHER_ACCOUNT_ID] } },
      });
      answer.resolve(false);
      await jest.advanceTimersByTimeAsync(0);

      expect(getGlobal().byAccountId[ACCOUNT_ID].reserveKeyRecord).toBeUndefined();
    });

    it('invites again once a sent record expires without reaching the network', async () => {
      setInvitedGlobal({ ...DRAFT, submittedAt: SENT_LONG_AGO });
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBeUndefined();

      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);

      expect(getPublication()).toEqual(DRAFT);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBe(WALLET);
    });

    it('asks every account again once a record is confirmed, keeping its invitation meanwhile', async () => {
      setInvitedGlobal({ ...DRAFT, submittedAt: NOW });
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      const { epoch } = getGlobal().byAccountId[ACCOUNT_ID].reserveKeyRecord!;
      setGlobal(updateAccountState(getGlobal(), OTHER_ACCOUNT_ID, {
        balances: { byTokenId: { [TONCOIN.tokenId]: 10_000_000n } },
        reserveKeyRecord: { address: OTHER_WALLET, hasRecord: false, epoch },
      }));
      api.findReserveKeyPublication = () => FOUND;
      runApiReady();
      await jest.advanceTimersByTimeAsync(3 * SECOND);
      expect(getPublication()).toEqual({ ...FOUND, submittedAt: NOW });

      const answer = new Deferred<boolean>();
      api.hasReserveKeyRecord = () => answer.promise;
      (callApi as jest.Mock).mockClear();
      setGlobal({ ...getGlobal(), currentAccountId: OTHER_ACCOUNT_ID });
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toEqual([['hasReserveKeyRecord', OTHER_ACCOUNT_ID]]);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBe(OTHER_WALLET);

      answer.resolve(true);
      await jest.advanceTimersByTimeAsync(0);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBeUndefined();
    });

    it('asks again when its answer began before another wallet confirmed a record', async () => {
      const otherRecord = { address: OTHER_WALLET, bodyHash: 'other-hash' };
      const early = new Deferred<boolean>();
      api.hasReserveKeyRecord = () => early.promise;
      setGlobal(updateAccountSettings(getGlobal(), OTHER_ACCOUNT_ID, {
        reserveKeyRegistration: { ...otherRecord, submittedAt: NOW },
      }));
      runApiReady();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toEqual([['hasReserveKeyRecord', ACCOUNT_ID]]);

      api.findReserveKeyPublication = () => ({ ...otherRecord, txHash: 'other-tx' });
      await jest.advanceTimersByTimeAsync(3 * SECOND);
      api.hasReserveKeyRecord = () => true;
      early.resolve(false);
      await jest.advanceTimersByTimeAsync(0);

      expect(getRecordLookups()).toHaveLength(2);
      expect(getGlobal().byAccountId[ACCOUNT_ID].reserveKeyRecord).toMatchObject({ hasRecord: true });
    });

    it('asks about a wallet whose record was only prepared here, and not about one that has it', async () => {
      setInvitedGlobal(DRAFT);
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toHaveLength(1);
      expect(selectReserveKeyWarningAddress(getGlobal())).toBe(WALLET);

      setInvitedGlobal(FOUND);
      checkInvitation();
      await jest.advanceTimersByTimeAsync(0);
      expect(getRecordLookups()).toEqual([]);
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

// Keeps the accounts of the global, as a new one asks on its own
function setInvitedGlobal(publication?: ReserveKeyPublication) {
  const global = updateAccountSettings(getGlobal(), ACCOUNT_ID, { reserveKeyRegistration: publication });
  setGlobal(updateAccountState(global, ACCOUNT_ID, {
    balances: { byTokenId: { [TONCOIN.tokenId]: 10_000_000n } },
    reserveKeyRecord: undefined,
  }));
  (callApi as jest.Mock).mockClear();
}

function checkInvitation() {
  void getPromiseActions().checkReserveKeySupport();
}

function getRecordLookups() {
  return (callApi as jest.Mock).mock.calls.filter(([method]) => method === 'hasReserveKeyRecord');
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
