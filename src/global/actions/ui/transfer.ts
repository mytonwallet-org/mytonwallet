import { TransferState } from '../../types';

import { fromDecimal, toDecimal } from '../../../util/decimals';
import { getChainByTokenId } from '../../../util/tokens';
import { cancelInvalidTestCardReturn } from '../../helpers/transfer';
import { addActionHandler, setGlobal } from '../../index';
import { clearCurrentTransfer, resetHardware, setCurrentTransferAddress, updateCurrentTransfer } from '../../reducers';
import { selectEnclaveToken, selectIsEnclaveSessionValid, selectIsHardwareAccount } from '../../selectors';

addActionHandler('startTransfer', (global, actions, payload) => {
  const { isOfframp, shouldRequireFreshAuth, ...rest } = payload ?? {};

  if (payload?.testCardReturnAddress || global.currentTransfer.testCardReturnAddress) {
    global = clearCurrentTransfer(global);
  }

  const nftTokenId = Symbol('nft');
  const previousFeeTokenId = global.currentTransfer.nfts?.length ? nftTokenId : global.currentTransfer.tokenId;
  const nextFeeTokenId = payload?.nfts?.length ? nftTokenId : payload?.tokenId;
  const shouldClearFee = nextFeeTokenId && nextFeeTokenId !== previousFeeTokenId;

  setGlobal(updateCurrentTransfer(global, {
    state: TransferState.Initial,
    error: undefined,
    toAddressError: undefined,
    ...(shouldClearFee ? { explainedFee: undefined, diesel: undefined } : {}),
    ...rest,
    isOfframp,
    shouldRequireFreshAuth,
  }));

  // For offramp mode, automatically submit to calculate fee and go to Confirm screen
  if (isOfframp && payload?.tokenId && payload?.amount && payload?.toAddress) {
    actions.submitTransferInitial({
      tokenId: payload.tokenId,
      amount: payload.amount,
      toAddress: payload.toAddress,
      comment: payload.comment,
    });
  }
});

addActionHandler('changeTransferToken', (global, actions, { tokenId, withResetAmount }) => {
  const { amount, tokenId: currentTokenId, nfts } = global.currentTransfer;
  if (!nfts?.length && tokenId === currentTokenId && !withResetAmount) {
    return;
  }

  const currentToken = currentTokenId ? global.tokenInfo.byTokenId[currentTokenId] : undefined;
  const newToken = global.tokenInfo.byTokenId[tokenId];

  if (withResetAmount) {
    global = updateCurrentTransfer(global, { amount: undefined });
  } else if (amount && currentToken?.decimals !== newToken?.decimals) {
    global = updateCurrentTransfer(global, {
      amount: fromDecimal(toDecimal(amount, currentToken?.decimals), newToken?.decimals),
    });
  }

  setGlobal(updateCurrentTransfer(global, {
    tokenId,
    explainedFee: undefined,
    diesel: undefined,
    toAddressError: undefined,
    nfts: undefined,
  }));
});

addActionHandler('setTransferScreen', (global, actions, payload) => {
  const { state } = payload;

  return updateCurrentTransfer(global, { state });
});

addActionHandler('setTransferAmount', (global, actions, { amount }) => {
  return updateCurrentTransfer(global, { amount });
});

addActionHandler('setTransferToAddress', (global, actions, { toAddress }) => {
  return setCurrentTransferAddress(global, toAddress);
});

addActionHandler('setTransferComment', (global, actions, { comment }) => {
  return updateCurrentTransfer(global, { comment });
});

addActionHandler('setTransferShouldEncrypt', (global, actions, { shouldEncrypt }) => {
  return updateCurrentTransfer(global, { shouldEncrypt });
});

addActionHandler('submitTransferConfirm', (global, actions) => {
  if (cancelInvalidTestCardReturn(global, actions)) return;

  const { tokenId } = global.currentTransfer;
  const chain = getChainByTokenId(tokenId);

  if (selectIsHardwareAccount(global)) {
    global = resetHardware(global, chain);
    global = updateCurrentTransfer(global, { state: TransferState.ConnectHardware });
  } else if (selectIsEnclaveSessionValid(global) && !global.currentTransfer.shouldRequireFreshAuth) {
    global = updateCurrentTransfer(global, { isLoading: true });
    actions.submitTransfer({ enclaveToken: selectEnclaveToken(global) });
  } else {
    global = updateCurrentTransfer(global, { state: TransferState.Password });
  }

  return global;
});

addActionHandler('clearTransferError', (global) => {
  setGlobal(updateCurrentTransfer(global, { error: undefined }));
});

addActionHandler('dismissTransferScamWarning', (global) => {
  global = updateCurrentTransfer(global, { scamWarningType: undefined });
  setGlobal(global);
});

addActionHandler('showTransferScamWarning', (global, actions, { type }) => {
  global = updateCurrentTransfer(global, { scamWarningType: type });
  setGlobal(global);
});
