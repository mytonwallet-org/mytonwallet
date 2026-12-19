import React, { memo, useEffect } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import { ANIMATION_LEVEL_MIN, MINT_CARD_PENDING_TIMEOUT_MS } from '../../config';
import { getIsCardMintPending } from '../../global/helpers/mintCard';
import { selectAccountState } from '../../global/selectors';
import { setCancellableTimeout } from '../../util/schedulers';

import useForceUpdate from '../../hooks/useForceUpdate';
import useLang from '../../hooks/useLang';
import useShowTransition from '../../hooks/useShowTransition';

import ClockIcon from '../ui/ClockIcon';

import styles from './MintCardButton.module.scss';

interface OwnProps {
  accountId: string;
}

interface StateProps {
  cardMintSubmittedAt?: number;
  hasCardsInfo?: boolean;
  noAnimation?: boolean;
}

function MintCardButton({
  cardMintSubmittedAt,
  hasCardsInfo,
  noAnimation,
}: OwnProps & StateProps) {
  const { openMintCardModal } = getActions();

  const lang = useLang();
  const forceUpdate = useForceUpdate();
  const isCardMinting = cardMintSubmittedAt !== undefined && getIsCardMintPending(cardMintSubmittedAt);

  // The wait expires by the clock alone, with no change of the global state to render on
  useEffect(() => {
    if (cardMintSubmittedAt === undefined || !isCardMinting) return undefined;

    return setCancellableTimeout(cardMintSubmittedAt + MINT_CARD_PENDING_TIMEOUT_MS - Date.now(), forceUpdate);
  }, [cardMintSubmittedAt, isCardMinting, forceUpdate]);

  const canRender = Boolean(hasCardsInfo || isCardMinting);
  const {
    shouldRender: shouldRenderMintCardsButton,
    ref: mintCardsButtonRef,
  } = useShowTransition<HTMLButtonElement>({
    isOpen: canRender,
    withShouldRender: true,
  });

  if (!shouldRenderMintCardsButton) return undefined;

  return (
    <button
      ref={mintCardsButtonRef}
      type="button"
      className={styles.button}
      aria-label={lang('Mint Cards')}
      title={lang('Mint Cards')}
      onClick={() => openMintCardModal()}
    >
      <i className={isCardMinting ? 'icon-magic-wand-loading' : 'icon-magic-wand'} aria-hidden />
      {isCardMinting && <ClockIcon className={styles.icon} noAnimation={noAnimation} />}
    </button>
  );
}

export default memo(withGlobal<OwnProps>((global, { accountId }): StateProps => {
  const accountState = selectAccountState(global, accountId);
  const { config, cardMintSubmittedAt } = accountState || {};
  const animationLevel = global.settings.animationLevel;

  return {
    hasCardsInfo: Boolean(config?.cardsInfo),
    cardMintSubmittedAt,
    noAnimation: animationLevel === ANIMATION_LEVEL_MIN,
  };
})(MintCardButton));
