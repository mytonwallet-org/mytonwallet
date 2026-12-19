import React, { memo, useEffect, useRef, useState } from '../../lib/teact/teact';
import { getActions, getGlobal } from '../../global';

import type { ApiCardInfo, ApiMwCardType, ApiTokenWithPrice } from '../../api/types';

import { ANIMATION_LEVEL_MIN, DEFAULT_FEE, TONCOIN } from '../../config';
import { requestMeasure } from '../../lib/fasterdom/fasterdom';
import { animateNumber, timingFunctions } from '../../util/animation';
import buildClassName from '../../util/buildClassName';
import { SECOND } from '../../util/dateFormat';
import { toDecimal } from '../../util/decimals';
import { getToncoinAmountForTransfer } from '../../util/fee/getTonOperationFees';
import { formatNumber, formatPercent } from '../../util/formatNumber';
import { setCancellableTimeout } from '../../util/schedulers';
import {
  formatMintCountdown, getMintCountdownStage, getMintSecondsLeft, MINT_COUNTDOWN_STAGES,
} from './helpers/mintCountdown';
import { getStandardCardColor } from './helpers/standardCardPalette';

import useForceUpdate from '../../hooks/useForceUpdate';
import useInterval from '../../hooks/useInterval';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';
import MintCountdownText from './MintCountdownText';

import styles from './CardPros.module.scss';

interface OwnProps {
  type: ApiMwCardType;
  cardName: string;
  /** Absent, as is `paymentAmount`, when the tier cannot be paid for */
  paymentToken?: ApiTokenWithPrice;
  /** The amount the transfer sends, in the token's smallest units */
  paymentAmount?: bigint;
  price?: number;
  discount?: ApiCardInfo['discount'];
  paymentTokenBalance?: bigint;
  toncoinBalance?: bigint;
  /** Whether a wallet short of TON may pay the fee in the payment token */
  isMintGaslessEnabled?: boolean;
  /** The mint is being prepared or sent */
  isMinting?: boolean;
  isAvailable?: boolean;
  isComingSoon?: boolean;
  mintStartsAt?: number;
  /** Until when a top-up swap sent from the mint may still be on its way */
  awaitedSwapUntil?: number;
}

const SWAP_AMOUNT_RESERVE_MULTIPLIER = 105n; // 100% + 5% reserve
const COUNT_UP_DELAY = 300;
const COUNT_UP_DURATION = 700;
// The Standard card changes color every two seconds, so the notice's ring checks it four times a second
const STANDARD_COLOR_CHECK_INTERVAL = 250;

function CardPros({
  type,
  cardName,
  paymentToken,
  paymentAmount,
  price,
  discount,
  paymentTokenBalance = 0n,
  toncoinBalance,
  isMintGaslessEnabled,
  isMinting,
  isAvailable,
  isComingSoon,
  mintStartsAt,
  awaitedSwapUntil,
}: OwnProps) {
  const {
    startCardMinting,
    startGaslessCardMinting,
    showDialog,
    startSwap,
    setSwapAmountOut,
    closeMintCardModal,
    checkMintStart,
  } = getActions();

  const lang = useLang();
  const forceUpdate = useForceUpdate();
  const mintSecondsLeft = mintStartsAt !== undefined ? getMintSecondsLeft(mintStartsAt, Date.now()) : undefined;
  const isCountingDown = Boolean(mintSecondsLeft);
  // At zero, the button shows "Coming soon" and we poll the account config right away: if the mint has started,
  // the usual "Upgrade" button shows up
  const isMintStartReached = mintSecondsLeft === 0;
  const countdownStageIndex = isCountingDown
    ? MINT_COUNTDOWN_STAGES.indexOf(getMintCountdownStage(mintStartsAt!, mintSecondsLeft))
    : undefined;
  const shownDiscountPercent = useCountUp(discount?.percent);
  const rootRef = useRef<HTMLDivElement>();
  const listRef = useRef<HTMLDListElement>();
  const footerRef = useRef<HTMLDivElement>();
  const isFooterOverList = useIsFooterOverList(rootRef, listRef, footerRef);

  // Rerender right when the shown second changes, so the numbers don't lag or skip.
  useEffect(() => {
    if (!isCountingDown) return undefined;

    const nextChangeAt = mintStartsAt! - (mintSecondsLeft - 1) * SECOND;

    return setCancellableTimeout(nextChangeAt - Date.now(), forceUpdate);
  });

  useEffect(() => {
    if (isMintStartReached) {
      checkMintStart({ startsAt: mintStartsAt! });
    }
  }, [isMintStartReached, mintStartsAt]);

  const isPayable = paymentToken !== undefined && paymentAmount !== undefined;
  const isEnoughPaymentTokenBalance = paymentAmount !== undefined && paymentAmount <= paymentTokenBalance;

  const isNative = paymentToken?.tokenId === TONCOIN.tokenId;
  const requiredToncoin = isNative
    ? (paymentAmount ?? 0n) + DEFAULT_FEE
    : paymentToken ? getToncoinAmountForTransfer(paymentToken, false).amountWithDefaultFee : 0n;
  const isEnoughToncoinBalance = toncoinBalance !== undefined && requiredToncoin <= toncoinBalance;
  // While the swapped tokens are on their way, a press would open another swap, so the button waits for them
  const isAwaitingSwap = !isEnoughPaymentTokenBalance
    && awaitedSwapUntil !== undefined
    && awaitedSwapUntil > Date.now();
  const isSubmitDisabled = !isAvailable || !isPayable || isAwaitingSwap;

  // Lets the button go once the wait runs out, even if the swapped tokens never arrive
  useEffect(() => {
    if (!isAwaitingSwap) return undefined;

    return setCancellableTimeout(awaitedSwapUntil - Date.now(), forceUpdate);
  }, [isAwaitingSwap, awaitedSwapUntil]);

  const isSoldOut = !isAvailable && !isComingSoon && mintStartsAt === undefined;
  const shownDiscount = isSoldOut ? undefined : discount;
  const noticeRingColor = useStandardCardColor(rootRef, type === 'standard' && Boolean(shownDiscount));

  const handleSubmit = useLastCallback(() => {
    if (!isPayable) return;

    if (isEnoughPaymentTokenBalance && isEnoughToncoinBalance) {
      startCardMinting({ type, tokenId: paymentToken.tokenId, amount: paymentAmount });
      return;
    }

    if (!isEnoughPaymentTokenBalance && !isNative) {
      const missingAmount = paymentAmount - paymentTokenBalance;
      const missingAmountWithReserve = missingAmount * SWAP_AMOUNT_RESERVE_MULTIPLIER / 100n;
      const missingAmountDecimal = toDecimal(missingAmountWithReserve, paymentToken.decimals);
      closeMintCardModal();
      startSwap({
        tokenInId: TONCOIN.tokenId,
        tokenOutId: paymentToken.tokenId,
        mintCardType: type,
        mintCardTokenId: paymentToken.tokenId,
      });
      setSwapAmountOut({ amount: missingAmountDecimal });
      return;
    }

    if (!isNative && isMintGaslessEnabled) {
      startGaslessCardMinting({ type, tokenId: paymentToken.tokenId, amount: paymentAmount });
      return;
    }

    showDialog({
      title: isEnoughPaymentTokenBalance ? lang('Insufficient Fee') : lang('Insufficient Balance'),
      message: lang('Please top up your %token% balance.', { token: TONCOIN.symbol }),
    });
    return;
  });

  function renderButtonText() {
    if (isCountingDown) {
      return (
        <MintCountdownText
          time={formatMintCountdown(lang, mintStartsAt!, mintSecondsLeft)}
          stageIndex={countdownStageIndex!}
        />
      );
    }

    // The availability line above already says the card is sold out
    if (isSoldOut) {
      return lang('Unavailable');
    }

    if (price && mintStartsAt === undefined) {
      return isPayable
        ? lang('Upgrade for %amount% %currency%', {
          amount: formatNumber(toDecimal(paymentAmount, paymentToken.decimals), paymentToken.decimals, true),
          currency: paymentToken.symbol,
        })
        : lang('Unavailable');
    }

    return lang('Coming soon');
  }

  function renderButton() {
    return (
      <Button
        isPrimary
        isLoading={isMinting || isAwaitingSwap}
        isDisabled={isSubmitDisabled}
        className={buildClassName(styles.button, isCountingDown && styles.scheduled)}
        onClick={isSubmitDisabled || isMinting ? undefined : handleSubmit}
      >
        {renderButtonText()}
      </Button>
    );
  }

  return (
    <div
      ref={rootRef}
      className={buildClassName(styles.root, styles[type], 'custom-scroll')}
      style={noticeRingColor && `--notice-ring-color: ${noticeRingColor}`}
    >
      <dl ref={listRef} className={styles.list}>
        <dt className={styles.term}>
          {lang('Unique')}
          <i className={buildClassName(styles.icon, 'icon-diamond')} aria-hidden />
        </dt>
        <dd className={styles.data}>
          {type === 'standard'
            ? lang('Get custom accent color for wallet interface.')
            : lang('Get a card with unique background and personalized palette for wallet interface.')}
        </dd>

        <dt className={styles.term}>
          {lang('Transferable')}
          <i className={buildClassName(styles.icon, 'icon-swap')} aria-hidden />
        </dt>
        <dd className={styles.data}>
          {type === 'standard'
            ? lang('Easily send your upgraded card to friends.')
            : lang('Easily send your upgraded card to any of your friends.')}
        </dd>

        <dt className={styles.term}>
          {lang('Tradable')}
          <i className={buildClassName(styles.icon, 'icon-auction')} aria-hidden />
        </dt>
        <dd className={styles.data}>
          {type === 'standard'
            ? lang('Sell or auction your card on marketplaces.')
            : lang('Sell or auction your card on third-party NFT marketplaces.')}
        </dd>
      </dl>

      <div ref={footerRef} className={buildClassName(styles.footer, isFooterOverList && styles.frosted)}>
        {shownDiscount && (
          <div className={styles.discountNotice}>
            {lang(
              shownDiscount.isApplied
                ? 'Congrats! Your first %card% comes at %percent% off.'
                : 'Most active users get %percent% off their first %card%. Trade or stake to qualify for next time!',
              {
                card: cardName,
                percent: (
                  <span className={styles.percent}>{formatPercent(shownDiscountPercent ?? shownDiscount.percent)}</span>
                ),
              },
            )}
          </div>
        )}
        {(isSoldOut || !!price || isComingSoon || mintSecondsLeft !== undefined) && renderButton()}
      </div>
    </div>
  );
}

// The footer frosts only while the list runs under it
function useIsFooterOverList(
  rootRef: { current?: HTMLDivElement },
  listRef: { current?: HTMLDListElement },
  footerRef: { current?: HTMLDivElement },
) {
  const [isOverList, setIsOverList] = useState(false);

  useEffect(() => {
    const root = rootRef.current!;
    const list = listRef.current!;
    const footer = footerRef.current!;
    const update = () => requestMeasure(() => {
      setIsOverList(list.getBoundingClientRect().bottom > footer.getBoundingClientRect().top);
    });
    update();

    // A notice appearing, the text changing or the window resizing moves them without a scroll
    const resizeObserver = new ResizeObserver(update);
    [root, list, footer].forEach((element) => resizeObserver.observe(element));
    root.addEventListener('scroll', update, { passive: true });

    return () => {
      root.removeEventListener('scroll', update);
      resizeObserver.disconnect();
    };
  }, [rootRef, listRef, footerRef]);

  return isOverList;
}

/**
 * The color the Standard card's video shows now. The video lies beside the card's details, in the slide they share,
 * and is looked for again only once it leaves the document.
 */
function useStandardCardColor(rootRef: { current?: HTMLDivElement }, isEnabled: boolean) {
  const [color, setColor] = useState<string | undefined>();
  const videoRef = useRef<HTMLVideoElement>();

  useInterval(() => {
    if (!videoRef.current?.isConnected) {
      videoRef.current = rootRef.current?.parentElement?.querySelector('video') ?? undefined;
    }
    setColor(getStandardCardColor(videoRef.current?.currentTime ?? 0));
  }, isEnabled ? STANDARD_COLOR_CHECK_INTERVAL : undefined);

  return isEnabled ? color : undefined;
}

/** The percent counts up from zero when the notice appears, and shows as is when animations are off */
function useCountUp(target?: number) {
  const [shown, setShown] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (target === undefined || getGlobal().settings.animationLevel === ANIMATION_LEVEL_MIN) {
      setShown(undefined);
      return undefined;
    }

    setShown(0);
    // Waits for the notice to rise most of the way in
    let cancel: NoneToVoidFunction | undefined;
    const timeout = setTimeout(() => {
      cancel = animateNumber({
        from: 0,
        to: target,
        duration: COUNT_UP_DURATION,
        timing: timingFunctions.easeOutCubic,
        onUpdate: (value) => setShown(Math.round(value)),
      });
    }, COUNT_UP_DELAY);

    return () => {
      clearTimeout(timeout);
      cancel?.();
    };
  }, [target]);

  return shown;
}

export default memo(CardPros);
