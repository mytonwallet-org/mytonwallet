import type { AccountSettings, GlobalState } from '../../types';
import { type ApiSubmitTransferOptions, ApiTransactionDraftError, ApiTransactionError } from '../../../api/types';
import { MintCardState } from '../../types';

import { DEFAULT_CHAIN, MINT_CARD_ADDRESS, MINT_CARD_COMMENT, TONCOIN } from '../../../config';
import { toDecimal } from '../../../util/decimals';
import { getDieselTokenAmount, isDieselAvailable } from '../../../util/fee/transferFee';
import { getTranslation } from '../../../util/langProvider';
import { buildMintCardPayment } from '../../../util/mintCardPayment';
import { debounce } from '../../../util/schedulers';
import { callApi } from '../../../api';
import { withEnclaveSessionRelease } from '../../helpers/enclave';
import {
  getCardMintPriorResultIds,
  installCard,
  resolveCardMintFromHistory,
} from '../../helpers/mintCard';
import { handleTransferResult, prepareTransfer } from '../../helpers/transfer';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import {
  startMintCardConfirmation,
  updateAccountSettings,
  updateAccountState,
  updateMintCards,
} from '../../reducers';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectCurrentNetwork,
  selectIsHardwareAccount,
} from '../../selectors';

const CHECK_OWNERSHIP_DEBOUNCE_MS = 3000;

addActionHandler('submitMintCard', withEnclaveSessionRelease(async (global, actions, payload) => {
  const { enclaveToken } = payload ?? {};
  const accountId = selectCurrentAccountId(global)!;
  const payment = global.currentMintCard?.payment;
  if (!payment || !global.currentMintCard?.type || global.currentMintCard.isLoading) return;

  if (!prepareTransfer(MintCardState.ConfirmHardware, updateMintCards)) {
    return;
  }

  const options = createTransferOptions(getGlobal(), enclaveToken);
  // Taken before sending, so that the minted card can never look older than the payment for it
  const submittedAt = Date.now();
  // Before sending, so that a card or refund arriving while the payment is sent is not taken for an earlier one
  const priorResultIds = getCardMintPriorResultIds(getGlobal(), accountId);
  const result = await callApi('submitTransfer', 'ton', options);
  // After a switch, a close or another mint started during the transfer, the mint stays with its account and the modal
  // shown now is left alone
  global = getGlobal();
  const isStale = global.currentMintCard?.payment !== payment || selectCurrentAccountId(global) !== accountId;

  if (!handleTransferResult(result, isStale ? (state: GlobalState) => state : updateMintCards)) {
    if (result?.error === ApiTransactionError.MintCardQuoteExpired) {
      global = getGlobal();
      if (global.currentMintCard?.payment === payment && selectCurrentAccountId(global) === accountId) {
        setGlobal(updateMintCards(global, { state: MintCardState.Initial, payment: undefined, type: undefined }));
      }
    }
    return;
  }

  global = getGlobal();
  if (!isStale) global = { ...global, currentMintCard: undefined };
  // The second factor may decline it, and the mint modal has no screen that waits for the answer
  if ('mfaRequestHash' in result && result.mfaRequestHash) {
    setGlobal(global);
    return;
  }

  global = updateAccountState(global, accountId, {
    cardMintSubmittedAt: submittedAt,
    cardMintPriorResultIds: priorResultIds,
  });
  // The card or refund may have come while the payment was sent, with no mint waiting for it yet
  const historyMint = resolveCardMintFromHistory(global, accountId);
  setGlobal(historyMint.global);

  if (historyMint.cardToInstall) installCard(accountId, historyMint.cardToInstall);
  if (!isStale && historyMint.global.byAccountId[accountId]?.cardMintSubmittedAt !== undefined) {
    actions.showToast({ message: getTranslation('$mint_card_result').replaceAll('**', '') });
  }
}));

// The wallet holds the payment but too little TON for the network fee. Gasless lets it pay the fee in the payment token,
// when the backend allows it for this tier and the SDK finds it possible. A hardware wallet cannot sign a W5 gasless
// transfer, so it never goes this way.
// Identifies the latest gasless check, so an answer the user no longer waits for is dropped
let gaslessCheckId = 0;

addActionHandler('startGaslessCardMinting', async (global, actions, { type, tokenId, amount }) => {
  const accountId = selectCurrentAccountId(global)!;
  const config = selectCurrentAccountState(global)?.config;
  const cardInfo = config?.cardsInfo?.[type];
  // As in `startCardMinting`: a config may arrive between the button's render and the press
  if (!cardInfo?.notMinted) return;

  const payment = buildMintCardPayment(cardInfo, selectCurrentNetwork(global), global.tokenInfo.byTokenId);
  if (!payment?.tokenAddress || payment.tokenId !== tokenId || payment.amount !== amount) return;

  if (config?.isMintGaslessEnabled !== true || selectIsHardwareAccount(global)) {
    showInsufficientFee();
    return;
  }

  const checkId = ++gaslessCheckId;
  setGlobal(updateMintCards(global, { isLoading: true }));

  const result = await callApi('checkTransactionDraft', 'ton', {
    accountId,
    toAddress: MINT_CARD_ADDRESS,
    amount: payment.amount,
    tokenAddress: payment.tokenAddress,
    payload: { type: 'comment', text: MINT_CARD_COMMENT },
    allowGasless: true,
  });

  global = getGlobal();
  // The user closed the modal, or reopened it and pressed again or went on to a regular mint, while the draft was checked
  if (
    !global.currentMintCard?.isLoading
    || global.currentMintCard.state !== MintCardState.Initial
    || checkId !== gaslessCheckId
  ) return;

  global = updateMintCards(global, { isLoading: false });
  // The user switched the account while the draft was checked
  if (selectCurrentAccountId(global) !== accountId) {
    setGlobal(global);
    return;
  }

  // A config that came during the check may have sold the tier out or repriced it, and the button shows that now
  const currentCardInfo = selectCurrentAccountState(global)?.config?.cardsInfo?.[type];
  const currentPayment = currentCardInfo?.notMinted
    ? buildMintCardPayment(currentCardInfo, selectCurrentNetwork(global), global.tokenInfo.byTokenId)
    : undefined;
  if (currentPayment?.amount !== payment.amount || currentPayment.tokenAddress !== payment.tokenAddress) {
    setGlobal(global);
    return;
  }

  if (!result) {
    setGlobal(global);
    actions.showError({ error: undefined });
    return;
  }

  const { diesel, explainedFee, error } = result;

  if (diesel?.status === 'not-authorized') {
    setGlobal(global);
    actions.authorizeDiesel();
    return;
  }

  if (diesel?.status === 'pending-previous') {
    setGlobal(global);
    actions.showDialog({ title: 'Awaiting Previous Fee', message: '$mint_card_awaiting_previous_fee' });
    return;
  }

  if (!diesel || !isDieselAvailable(diesel) || !explainedFee?.isGasless) {
    // The button checks TON against a fixed estimate. The draft emulates the transfer, and may find the TON enough
    if (!error) {
      setGlobal(startMintCardConfirmation(global, type, payment));
      return;
    }

    setGlobal(global);
    if (error && error !== ApiTransactionDraftError.InsufficientBalance) {
      actions.showError({ error });
    } else {
      showInsufficientFee();
    }
    return;
  }

  // The payment token covers the card but not the card and its fee together
  if (error === ApiTransactionDraftError.InsufficientBalance) {
    setGlobal(global);
    const { decimals, symbol } = global.tokenInfo.byTokenId[payment.tokenId];
    // A fee in stars takes no token, so the token falls short of the card itself
    if (diesel.status === 'stars-fee') {
      actions.showDialog({
        title: 'Insufficient Balance',
        message: 'Please top up your %token% balance.',
        entities: { token: symbol },
      });
      return;
    }
    actions.showDialog({
      title: 'Insufficient Balance',
      message: '$mint_card_insufficient_for_gasless_fee',
      entities: { fee: `${toDecimal(getDieselTokenAmount(diesel), decimals)} ${symbol}` },
    });
    return;
  }

  setGlobal(startMintCardConfirmation(global, type, payment, { diesel, explainedFee }));
});

function showInsufficientFee() {
  getActions().showDialog({
    title: 'Insufficient Fee',
    message: 'Please top up your %token% balance.',
    entities: { token: TONCOIN.symbol },
  });
}

// Called when a card's mint countdown hits zero. Polls the account config once per start time, even if several
// card slides call it at once, and polls again after the modal is reopened
addActionHandler('checkMintStart', (global, actions, { startsAt }) => {
  // With the modal closed, saving `checkedMintStartsAt` would recreate `currentMintCard`, and the next opening
  // would find the start time already checked
  if (!global.currentMintCard || global.currentMintCard.checkedMintStartsAt === startsAt) return undefined;

  // The SDK waits a random delay first. The fresh config arrives as a regular `updateAccountConfig` update
  void callApi('pollAccountConfigAtMintStart');

  return updateMintCards(global, { checkedMintStartsAt: startsAt });
});

function createTransferOptions(globalState: GlobalState, enclaveToken?: string): ApiSubmitTransferOptions {
  const { currentAccountId, currentMintCard } = globalState;
  const { tokenAddress, amount } = currentMintCard!.payment!;
  const { diesel, explainedFee } = currentMintCard!;

  return {
    accountId: currentAccountId!,
    enclaveToken,
    mintCardType: currentMintCard!.type!,
    toAddress: MINT_CARD_ADDRESS,
    amount,
    ...(tokenAddress && { tokenAddress }),
    payload: { type: 'comment', text: MINT_CARD_COMMENT },
    ...(diesel && explainedFee && {
      fee: explainedFee.fullFee?.nativeSum,
      realFee: explainedFee.realFee?.nativeSum,
      isGasless: true,
      dieselAmount: getDieselTokenAmount(diesel),
      isGaslessWithStars: diesel.status === 'stars-fee',
      noFeeCheck: true,
    }),
  };
}

// Debounced to avoid API rate limits: NFT update events fire per-account, causing a burst of ownership checks
const accountIdsToCheckCardNftOwnership = new Set<string>();

const checkCardNftOwnershipDebounced = debounce(() => {
  const byAccountId = getGlobal().settings.byAccountId;

  accountIdsToCheckCardNftOwnership.forEach((accountId) => {
    const settings = byAccountId[accountId];
    if (settings) {
      void checkOwnershipForAccount(accountId, settings);
    }
  });

  accountIdsToCheckCardNftOwnership.clear();
}, CHECK_OWNERSHIP_DEBOUNCE_MS, false, true);

addActionHandler('checkCardNftOwnership', (global, actions, payload) => {
  const { accountId } = payload || {};

  if (accountId) {
    accountIdsToCheckCardNftOwnership.add(accountId);
  } else {
    Object.keys(global.settings.byAccountId).forEach((id) => accountIdsToCheckCardNftOwnership.add(id));
  }

  checkCardNftOwnershipDebounced();
});

async function checkOwnershipForAccount(accountId: string, settings: AccountSettings) {
  const cardBackgroundNftAddress = settings.cardBackgroundNft?.address;
  const accentColorNftAddress = settings.accentColorNft?.address;

  if (!cardBackgroundNftAddress && !accentColorNftAddress) return;

  const chain = settings.accentColorNft?.chain || DEFAULT_CHAIN;

  const [isCardBackgroundNftOwned, isAccentColorNftOwned] = await Promise.all([
    cardBackgroundNftAddress
      ? callApi('checkNftOwnership', chain, accountId, cardBackgroundNftAddress)
      : undefined,
    accentColorNftAddress && accentColorNftAddress !== cardBackgroundNftAddress
      ? callApi('checkNftOwnership', chain, accountId, accentColorNftAddress)
      : undefined,
  ]);

  let newGlobal = getGlobal();
  const newAccountSettings = newGlobal.settings.byAccountId[accountId];

  if (cardBackgroundNftAddress && isCardBackgroundNftOwned === false
    && newAccountSettings?.cardBackgroundNft?.address === cardBackgroundNftAddress) {
    newGlobal = updateAccountSettings(newGlobal, accountId, {
      cardBackgroundNft: undefined,
    });
  }

  if (accentColorNftAddress
    && newAccountSettings?.accentColorNft?.address === accentColorNftAddress
    && (
      (accentColorNftAddress === cardBackgroundNftAddress && isCardBackgroundNftOwned === false)
      || (accentColorNftAddress !== cardBackgroundNftAddress && isAccentColorNftOwned === false)
    )) {
    newGlobal = updateAccountSettings(newGlobal, accountId, {
      accentColorNft: undefined,
      accentColorIndex: undefined,
    });
  }

  setGlobal(newGlobal);
}
