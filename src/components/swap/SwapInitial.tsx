import React, { memo, useEffect, useMemo, useRef, useState } from '../../lib/teact/teact';
import { getActions, getGlobal, withGlobal } from '../../global';

import type { ApiToken } from '../../api/types';
import type { ActionPayloads, GlobalState, UserSwapToken } from '../../global/types';
import type { LangFn } from '../../hooks/useLang';
import type { ExplainedSwapFee } from '../../util/fee/swapFee';
import type { FeePrecision, FeeTerms } from '../../util/fee/types';
import { SwapInputSource, SwapState, SwapType } from '../../global/types';

import {
  ANIMATED_STICKER_TINY_SIZE_PX,
  ANIMATION_LEVEL_MAX,
} from '../../config';
import {
  selectAreProviderTermsAccepted,
  selectCurrentAccountId,
  selectCurrentCexProviderName,
  selectIsGaslessPreferred,
  selectSwapTokens,
  selectSwapType,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { stopEvent } from '../../util/domEvents';
import getTestId from '../../util/getTestId';
import { vibrate } from '../../util/haptics';
import { isSwapReverseProhibited } from '../../util/swap/isSwapReverseProhibited';
import { ANIMATED_STICKERS_PATHS } from '../ui/helpers/animatedAssets';

import useDebouncedCallback from '../../hooks/useDebouncedCallback';
import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useSwapEstimatePolling from './hooks/useSwapEstimatePolling';
import useSwapFormState from './hooks/useSwapFormState';

import FeeDetailsModal from '../common/FeeDetailsModal';
import SelectTokenButton from '../common/SelectTokenButton';
import AmountInputMaxButton from '../ui/AmountInputMaxButton';
import AnimatedIconWithPreview from '../ui/AnimatedIconWithPreview';
import FeeLine from '../ui/FeeLine';
import RichNumberInput from '../ui/RichNumberInput';
import SwapHint from './components/SwapHint';
import SwapSubmitButton from './components/SwapSubmitButton';
import SwapProviderTermsDialog from './SwapProviderTermsDialog';
import SwapSettingsModal from './SwapSettingsModal';

import modalStyles from '../ui/Modal.module.scss';
import styles from './Swap.module.scss';

interface OwnProps {
  isActive?: boolean;
}

interface StateProps {
  currentSwap: GlobalState['currentSwap'];
  tokens?: UserSwapToken[];
  swapType: SwapType;
  isGaslessPreferred: boolean;
  isSensitiveDataHidden?: true;
  isComplete?: boolean;
  areProviderTermsAccepted?: boolean;
  cexProviderName?: string;
}

const SET_AMOUNT_DEBOUNCE_TIME = 500;

function SwapInitial({
  currentSwap,
  currentSwap: {
    tokenInId,
    tokenOutId,
    amountIn,
    amountOut,
    errorType,
    isEstimating,
    priceImpact = 0,
    inputSource,
    limits,
    isLoading,
    dieselStatus,
    swapHint,
    swapQuoteHint,
    estimateDebugSummary,
    mintCardTokenId,
  },
  tokens,
  isActive,
  isComplete,
  swapType,
  isGaslessPreferred,
  isSensitiveDataHidden,
  areProviderTermsAccepted,
  cexProviderName,
}: OwnProps & StateProps) {
  const {
    setDefaultSwapParams,
    setSwapAmountIn,
    setSwapAmountOut,
    switchSwapTokens,
    setSwapScreen,
    setSwapCexAddress,
    setSwapTokenOut,
    authorizeDiesel,
    showToast,
  } = getActions();
  const lang = useLang();

  const inputInRef = useRef<HTMLDivElement>();
  const inputOutRef = useRef<HTMLDivElement>();
  // The notice names the mint's payment token even if the user picks another token to buy
  const mintCardToken = mintCardTokenId
    ? tokens?.find(({ tokenId }) => tokenId === mintCardTokenId)
    : undefined;

  const {
    currentTokenInTokenId,
    currentTokenOutTokenId,
    tokenIn,
    tokenOut,
    balanceIn,
    explainedFee,
    maxAmount,
    isEnoughNative,
    isDieselNotAuthorized,
    canSubmit,
    hasAmountInError,
    hasMaxAmountError,
    amountOutValue,
    isAmountGreaterThanBalance,
    hasInsufficientFeeError,
    hasFeeError,
    isPriceImpactError,
    isCrosschain,
  } = useSwapFormState(currentSwap, tokens, swapType, isGaslessPreferred);

  const handleIntermediateHintClick = useLastCallback((tokenId: string) => {
    setSwapTokenOut({ tokenId });
  });

  const [isBuyAmountInputDisabled, handleBuyAmountInputClick] = useReverseProhibited(
    swapType,
    currentTokenInTokenId,
    currentTokenOutTokenId,
    showToast,
    lang,
  );

  useSwapEstimatePolling(currentSwap, isActive);

  const debounceSetAmountIn = useDebouncedCallback(
    setSwapAmountIn, [setSwapAmountIn], SET_AMOUNT_DEBOUNCE_TIME, true,
  );
  const debounceSetAmountOut = useDebouncedCallback(
    setSwapAmountOut, [setSwapAmountOut], SET_AMOUNT_DEBOUNCE_TIME, true,
  );
  const quoteHint = !isEstimating ? swapQuoteHint : undefined;
  const hint = swapHint ?? quoteHint;

  const [currentSubModal, openSettingsModal, openFeeModal, closeSubModal] = useSubModals(explainedFee);
  const [isProviderTermsDialogOpen, openProviderTermsDialog, closeProviderTermsDialog] = useFlag();

  useEffect(() => {
    if (!tokenInId && !tokenOutId) {
      setDefaultSwapParams();
    }
  }, [tokenInId, tokenOutId]);

  useEffect(() => {
    if (isComplete) clearForm();
  }, [isComplete]);

  function clearForm() {
    setSwapAmountIn({ amount: undefined, isMaxAmount: false });
    setSwapAmountOut({ amount: undefined });
  }

  const handleAmountInChange = useLastCallback(
    (amount: string | undefined) => {
      debounceSetAmountIn({ amount: amount || undefined });
    },
  );

  const handleSelectTokenInModalOpen = useLastCallback(() => {
    setSwapScreen({ state: SwapState.SelectTokenFrom });
  });

  const handleSelectTokenOutModalOpen = useLastCallback(() => {
    setSwapScreen({ state: SwapState.SelectTokenTo });
  });

  const handleAmountOutChange = useLastCallback(
    (amount: string | undefined) => {
      debounceSetAmountOut({ amount: amount || undefined });
    },
  );

  const handleMaxAmountClick = useLastCallback(() => {
    if (maxAmount === undefined) {
      return;
    }

    vibrate();

    const amount = toDecimal(maxAmount, tokenIn!.decimals);
    setSwapAmountIn({ amount, isMaxAmount: true });
  });

  const handleSubmit = useLastCallback((e: React.FormEvent | React.UIEvent) => {
    stopEvent(e);

    if (!canSubmit) {
      return;
    }

    if (isDieselNotAuthorized) {
      authorizeDiesel();
      return;
    }

    vibrate();

    if (cexProviderName && !areProviderTermsAccepted) {
      openProviderTermsDialog();
      return;
    }

    proceedToConfirmation();
  });

  // An estimate may have made the form invalid while the dialog was open
  const handleProviderTermsContinue = useLastCallback(() => {
    closeProviderTermsDialog();

    if (canSubmit) {
      proceedToConfirmation();
    }
  });

  function proceedToConfirmation() {
    if (swapType === SwapType.CrosschainFromWallet) {
      setSwapCexAddress({ toAddress: '' });
      setSwapScreen({ state: SwapState.Blockchain });
    } else {
      setSwapScreen({ state: SwapState.Password });
    }
  }

  const handleSwitchTokens = useLastCallback(() => {
    vibrate();
    switchSwapTokens();
  });

  function renderBalance() {
    return (
      <AmountInputMaxButton
        maxAmount={maxAmount ?? balanceIn}
        token={tokenIn}
        isSensitiveDataHidden={isSensitiveDataHidden}
        hasError={hasMaxAmountError}
        onAmountClick={handleMaxAmountClick}
      />
    );
  }

  function renderFee() {
    const shouldShow = (amountIn && amountOut)
      || ((amountIn || amountOut) && errorType); // Without this sub-condition the fee wouldn't be shown when the amount is outside the CEX limits

    let terms: FeeTerms | undefined;
    let precision: FeePrecision = 'exact';

    if (shouldShow) {
      const actualFee = hasFeeError ? explainedFee.fullFee : undefined;
      if (actualFee) {
        ({ terms, precision } = actualFee);
      }
    }

    return (
      <FeeLine
        terms={terms}
        token={tokenIn}
        precision={precision}
        isError={hasFeeError}
        keepDetailsButtonWithoutFee
        onDetailsClick={openSettingsModal}
        className={styles.feeLine}
      />
    );
  }

  function renderPriceImpactWarning() {
    if (!priceImpact || !isPriceImpactError || isCrosschain) {
      return undefined;
    }

    return (
      <div className={styles.priceImpact} onClick={openSettingsModal}>
        <AnimatedIconWithPreview
          play={isActive}
          tgsUrl={ANIMATED_STICKERS_PATHS.run}
          previewUrl={ANIMATED_STICKERS_PATHS.runPreview}
          noLoop={false}
          nonInteractive
          size={ANIMATED_STICKER_TINY_SIZE_PX}
          className={styles.priceImpactSticker}
        />
        <div className={styles.priceImpactContent}>
          <span className={styles.priceImpactTitle}>
            {lang('The exchange rate is below market value!', { value: `${priceImpact}%` })}
            <i className={buildClassName(styles.priceImpactArrow, 'icon-chevron-right')} aria-hidden />
          </span>
          <span className={styles.priceImpactDescription}>
            {lang('We do not recommend to perform an exchange, try to specify a lower amount.')}
          </span>
        </div>
      </div>
    );
  }

  return (
    <>
      <form className={modalStyles.transitionContent} onSubmit={handleSubmit}>
        <div className={styles.content}>
          <div ref={inputInRef} className={styles.inputContainer}>
            {renderBalance()}
            <RichNumberInput
              id="swap-sell"
              testId={isActive ? getTestId('swap_sell_amount') : undefined}
              labelText={lang('You Sell')}
              className={styles.amountInput}
              hasError={hasAmountInError}
              value={amountIn?.toString()}
              isLoading={isEstimating && inputSource === SwapInputSource.Out}
              onChange={handleAmountInChange}
              onPressEnter={handleSubmit}
              decimals={tokenIn?.decimals}
              labelClassName={styles.inputLabel}
              cornerClassName={styles.swapCornerTop}
            >
              <SelectTokenButton
                token={tokenIn as ApiToken}
                testId={isActive ? getTestId('swap_sell_token') : undefined}
                chainIconTestId={isActive ? getTestId('swap_sell_token_chain') : undefined}
                onClick={handleSelectTokenInModalOpen}
              />
            </RichNumberInput>
          </div>

          <div className={styles.swapButtonWrapper}>
            <AnimatedArrows
              testId={isActive ? getTestId('swap_reverse_button') : undefined}
              onClick={handleSwitchTokens}
            />
          </div>

          <div ref={inputOutRef} className={styles.inputContainer}>
            <RichNumberInput
              id="swap-buy"
              testId={isActive ? getTestId('swap_buy_amount') : undefined}
              labelText={lang('You Buy')}
              className={styles.amountInputBuy}
              value={amountOutValue}
              isLoading={isEstimating && inputSource === SwapInputSource.In}
              disabled={isBuyAmountInputDisabled}
              onChange={handleAmountOutChange}
              onPressEnter={handleSubmit}
              onInputClick={handleBuyAmountInputClick}
              decimals={tokenOut?.decimals}
              labelClassName={styles.inputLabel}
              cornerClassName={styles.swapCornerBottom}
            >
              <SelectTokenButton
                token={tokenOut as ApiToken}
                testId={isActive ? getTestId('swap_buy_token') : undefined}
                chainIconTestId={isActive ? getTestId('swap_buy_token_chain') : undefined}
                onClick={handleSelectTokenOutModalOpen}
              />
            </RichNumberInput>
          </div>
        </div>
        <div className={styles.footerBlock}>
          {mintCardToken && (
            <div className={styles.mintCardNotice}>
              {lang('$mint_card_top_up_token', { token: mintCardToken.symbol })}
            </div>
          )}
          {renderFee()}
          {renderPriceImpactWarning()}
          {hint && (
            <SwapHint
              hint={hint}
              tokens={tokens}
              tokenIn={tokenIn}
              tokenOut={tokenOut}
              onIntermediateClick={handleIntermediateHintClick}
            />
          )}
          {estimateDebugSummary && (
            <div className={styles.estimateDebugSummary}>
              {estimateDebugSummary}
            </div>
          )}

          <SwapSubmitButton
            tokenIn={tokenIn}
            tokenOut={tokenOut}
            amountIn={amountIn}
            amountOut={amountOut}
            swapType={swapType}
            isEstimating={isEstimating}
            isNotEnoughNative={!isEnoughNative}
            isAmountGreaterThanBalance={isAmountGreaterThanBalance}
            hasInsufficientFeeError={hasInsufficientFeeError}
            dieselStatus={dieselStatus}
            isSending={isLoading}
            isPriceImpactError={isPriceImpactError}
            canSubmit={canSubmit}
            errorType={errorType}
            limits={limits}
          />
        </div>
      </form>
      <SwapSettingsModal
        isOpen={currentSubModal === 'settings'}
        onClose={closeSubModal}
        isFeeInsufficient={hasFeeError}
        onNetworkFeeClick={openFeeModal}
      />
      <FeeDetailsModal
        isOpen={currentSubModal === 'feeDetails'}
        onClose={closeSubModal}
        fullFee={explainedFee.fullFee?.networkTerms}
        realFee={explainedFee.realFee?.networkTerms}
        realFeePrecision={explainedFee.realFee?.precision}
        excessFee={explainedFee.excessFee}
        excessFeePrecision="approximate"
        token={tokenIn}
      />
      <SwapProviderTermsDialog
        isOpen={isProviderTermsDialogOpen}
        onContinue={handleProviderTermsContinue}
        onCancel={closeProviderTermsDialog}
      />
    </>
  );
}

export default memo(
  withGlobal<OwnProps>(
    (global): StateProps => {
      return {
        currentSwap: global.currentSwap,
        tokens: selectSwapTokens(global),
        swapType: selectSwapType(global),
        isGaslessPreferred: selectIsGaslessPreferred(global),
        isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
        isComplete: global.currentSwap.state === SwapState.Complete,
        areProviderTermsAccepted: selectAreProviderTermsAccepted(global),
        cexProviderName: selectCurrentCexProviderName(global),
      };
    },
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(SwapInitial),
);

function useReverseProhibited(
  swapType: SwapType,
  currentTokenInTokenId: string,
  currentTokenOutTokenId: string,
  showToast: (arg: ActionPayloads['showToast']) => void,
  lang: LangFn,
) {
  const isReverseProhibited = isSwapReverseProhibited(
    currentTokenInTokenId,
    currentTokenOutTokenId,
    swapType,
  );
  const isBuyAmountInputDisabled = isReverseProhibited;

  const handleBuyAmountInputClick = useMemo(() => {
    return isReverseProhibited
      ? () => {
        vibrate();
        showToast({ message: lang('$swap_reverse_prohibited') });
      }
      : undefined;
  }, [isReverseProhibited, lang, showToast]);

  return [isBuyAmountInputDisabled, handleBuyAmountInputClick] as const;
}

function AnimatedArrows({ testId, onClick }: { testId?: string; onClick?: NoneToVoidFunction }) {
  const animationLevel = getGlobal().settings.animationLevel;
  const shouldAnimate = (animationLevel === ANIMATION_LEVEL_MAX);
  const [hasAnimation, startAnimation, stopAnimation] = useFlag(false);

  const handleClick = useLastCallback(() => {
    if (shouldAnimate) {
      startAnimation();
      window.setTimeout(() => {
        stopAnimation();
      }, 350);
    }

    onClick?.();
  });

  function renderArrow(isInverted?: boolean) {
    return (
      <div className={buildClassName(styles.arrowContainer, isInverted && styles.arrowContainerInverted)}>
        <div className={styles.arrow}>
          <i className="icon-arrow-up-swap" aria-hidden />
        </div>
        <div className={buildClassName(styles.arrowOld, hasAnimation && styles.animateDisappear)}>
          <i className="icon-arrow-up-swap" aria-hidden />
        </div>
        <div className={buildClassName(styles.arrowNew, hasAnimation && styles.animateAppear)}>
          <i className="icon-arrow-up-swap" aria-hidden />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.swapButton} data-testid={testId} onClick={handleClick}>
      {renderArrow()}
      {renderArrow(true)}
    </div>
  );
}

function useSubModals(explainedFee: ExplainedSwapFee) {
  const isFeeModalAvailable = explainedFee.realFee?.precision !== 'exact';
  const [currentModal, setCurrentModal] = useState<'settings' | 'feeDetails'>();

  const openSettings = useLastCallback(() => setCurrentModal('settings'));
  const openFeeDetailsIfAvailable = useMemo(
    () => (isFeeModalAvailable ? () => setCurrentModal('feeDetails') : undefined),
    [isFeeModalAvailable],
  );
  const close = useLastCallback(() => setCurrentModal(undefined));

  return [currentModal, openSettings, openFeeDetailsIfAvailable, close] as const;
}
