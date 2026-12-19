import { addCallback } from '../../../lib/teact/teactn';

import type { Account, GlobalState, ReserveKeyPublication } from '../../types';
import { ApiCommonError, ApiReserveKeyError, ApiTransactionDraftError, ApiTransactionError } from '../../../api/types';
import { ReserveKeyPublicationState } from '../../types';

import { getReserveKeyChain } from '../../../util/chain';
import { MINUTE, SECOND } from '../../../util/dateFormat';
import Deferred from '../../../util/Deferred';
import { getTranslation } from '../../../util/langProvider';
import { logDebugError } from '../../../util/logs';
import { callApi, callApiWithThrow, onApiReady } from '../../../api';
import { RESERVE_KEY_SELF_TRANSFER_AMOUNT } from '../../../api/chains/ton/constants';
import { persistCache } from '../../cache';
import { withEnclaveSessionRelease } from '../../helpers/enclave';
import { errorCodeToMessage } from '../../helpers/errors';
import { RESERVE_KEY_BANNER_ID, RESERVE_KEY_UNSUPPORTED_VERSION } from '../../helpers/reserveKey';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import { updateAccountSettings, updateAccountState } from '../../reducers';
import {
  selectAccount,
  selectAccountSettings,
  selectAccountState,
  selectReserveKeyAddress,
  selectReserveKeyPublication,
} from '../../selectors';

type Flow = NonNullable<GlobalState['currentReserveKeyPublication']>;

const ESTIMATE_RETRY_DELAY = 3 * SECOND;
const POLL_DELAY = 3 * SECOND;
const POLL_MAX_DELAY = MINUTE;
// A transfer is valid for ten minutes, so past this margin a record that is not on chain can no longer land
const SUBMISSION_LIFETIME = 11 * MINUTE;
// iOS and Android ask again after a failed record lookup at this pace
const RECORD_LOOKUP_RETRY_DELAY = 15 * SECOND;
// A record usually lands within seconds, so the screen keeps the user that long after the transfer leaves
const SENDING_HOLD_DURATION = 15 * SECOND;
const SAVE_FAILURE_REASON = '$wallet_storage_full';
const INELIGIBLE_REASON = '$qp_not_eligible';
// The one error the SDK answers with when it cannot tell whether the transfer reached the network
const OPEN_OUTCOME_ERROR: string = ApiTransactionError.UnsuccesfulTransfer;

let isApiReady = false;
let checkedAccount: Account | undefined;
let hasOpenFlow = false;
// Opening or closing the screen ends what the previous screen started before the transfer
let flowId = 0;
let flowEnd = new Deferred();
let estimateRequestId = 0;
let estimateTimer: number | undefined;
let holdTimer: number | undefined;
// A restarted worker never answers the requests of the previous one, so whatever waits for them starts over
let apiGeneration = 0;
const pollGenerations = new Map<string, number>();
const sendingAccountIds = new Set<string>();
const supportRequestGenerations = new Map<string, number>();
const recordRequestGenerations = new Map<string, number>();
const recordRetryTimers = new Map<string, number>();
// Grows with every confirmed record, which makes the answers given before it stale
let recordEpoch = 0;
// The last fee each wallet was quoted, shown while the dialog asks for a fresh one
const lastEstimates = new Map<string, { address: string; estimate: NonNullable<Flow['estimate']> }>();
// The second factor is confirmed in Telegram, so a screen reopened meanwhile goes back to waiting for it
const mfaRequestByAccountId = new Map<string, { bodyHash: string; hash: string }>();

onApiReady(() => {
  isApiReady = true;
  apiGeneration++;
  const global = getGlobal();
  Object.entries(global.accounts?.byId ?? {}).forEach(([accountId, account]) => {
    if (!account.isTemporary && selectPendingPublication(global, accountId)) {
      startPublicationPolling(accountId);
    }
  });
  getActions().checkReserveKeySupport();
});

// The current account changes on a switch, an import, a removal or a network change, and each of these paths sets it
// differently, so the result is watched here
addCallback((global: GlobalState) => {
  const flow = global.currentReserveKeyPublication;
  const isFlowOpen = Boolean(flow && flow.accountId === global.currentAccountId);
  if (hasOpenFlow && !isFlowOpen) endFlow();
  hasOpenFlow = isFlowOpen;
  if (flow && !isFlowOpen) {
    // In debug builds the global a callback gets is stamped as outdated, so `setGlobal` would throw on it
    setGlobal({ ...getGlobal(), currentReserveKeyPublication: undefined });
  }

  const account = global.currentAccountId ? selectAccount(global, global.currentAccountId) : undefined;
  if (account === checkedAccount) return;
  checkedAccount = account;
  if (isApiReady) getActions().checkReserveKeySupport();
});

addActionHandler('checkReserveKeySupport', async (global) => {
  const accountId = global.currentAccountId;
  const address = accountId && selectReserveKeyWallet(global, accountId)?.address;
  if (!accountId || !address) return;
  const support = selectAccountState(global, accountId)?.reserveKeySupport;
  if (support?.address === address) {
    if (support.isSupported) await lookUpReserveKeyRecord(accountId, address);
    return;
  }

  const requestKey = `${accountId}:${address}`;
  const generation = apiGeneration;
  if (supportRequestGenerations.get(requestKey) === generation) return;
  supportRequestGenerations.set(requestKey, generation);
  const isSupported = await callApi('checkReserveKeySupport', accountId);
  if (supportRequestGenerations.get(requestKey) === generation) supportRequestGenerations.delete(requestKey);

  global = getGlobal();
  if (isSupported === undefined || selectReserveKeyWallet(global, accountId)?.address !== address) return;
  setGlobal(updateAccountState(global, accountId, { reserveKeySupport: { address, isSupported } }));
  if (isSupported) await lookUpReserveKeyRecord(accountId, address);
});

addActionHandler('openReserveKeyModal', (global) => {
  const accountId = global.currentAccountId;
  const address = selectReserveKeyAddress(global);
  if (!accountId || !address) return;

  endFlow();
  const lastEstimate = lastEstimates.get(accountId);
  const publication = selectReserveKeyPublication(global);
  const mfaRequest = mfaRequestByAccountId.get(accountId);
  const isAwaitingMfa = Boolean(publication?.submittedAt && !publication.txHash
    && mfaRequest?.bodyHash === publication.bodyHash);

  return {
    ...global,
    currentReserveKeyPublication: {
      accountId,
      state: isAwaitingMfa
        ? ReserveKeyPublicationState.ConfirmMfa
        : sendingAccountIds.has(accountId) ? ReserveKeyPublicationState.Sending : ReserveKeyPublicationState.Initial,
      mfaRequestHash: isAwaitingMfa ? mfaRequest!.hash : undefined,
      previousEstimate: lastEstimate?.address === address ? lastEstimate.estimate : undefined,
    },
  };
});

addActionHandler('closeReserveKeyModal', (global) => {
  if (!global.currentReserveKeyPublication) return;

  endFlow();
  return { ...global, currentReserveKeyPublication: undefined };
});

addActionHandler('loadReserveKeyEstimate', async (global) => {
  const flow = global.currentReserveKeyPublication;
  if (!flow || flow.error === RESERVE_KEY_UNSUPPORTED_VERSION) return;
  const { accountId } = flow;

  const requestId = ++estimateRequestId;
  window.clearTimeout(estimateTimer);
  const result = await callApi('checkReserveKeyRegistrationDraft', accountId);
  global = getGlobal();
  if (requestId !== estimateRequestId || !selectOpenFlow(global, accountId)) return;

  if (result?.explainedFee || result?.error === ApiTransactionDraftError.InsufficientBalance) {
    const address = selectReserveKeyWallet(global, accountId)?.address;
    if (address && result.explainedFee && !result.error) lastEstimates.set(accountId, { address, estimate: result });
    else lastEstimates.delete(accountId);
    setGlobal(updateFlow(global, { estimate: result, previousEstimate: undefined }));
  } else {
    estimateTimer = window.setTimeout(() => getActions().loadReserveKeyEstimate(), ESTIMATE_RETRY_DELAY);
  }
});

addActionHandler('startReserveKeyPublication', (global) => {
  const flow = global.currentReserveKeyPublication;
  if (!flow || flow.error === RESERVE_KEY_UNSUPPORTED_VERSION) return;
  const { estimate } = flow;
  if (!estimate?.explainedFee || estimate.error || selectHasPublicationStarted(global, flow.accountId)) return;

  return updateFlow(global, { state: ReserveKeyPublicationState.Password, error: undefined });
});

addActionHandler('clearReserveKeyPublicationError', (global) => {
  if (!global.currentReserveKeyPublication?.error) return;

  return updateFlow(global, { error: undefined });
});

addActionHandler('submitReserveKeyPublication', withEnclaveSessionRelease(async (global, actions, { enclaveToken }) => {
  const flow = global.currentReserveKeyPublication;
  if (flow?.state !== ReserveKeyPublicationState.Password || !selectOpenFlow(global, flow.accountId)) return;

  const { accountId, estimate } = flow;
  const explainedFee = estimate?.explainedFee;
  // The password form counts any answer as an accepted password, so every way out leaves it
  if (!explainedFee || estimate.error || selectHasPublicationStarted(global, accountId)) {
    setGlobal(updateFlow(global, { state: ReserveKeyPublicationState.Initial }));
    return;
  }

  const runFlowId = flowId;
  setGlobal(updateFlow(global, {
    state: ReserveKeyPublicationState.Sending, error: undefined, hasCreatedKeys: undefined,
  }));
  // The way out is hidden from the first frame of the sending screen, so it does not show up and go away
  holdFlow(accountId);

  let prepared: Awaited<ReturnType<typeof preparePublication>>;
  try {
    prepared = await preparePublication(accountId, enclaveToken, runFlowId);
  } catch (err) {
    logDebugError('prepareReserveKeyRegistration', err);
    failFlow(accountId, runFlowId, getPreparationFailureReason(err));
    return;
  }
  if (!prepared) return;

  const { publication, boc } = prepared;
  const saveError = markPublicationSubmitted(accountId, publication);
  if (saveError) {
    failFlow(accountId, runFlowId, saveError);
    return;
  }

  // From here the transfer may reach the network, so only a refusal of the SDK clears the mark: otherwise the lookup
  // and its expiry decide
  sendingAccountIds.add(accountId);
  holdFlow(accountId);
  startPublicationPolling(accountId);
  try {
    const result = await callApi('submitTransfer', getReserveKeyChain(), {
      accountId,
      enclaveToken,
      toAddress: publication.address,
      amount: RESERVE_KEY_SELF_TRANSFER_AMOUNT,
      payload: { type: 'base64', data: boc },
      fee: explainedFee.fullFee?.nativeSum,
      realFee: explainedFee.realFee?.nativeSum,
    });
    if (!result) return;
    if ('error' in result) {
      // An error the SDK returns is its verdict that nothing left, and only `OPEN_OUTCOME_ERROR` leaves it open
      if (result.error !== OPEN_OUTCOME_ERROR) {
        takePublicationMarkBack(accountId, publication.bodyHash);
        logDebugError('submitTransfer', result.error);
        failFlow(accountId, runFlowId, getRefusalText(result.error));
      }
      return;
    }

    if (result.mfaRequestHash) {
      mfaRequestByAccountId.set(accountId, { bodyHash: publication.bodyHash, hash: result.mfaRequestHash });
      updateOpenFlow(accountId, {
        state: ReserveKeyPublicationState.ConfirmMfa, mfaRequestHash: result.mfaRequestHash, isLocked: undefined,
      });
      return;
    }

    updateOpenFlow(accountId, { state: ReserveKeyPublicationState.Initial });
  } finally {
    // The transfer is signed, and its lifetime starts, only once it leaves the SDK queue, whatever the SDK answers
    const pending = selectPendingPublication(getGlobal(), accountId);
    if (pending?.bodyHash === publication.bodyHash) markPublicationSubmitted(accountId, pending);
    sendingAccountIds.delete(accountId);
    if (selectOpenFlow(getGlobal(), accountId)?.state === ReserveKeyPublicationState.Sending) {
      updateOpenFlow(accountId, { state: ReserveKeyPublicationState.Initial });
    }
  }
}));

addActionHandler('updateReserveKeyMfaRequestStatus', async (global) => {
  const flow = global.currentReserveKeyPublication;
  if (flow?.state !== ReserveKeyPublicationState.ConfirmMfa || !flow.mfaRequestHash) return;

  const { accountId, mfaRequestHash } = flow;
  const request = await callApi('fetchMfaRequest', mfaRequestHash);
  // The status is polled every second, so a slow answer may come after the screen moved on
  if (!request?.isConfirmed || selectOpenFlow(getGlobal(), accountId)?.mfaRequestHash !== mfaRequestHash) return;

  mfaRequestByAccountId.delete(accountId);
  const publication = selectPendingPublication(getGlobal(), accountId);
  if (publication) markPublicationSubmitted(accountId, publication);
  updateOpenFlow(accountId, { state: ReserveKeyPublicationState.Initial, mfaRequestHash: undefined });
});

addActionHandler('checkReserveKeyPublication', async (global, actions, { accountId }) => {
  const publication = selectAccountSettings(global, accountId)?.reserveKeyRegistration;
  if (!publication || publication.txHash) return;

  await lookupReserveKeyPublication(accountId, false);
});

/** Returns the record to send, or nothing when the screen has shown why it stopped */
async function preparePublication(accountId: string, enclaveToken: string, runFlowId: number) {
  const record = await raceFlowEnd(callApiWithThrow('prepareReserveKeyRegistration', accountId, enclaveToken));
  if (!record || !getIsRunOpen(accountId, runFlowId)) return undefined;

  setGlobal(updateFlow(
    rememberPublication(getGlobal(), accountId, { address: record.address, bodyHash: record.bodyHash }),
    { hasCreatedKeys: true },
  ));
  const found = await raceFlowEnd(lookupReserveKeyPublication(accountId, true));
  if (!getIsRunOpen(accountId, runFlowId)) return undefined;

  if (found === undefined) {
    failFlow(accountId, runFlowId, errorCodeToMessage(ApiCommonError.ServerError));
    return undefined;
  }
  if (found) {
    updateOpenFlow(accountId, { state: ReserveKeyPublicationState.Initial });
    getActions().showToast({ message: getTranslation('$qp_already') });
    return undefined;
  }

  // The wallet may have lost the right to publish while the record was prepared
  const publication = selectReserveKeyPublication(getGlobal());
  if (publication?.bodyHash !== record.bodyHash || publication.txHash) {
    failFlow(accountId, runFlowId, INELIGIBLE_REASON);
    return undefined;
  }

  return { publication, boc: record.boc };
}

/** Marks the saved record as sent, or takes the mark back and returns why it could not be saved */
function markPublicationSubmitted(accountId: string, publication: ReserveKeyPublication) {
  setGlobal(updateAccountSettings(getGlobal(), accountId, {
    reserveKeyRegistration: { ...publication, submittedAt: Date.now() },
  }));

  let error: string | undefined;
  try {
    if (!persistCache()) error = SAVE_FAILURE_REASON;
  } catch {
    error = SAVE_FAILURE_REASON;
  }
  // A mark kept only in memory would let a reload offer to pay again, so the transfer waits for a saved one
  if (error) {
    setGlobal(updateAccountSettings(getGlobal(), accountId, { reserveKeyRegistration: publication }));
  }

  return error;
}

function takePublicationMarkBack(accountId: string, bodyHash: string) {
  const global = getGlobal();
  const pending = selectPendingPublication(global, accountId);
  if (pending?.bodyHash !== bodyHash) return;

  setGlobal(updateAccountSettings(global, accountId, {
    reserveKeyRegistration: { ...pending, submittedAt: undefined },
  }));
}

function getPreparationFailureReason(error: unknown) {
  switch (error instanceof Error && error.message) {
    case ApiReserveKeyError.UnsupportedVersion:
      return RESERVE_KEY_UNSUPPORTED_VERSION;
    case ApiReserveKeyError.Mismatch:
      return '$qp_mismatch';
    case ApiReserveKeyError.LookupFailed:
      return errorCodeToMessage(ApiCommonError.ServerError);
    default:
      return errorCodeToMessage(ApiCommonError.Unexpected);
  }
}

function getRefusalText(error: string) {
  const text = errorCodeToMessage(error);
  // An SDK or transport message never reaches the screen
  return text === error ? errorCodeToMessage(ApiCommonError.Unexpected) : text;
}

async function lookupReserveKeyPublication(accountId: string, isAwaitedByUser: boolean) {
  const saved = selectAccountSettings(getGlobal(), accountId)?.reserveKeyRegistration;
  if (!saved) {
    if (isAwaitedByUser) logDebugError('lookupReserveKeyPublication', 'The prepared record was not saved');
    return undefined;
  }

  const found = isAwaitedByUser
    ? await callApiWithThrow('findReserveKeyPublication', accountId, saved.bodyHash, true).catch((err: unknown) => {
      if (err instanceof Error && Object.values<string>(ApiReserveKeyError).includes(err.message)) throw err;
      return undefined;
    })
    : await callApi('findReserveKeyPublication', accountId, saved.bodyHash, false);
  if (found) {
    const global = getGlobal();
    const next = rememberPublication(global, accountId, found, isAwaitedByUser ? saved.bodyHash : undefined);
    if (next === global) {
      const current = selectAccountSettings(global, accountId)?.reserveKeyRegistration;
      const isConfirmed = current?.address === found.address
        && current.bodyHash === found.bodyHash && current.txHash === found.txHash;
      return isConfirmed ? found : undefined;
    }
    mfaRequestByAccountId.delete(accountId);
    setGlobal(next);
    // A record covers every wallet of its key, so each earlier answer is asked again, keeping it shown meanwhile
    recordEpoch++;
    getActions().checkReserveKeySupport();
  }

  return found;
}

function rememberPublication(
  global: GlobalState, accountId: string, publication: ReserveKeyPublication, preparedBodyHash?: string,
) {
  if (selectReserveKeyWallet(global, accountId)?.address !== publication.address) return global;

  const previous = selectAccountSettings(global, accountId)?.reserveKeyRegistration;
  const isSameWallet = previous?.address === publication.address;
  const isSameDraft = isSameWallet && previous.bodyHash === publication.bodyHash;
  if (isSameWallet && previous.txHash) return global;
  if (publication.txHash) {
    // Only the final check of this unsent draft can substitute a verified legacy record.
    if (!isSameWallet || previous.bodyHash !== (preparedBodyHash ?? publication.bodyHash)) return global;
    if (!isSameDraft && previous.submittedAt !== undefined) return global;
  } else if (isSameDraft) {
    return global;
  }

  // The chain answer carries no time, so the moment of sending stays as the date the record was added
  const submittedAt = isSameDraft ? previous.submittedAt : undefined;
  return updateAccountSettings(global, accountId, {
    reserveKeyRegistration: submittedAt ? { ...publication, submittedAt } : publication,
  });
}

function startPublicationPolling(accountId: string) {
  if (pollGenerations.get(accountId) === apiGeneration) return;

  pollGenerations.set(accountId, apiGeneration);
  schedulePublicationPoll(accountId, apiGeneration, POLL_DELAY);
}

function schedulePublicationPoll(accountId: string, generation: number, delay: number) {
  window.setTimeout(async () => {
    if (pollGenerations.get(accountId) !== generation) return;

    const isAwaited = await pollPublication(accountId);
    if (pollGenerations.get(accountId) !== generation) return;

    if (isAwaited) {
      schedulePublicationPoll(accountId, generation, Math.min(delay * 2, POLL_MAX_DELAY));
    } else {
      pollGenerations.delete(accountId);
    }
  }, delay);
}

/** Returns whether the record is still awaited */
async function pollPublication(accountId: string) {
  if (!selectPendingPublication(getGlobal(), accountId)) return false;

  const found = await lookupReserveKeyPublication(accountId, false);
  const global = getGlobal();
  const pending = selectPendingPublication(global, accountId);
  if (found || !pending) return false;

  // A transfer still queued in the SDK has not started its lifetime yet
  if (found === false && Date.now() - pending.submittedAt! > SUBMISSION_LIFETIME && !sendingAccountIds.has(accountId)) {
    mfaRequestByAccountId.delete(accountId);
    setGlobal(updateAccountSettings(global, accountId, {
      reserveKeyRegistration: { ...pending, submittedAt: undefined },
    }));
    if (global.currentAccountId === accountId) getActions().showToast({ message: getTranslation('$qp_expired') });
    return false;
  }

  return true;
}

/**
 * Asks whether any wallet of this key has a record, which a restored wallet can have already. The invitation waits
 * for the answer, as on iOS and Android, and a record found only closes it.
 */
async function lookUpReserveKeyRecord(accountId: string, address: string) {
  if (!getIsRecordLookupNeeded(getGlobal(), accountId, address)) return;

  const requestKey = `${accountId}:${address}`;
  const generation = apiGeneration;
  const epoch = recordEpoch;
  if (recordRetryTimers.has(requestKey) || recordRequestGenerations.get(requestKey) === generation) return;
  recordRequestGenerations.set(requestKey, generation);
  const hasRecord = await callApi('hasReserveKeyRecord', accountId);
  if (recordRequestGenerations.get(requestKey) !== generation) return;
  recordRequestGenerations.delete(requestKey);

  const global = getGlobal();
  if (selectReserveKeyWallet(global, accountId)?.address !== address) return;
  // An answer that began before a record was confirmed may have missed it
  if (epoch !== recordEpoch) {
    if (global.currentAccountId === accountId) void lookUpReserveKeyRecord(accountId, address);
    return;
  }
  if (hasRecord === undefined) {
    recordRetryTimers.set(requestKey, window.setTimeout(() => {
      recordRetryTimers.delete(requestKey);
      if (getGlobal().currentAccountId === accountId) void lookUpReserveKeyRecord(accountId, address);
    }, RECORD_LOOKUP_RETRY_DELAY));
    return;
  }

  setGlobal(updateAccountState(global, accountId, { reserveKeyRecord: { address, hasRecord, epoch } }));
  if (hasRecord) getActions().dismissHomeBanner({ accountId, id: RESERVE_KEY_BANNER_ID });
}

// A sent record can expire and a prepared one is never sent, so only a confirmed record skips the lookup
function getIsRecordLookupNeeded(global: GlobalState, accountId: string, address: string) {
  const record = selectAccountState(global, accountId)?.reserveKeyRecord;
  if (record?.address === address && record.epoch === recordEpoch) return false;

  const settings = selectAccountSettings(global, accountId);
  const publication = settings?.reserveKeyRegistration;
  if (publication?.address === address && publication.txHash) return false;
  return !settings?.dismissedHomeBannerIds?.includes(RESERVE_KEY_BANNER_ID);
}

function holdFlow(accountId: string) {
  updateOpenFlow(accountId, { isLocked: true });
  window.clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    if (selectOpenFlow(getGlobal(), accountId)?.isLocked) updateOpenFlow(accountId, { isLocked: undefined });
  }, SENDING_HOLD_DURATION);
}

function failFlow(accountId: string, runFlowId: number, error: string) {
  if (!getIsRunOpen(accountId, runFlowId)) return;

  updateOpenFlow(accountId, { state: ReserveKeyPublicationState.Initial, error, isLocked: undefined });
}

function endFlow() {
  flowId++;
  flowEnd.resolve();
  flowEnd = new Deferred();
  window.clearTimeout(estimateTimer);
}

function raceFlowEnd<T>(promise: Promise<T>) {
  return Promise.race([promise, flowEnd.promise.then(() => undefined)]);
}

function getIsRunOpen(accountId: string, runFlowId: number) {
  return runFlowId === flowId && Boolean(selectOpenFlow(getGlobal(), accountId));
}

function updateOpenFlow(accountId: string, update: Partial<Flow>) {
  const global = getGlobal();
  if (selectOpenFlow(global, accountId)) setGlobal(updateFlow(global, update));
}

function updateFlow(global: GlobalState, update: Partial<Flow>): GlobalState {
  return { ...global, currentReserveKeyPublication: { ...global.currentReserveKeyPublication!, ...update } };
}

function selectOpenFlow(global: GlobalState, accountId: string) {
  const flow = global.currentReserveKeyPublication;
  return flow?.accountId === accountId && global.currentAccountId === accountId ? flow : undefined;
}

function selectReserveKeyWallet(global: GlobalState, accountId: string) {
  return selectAccount(global, accountId)?.byChain[getReserveKeyChain()];
}

// A record waiting for the network or already on it is never sent a second time
function selectHasPublicationStarted(global: GlobalState, accountId: string) {
  const publication = selectAccountSettings(global, accountId)?.reserveKeyRegistration;
  return Boolean(publication?.submittedAt || publication?.txHash);
}

function selectPendingPublication(global: GlobalState, accountId: string) {
  const publication = selectAccount(global, accountId)
    && selectAccountSettings(global, accountId)?.reserveKeyRegistration;
  return publication && publication.submittedAt && !publication.txHash ? publication : undefined;
}
