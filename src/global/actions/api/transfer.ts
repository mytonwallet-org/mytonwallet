import type {
  ApiChain,
  ApiCheckTransactionDraftResult,
  ApiNft,
  ApiSubmitTransferOptions,
  ApiTransferPayload,
} from '../../../api/types';
import type { GlobalState } from '../../types';
import { ApiCommonError } from '../../../api/types';
import { ApiTransactionDraftError } from '../../../api/types';
import { ScamWarningType, TransferState } from '../../types';

import { DEFAULT_CHAIN, NFT_BATCH_SIZE, TONCOIN } from '../../../config';
import { bigintDivideToNumber } from '../../../util/bigint';
import { getDoesUsePinPad } from '../../../util/biometrics';
import { getChainConfig } from '../../../util/chain';
import { getDieselTokenAmount, isBalanceSufficientForTransfer } from '../../../util/fee/transferFee';
import { split } from '../../../util/iteratees';
import { shouldShowDomainScamWarning, shouldShowSeedPhraseScamWarning } from '../../../util/scamDetection';
import { getChainBySlug } from '../../../util/tokens';
import { callApi } from '../../../api';
import { withEnclaveSessionRelease } from '../../helpers/enclave';
import { isToAddressError } from '../../helpers/errors';
import { handleTransferResult, isErrorTransferResult, prepareTransfer } from '../../helpers/transfer';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  clearCurrentTransfer,
  clearIsPinAccepted,
  preserveMaxTransferAmount,
  updateAccountState,
  updateCurrentTransfer,
  updateCurrentTransferByCheckResult,
  updateCurrentTransferLoading,
} from '../../reducers';
import {
  selectAccountState,
  selectAccountTokenBySlug,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountTokenBalance,
  selectCurrentAccountTokens,
  selectCurrentNetwork,
  selectIsHardwareAccount,
  selectToken,
} from '../../selectors';
import { getIsAccountSwitchCurrent, switchAccount } from './auth';

// The token and NFT fee checks share `isLoading`, so only the newest check may clear it
let activeFeeRequestId = 0;

addActionHandler('reviewReserveKeyTransfer', (global, actions, { accountId, address, amount, boc, explainedFee }) => {
  if (selectCurrentAccountId(global) !== accountId || selectCurrentAccount(global)?.byChain.ton?.address !== address) {
    return;
  }
  return updateCurrentTransfer(clearCurrentTransfer(global), {
    state: TransferState.Confirm,
    lockedSenderId: accountId,
    tokenSlug: TONCOIN.slug,
    toAddress: address,
    resolvedAddress: address,
    amount,
    binPayload: boc,
    explainedFee,
    shouldRequireFreshAuth: true,
  });
});

addActionHandler('switchTransferAccount', async (global, actions, { accountId }) => {
  if (global.currentTransfer.lockedSenderId || accountId === selectCurrentAccountId(global)) {
    return;
  }

  // `switchAccount` clears `currentTransfer`, so snapshot the user-entered draft and re-apply it afterwards
  const {
    toAddress,
    resolvedAddress,
    toAddressName,
    amount,
    comment,
    shouldEncrypt,
    tokenSlug,
    binPayload,
    stateInit,
    isMemoRequired,
  } = global.currentTransfer;

  const switchId = await switchAccount(global, accountId);
  if (!getIsAccountSwitchCurrent(switchId)) return;

  global = getGlobal();
  setGlobal(updateCurrentTransfer(global, {
    state: TransferState.Initial,
    toAddress,
    resolvedAddress,
    toAddressName,
    amount,
    comment,
    shouldEncrypt,
    tokenSlug,
    binPayload,
    stateInit,
    isMemoRequired,
  }));
});

addActionHandler('submitTransferInitial', async (global, actions, payload) => {
  const {
    tokenSlug,
    toAddress,
    amount,
    comment,
    shouldEncrypt,
    nfts,
    isGasless,
    stateInit,
    isGaslessWithStars,
    binPayload,
    isNftBurn,
  } = payload;

  const currentAccountId = selectCurrentAccountId(global)!;
  const isNftTransfer = Boolean(nfts?.length);

  setGlobal(updateCurrentTransferLoading(global, true));

  let result: ApiCheckTransactionDraftResult | undefined;

  if (isNftTransfer) {
    const chain = nfts?.[0]?.chain || DEFAULT_CHAIN;

    result = await callApi('checkNftTransferDraft', chain, {
      accountId: currentAccountId,
      nfts,
      toAddress,
      comment,
      isNftBurn,
    });
  } else {
    const { tokenAddress, chain } = selectToken(global, tokenSlug);
    result = await callApi('checkTransactionDraft', chain, {
      accountId: currentAccountId,
      tokenAddress,
      toAddress,
      amount,
      payload: getTransferPayload(chain, binPayload, comment, shouldEncrypt),
      stateInit,
      allowGasless: true,
    });
  }

  global = getGlobal();
  global = updateCurrentTransferLoading(global, false);

  if (result) {
    global = updateCurrentTransferByCheckResult(global, result);
  }

  if (!result || 'error' in result) {
    setGlobal(global);

    if (result?.error === ApiTransactionDraftError.InsufficientBalance && !isNftTransfer) {
      actions.showDialog({ message: 'The network fee has slightly changed, try sending again.' });
    } else {
      actions.showError({ error: result?.error });
    }

    return;
  }

  setGlobal(updateCurrentTransfer(global, {
    state: TransferState.Confirm,
    error: undefined,
    toAddress,
    resolvedAddress: result.resolvedAddress,
    amount,
    comment,
    shouldEncrypt,
    tokenSlug,
    isToNewAddress: result.isToAddressNew,
    isGasless,
    isGaslessWithStars,
    isNftBurn,
  }));
});

addActionHandler('fetchTransferFee', async (global, actions, payload) => {
  const requestId = ++activeFeeRequestId;
  global = updateCurrentTransfer(global, { isLoading: true, error: undefined });
  setGlobal(global);

  const {
    tokenSlug, toAddress, amount, comment, shouldEncrypt, binPayload, stateInit,
  } = payload;

  const { tokenAddress, chain } = selectToken(global, tokenSlug);
  const accountId = selectCurrentAccountId(global)!;

  const result = await callApi('checkTransactionDraft', chain, {
    accountId,
    toAddress,
    amount,
    payload: getTransferPayload(chain, binPayload, comment, shouldEncrypt),
    tokenAddress,
    stateInit,
    allowGasless: true,
  });

  global = getGlobal();
  if (requestId !== activeFeeRequestId) {
    return;
  }

  global = updateCurrentTransfer(global, { isLoading: false });
  const { currentTransfer } = global;
  // The user has changed the transfer before the result arrived
  if (
    hasCurrentTokenChanged(global, tokenSlug)
    || currentTransfer.amount !== amount
    || currentTransfer.toAddress !== toAddress
    // The form passes an empty comment when the transfer has none
    || (currentTransfer.comment ?? '') !== (comment ?? '')
    || currentTransfer.shouldEncrypt !== shouldEncrypt
    || currentTransfer.binPayload !== binPayload
    || currentTransfer.stateInit !== stateInit
  ) {
    setGlobal(global);
    return;
  }

  if (result) {
    global = updateCurrentTransferByCheckResult(global, result);
  }
  setGlobal(global);

  if (
    result?.error
    && result.error !== ApiTransactionDraftError.InsufficientBalance
    // The form shows address errors on its submit button
    && !isToAddressError(result.error)
  ) {
    actions.showError({ error: result.error });
  }

  if (result?.error === ApiTransactionDraftError.InsufficientBalance) {
    const currentAccount = selectCurrentAccount(global)!;
    const accountTokens = selectCurrentAccountTokens(global)!;
    const { chain } = selectToken(global, tokenSlug);

    if (shouldShowSeedPhraseScamWarning(currentAccount, accountTokens, chain)) {
      global = getGlobal();
      global = updateCurrentTransfer(global, { scamWarningType: ScamWarningType.SeedPhrase });
      setGlobal(global);
    }
  }

  if (result?.error !== ApiCommonError.DomainNotResolved && shouldShowDomainScamWarning(toAddress)) {
    global = getGlobal();
    global = updateCurrentTransfer(global, { scamWarningType: ScamWarningType.DomainLike });
    setGlobal(global);
  }
});

addActionHandler('fetchNftFee', async (global, actions, payload) => {
  const { toAddress, nfts, comment } = payload;

  const requestId = ++activeFeeRequestId;
  global = updateCurrentTransfer(global, { isLoading: true, error: undefined });
  setGlobal(global);

  const chain = nfts?.[0]?.chain || DEFAULT_CHAIN;

  const result = await callApi('checkNftTransferDraft', chain, {
    accountId: selectCurrentAccountId(global)!,
    nfts,
    toAddress,
    comment: getNftTransferComment(chain, comment),
  });

  global = getGlobal();
  if (requestId !== activeFeeRequestId) {
    return;
  }

  global = updateCurrentTransfer(global, { isLoading: false });
  // The user has switched to a token transfer, selected other collectibles or entered a new address
  // before the result arrived
  if (
    !global.currentTransfer.nfts?.length
    || !isSameNftSelection(global.currentTransfer.nfts, nfts)
    || global.currentTransfer.toAddress !== toAddress
  ) {
    setGlobal(global);
    return;
  }

  if (result) {
    global = updateCurrentTransferByCheckResult(global, result);
  }
  if (shouldShowDomainScamWarning(toAddress)) {
    global = updateCurrentTransfer(global, { scamWarningType: ScamWarningType.DomainLike });
  }
  setGlobal(global);

  if (result?.error === ApiTransactionDraftError.InsufficientBalance) {
    const { tokenSlug, nfts: currentNfts, explainedFee, diesel } = global.currentTransfer;
    const nftNativeTokenSlug = getChainConfig(currentNfts![0].chain).nativeToken.slug;
    const nativeTokenSlug = getChainConfig(getChainBySlug(tokenSlug)).nativeToken.slug;
    const isEnoughBalance = isBalanceSufficientForTransfer({
      tokenBalance: selectAccountTokenBySlug(global, nftNativeTokenSlug)?.amount,
      nativeTokenBalance: selectCurrentAccountTokenBalance(global, nativeTokenSlug),
      transferAmount: 0n,
      fullFee: explainedFee?.fullFee?.terms,
      canTransferFullBalance: explainedFee?.canTransferFullBalance ?? false,
    });

    if (isEnoughBalance === false && diesel?.status !== 'not-authorized' && diesel?.status !== 'pending-previous') {
      return;
    }
  }

  // The form shows address errors on its submit button
  if (result?.error && !isToAddressError(result.error)) {
    actions.showError({ error: result.error });
  }
});

addActionHandler('submitTransfer', withEnclaveSessionRelease(async (global, actions, payload) => {
  const { lockedSenderId } = global.currentTransfer;
  if (lockedSenderId && lockedSenderId !== selectCurrentAccountId(global)) return;
  const enclaveToken = payload?.enclaveToken;
  const {
    resolvedAddress,
    comment,
    amount,
    promiseId,
    tokenSlug,
    shouldEncrypt,
    binPayload,
    nfts,
    isGasless,
    diesel,
    stateInit,
    isGaslessWithStars,
    isNftBurn,
  } = global.currentTransfer;

  if (!prepareTransfer(TransferState.ConfirmHardware, updateCurrentTransfer)) {
    return;
  }

  // This is a part of the legacy dapp transaction mechanism. See `promiseId` in `src/global/types.ts` for more details.
  if (promiseId) {
    await callApi('confirmDappRequest', promiseId, enclaveToken);
    return;
  }

  global = getGlobal();

  if (lockedSenderId && lockedSenderId !== selectCurrentAccountId(global)) return;
  const { explainedFee } = global.currentTransfer;
  const fullNativeFee = explainedFee?.fullFee?.nativeSum;
  const realNativeFee = explainedFee?.realFee?.nativeSum;

  let result: { activityId?: string; mfaRequestHash?: string }
    | { activityIds: string[] } | { error: string } | undefined;

  if (nfts?.length) {
    const chain = nfts?.[0]?.chain || DEFAULT_CHAIN;
    const chunks = !selectIsHardwareAccount(global) && getChainConfig(chain).canSubmitMultipleNftTransactions
      ? [nfts]
      : split(nfts, selectIsHardwareAccount(global) ? 1 : NFT_BATCH_SIZE);

    for (const chunk of chunks) {
      const batchResult = await callApi(
        'submitNftTransfers',
        chain,
        selectCurrentAccountId(global)!,
        enclaveToken,
        chunk,
        resolvedAddress!,
        getNftTransferComment(chain, comment),
        realNativeFee && bigintDivideToNumber(realNativeFee, nfts.length / chunk.length),
        isNftBurn,
      );

      if (batchResult && 'activityIds' in batchResult) {
        global = getGlobal();
        global = updateCurrentTransfer(global, {
          sentNftsCount: (global.currentTransfer.sentNftsCount || 0) + batchResult.activityIds.length,
        });
        setGlobal(global);
      }
      // TODO - process all responses from the API
      result = batchResult;

      if (!batchResult || 'error' in batchResult || 'mfaRequestHash' in batchResult) {
        break;
      }
    }
  } else {
    const { tokenAddress, chain } = selectToken(global, tokenSlug);

    const options: ApiSubmitTransferOptions = {
      accountId: selectCurrentAccountId(global)!,
      enclaveToken,
      toAddress: resolvedAddress!,
      amount: amount!,
      payload: getTransferPayload(chain, binPayload, comment, shouldEncrypt),
      tokenAddress,
      fee: fullNativeFee,
      realFee: realNativeFee,
      isGasless,
      dieselAmount: diesel && getDieselTokenAmount(diesel),
      stateInit,
      isGaslessWithStars,
      noFeeCheck: !lockedSenderId,
      gaslessTransaction: diesel?.transaction,
    };

    result = await callApi('submitTransfer', chain, options);
  }

  if (!handleTransferResult(result, updateCurrentTransfer)) {
    if (nfts?.length && getGlobal().currentTransfer.sentNftsCount) {
      setGlobal(updateCurrentTransfer(getGlobal(), { state: TransferState.Complete }));
    }
    return;
  }

  setGlobal(updateCurrentTransfer(getGlobal(), {
    state: ('mfaRequestHash' in result) ? TransferState.ConfirmMfa : TransferState.Complete,
    txId: ('activityIds' in result && result.activityIds[0])
      || ('activityId' in result && result.activityId)
      || undefined,
    mfaRequestHash: ('mfaRequestHash' in result && result.mfaRequestHash) || undefined,
  }));

  actions.fetchTransferDieselState({ tokenSlug });
}));

addActionHandler('cancelTransfer', (global, actions, { shouldReset } = {}) => {
  const { promiseId, tokenSlug } = global.currentTransfer;

  if (shouldReset) {
    if (promiseId) {
      void callApi('cancelDappRequest', promiseId, 'Canceled by the user');
    }

    global = clearCurrentTransfer(global);
    global = updateCurrentTransfer(global, { tokenSlug });

    setGlobal(global);
    return;
  }

  if (getDoesUsePinPad()) {
    global = clearIsPinAccepted(global);
  }
  global = updateCurrentTransfer(global, { state: TransferState.None });
  setGlobal(global);
});

addActionHandler('fetchTransferDieselState', async (global, actions, { tokenSlug }) => {
  const { tokenAddress, chain } = selectToken(global, tokenSlug);
  if (!tokenAddress || chain !== 'ton') return;

  const diesel = await callApi('fetchEstimateDiesel', selectCurrentAccountId(global)!, chain, tokenAddress);
  if (!diesel) return;

  global = getGlobal();
  if (hasCurrentTokenChanged(global, tokenSlug)) {
    return;
  }

  const currentAccountId = selectCurrentAccountId(global)!;
  const accountState = selectAccountState(global, currentAccountId);
  global = preserveMaxTransferAmount(global, updateCurrentTransfer(global, { diesel }));
  if (accountState?.isDieselAuthorizationStarted && diesel.status !== 'not-authorized') {
    global = updateAccountState(global, currentAccountId, { isDieselAuthorizationStarted: undefined });
  }
  setGlobal(global);
});

addActionHandler('checkTransferAddress', async (global, actions, { address, chain }) => {
  if (!address || !chain) {
    global = updateCurrentTransfer(global, { toAddressName: undefined, resolvedAddress: undefined });
    setGlobal(global);

    return;
  }

  const network = selectCurrentNetwork(global);
  const result = await callApi('getAddressInfo', chain, network, address);

  global = getGlobal();
  if (isErrorTransferResult(result)) {
    global = updateCurrentTransfer(global, { toAddressName: undefined, resolvedAddress: undefined });
  } else {
    global = updateCurrentTransfer(global, {
      toAddressName: result.addressName,
      resolvedAddress: result.resolvedAddress,
    });
  }
  setGlobal(global);
});

addActionHandler('updateMfaRequestStatus', async (global) => {
  const hash = global.currentTransfer.mfaRequestHash;
  if (!hash) return;

  const result = await callApi('fetchMfaRequest', hash);

  if (result?.isConfirmed) {
    global = getGlobal();
    global = updateCurrentTransfer(global, { state: TransferState.Complete });
    setGlobal(global);
  }
});

function getTransferPayload(
  chain: ApiChain,
  binPayload?: string,
  comment?: string,
  shouldEncryptComment?: boolean,
): ApiTransferPayload | undefined {
  if (!getChainConfig(chain).isTransferPayloadSupported) {
    return undefined;
  }

  if (binPayload) return { type: 'base64', data: binPayload };
  if (comment) return { type: 'comment', text: comment, shouldEncrypt: shouldEncryptComment };
  return undefined;
}

function getNftTransferComment(chain: ApiChain, comment?: string) {
  return getChainConfig(chain).isTransferPayloadSupported ? comment : undefined;
}

/** For cases when the user switches the token before the API result arrives */
function hasCurrentTokenChanged(currentGlobal: GlobalState, oldSlug: string) {
  const { tokenSlug, nfts } = currentGlobal.currentTransfer;
  return oldSlug !== tokenSlug || nfts?.length;
}

function isSameNftSelection(currentNfts: ApiNft[], requestedNfts: ApiNft[]) {
  return currentNfts.length === requestedNfts.length && currentNfts.every((nft, i) => (
    nft.address === requestedNfts[i].address && nft.chain === requestedNfts[i].chain
  ));
}
