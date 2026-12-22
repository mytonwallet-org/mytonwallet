import type { GlobalState } from '../../types';
import { MintCardState } from '../../types';

import { TEST_CARD_RESERVE_ADDRESS, TONCOIN } from '../../../config';
import { getAccentColorIndexFromNft } from '../../../util/accentColor';
import { buildMintCardPayment } from '../../../util/mintCardPayment';
import { callApi } from '../../../api';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  startMintCardConfirmation,
  updateAccountSettings,
  updateCurrentAccountSettings,
  updateMintCards,
} from '../../reducers';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectCurrentNetwork,
  selectTestCardReturnExpiry,
} from '../../selectors';

addActionHandler('returnTestCard', (global, actions, { nft }) => {
  if (!selectTestCardReturnExpiry(global, nft)) return;

  actions.startTransfer({
    tokenId: TONCOIN.tokenId,
    nfts: [nft],
    testCardReturnAddress: nft.address,
    toAddress: TEST_CARD_RESERVE_ADDRESS,
    isTransferReadonly: true,
    shouldRequireFreshAuth: true,
  });
});

addActionHandler('openMintCardModal', (global): GlobalState => {
  void callApi('pollAccountConfig');
  return updateMintCards(global, { state: MintCardState.Initial });
});

addActionHandler('closeMintCardModal', (global): GlobalState => {
  return { ...global, currentMintCard: undefined };
});

addActionHandler('startCardMinting', (global, action, { type, tokenId, amount }): GlobalState | undefined => {
  const cardInfo = selectCurrentAccountState(global)?.config?.cardsInfo?.[type];
  const payment = cardInfo && buildMintCardPayment(cardInfo, selectCurrentNetwork(global), global.tokenInfo.byTokenId);
  if (!payment || payment.tokenId !== tokenId || payment.amount !== amount || !cardInfo?.notMinted) return undefined;

  return startMintCardConfirmation(global, type, payment);
});

addActionHandler('cancelMintCardConfirmation', (global): GlobalState => {
  return updateMintCards(global, {
    state: MintCardState.Initial,
    initialType: global.currentMintCard?.type,
    error: undefined,
  });
});

addActionHandler('clearMintCardError', (global): GlobalState => {
  return updateMintCards(global, { error: undefined });
});

addActionHandler('setCardBackgroundNft', (global, actions, { nft, accountId }) => {
  global = updateAccountSettings(global, accountId ?? selectCurrentAccountId(global)!, { cardBackgroundNft: nft });
  setGlobal(global);
});

addActionHandler('clearCardBackgroundNft', (global) => {
  global = updateCurrentAccountSettings(global, { cardBackgroundNft: undefined });
  setGlobal(global);
});

addActionHandler('installAccentColorFromNft', async (global, actions, { nft, accountId }) => {
  const accentColorIndex = await getAccentColorIndexFromNft(nft);

  global = getGlobal();
  global = updateAccountSettings(
    global,
    accountId ?? selectCurrentAccountId(global)!,
    { accentColorNft: nft, accentColorIndex },
  );
  setGlobal(global);
});

addActionHandler('clearAccentColorFromNft', (global) => {
  return updateCurrentAccountSettings(global, {
    accentColorNft: undefined,
    accentColorIndex: undefined,
  });
});
