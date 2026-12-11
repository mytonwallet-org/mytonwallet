import React, { memo, useEffect } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiBaseCurrency, ApiChain, ApiCurrencyRates } from '../../api/types';
import type { GlobalState, UserSwapToken } from '../../global/types';
import { SwapInputSource, SwapState, SwapType } from '../../global/types';

import { CURRENCIES } from '../../config';
import {
  selectAreProviderTermsAccepted,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentCexProviderName,
  selectHasMultipleAccounts,
  selectIsGaslessPreferred,
  selectSwapTokens,
  selectSwapType,
  selectTradeCardCurrencies,
} from '../../global/selectors';
import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import { bigintMultiplePercent } from '../../util/bigint';
import buildClassName from '../../util/buildClassName';
import { calculateTokenPrice } from '../../util/calculatePrice';
import { fromDecimal, toDecimal } from '../../util/decimals';
import { stopEvent } from '../../util/domEvents';
import {
  formatCurrency, formatNumber, formatPercent, getIsCurrencySymbolAtStart, getShortCurrencySymbol,
} from '../../util/formatNumber';
import { vibrate } from '../../util/haptics';
import getSwapRate from '../../util/swap/getSwapRate';
import { getTradePriceUsd } from '../../util/tokens';
import { getOnRampProvider, RAMP_PROVIDER_NAMES } from '../main/modals/helpers/onRamp';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useOffRampMaxAmount from './hooks/useOffRampMaxAmount';
import useSwapEstimatePolling from './hooks/useSwapEstimatePolling';
import useSwapFormState from './hooks/useSwapFormState';
import useTradeAmountField from './hooks/useTradeAmountField';

import Button from '../ui/Button';
import FeeLine from '../ui/FeeLine';
import Modal from '../ui/Modal';
import SwapHint from './components/SwapHint';
import SwapSubmitButton from './components/SwapSubmitButton';
import SwapProviderTermsDialog from './SwapProviderTermsDialog';
import TokenTradeMenu from './TokenTradeMenu';
import TokenTradeSlippageModal from './TokenTradeSlippageModal';
import TradeAmountInput from './TradeAmountInput';
import TradeCounterRow from './TradeCounterRow';
import TradeHeader from './TradeHeader';
import TradeNotice from './TradeNotice';
import TradePercentRow from './TradePercentRow';

import modalStyles from '../ui/Modal.module.scss';
import styles from './TokenTrade.module.scss';

interface OwnProps {
  isActive?: boolean;
}

interface StateProps {
  currentSwap: GlobalState['currentSwap'];
  tokens?: UserSwapToken[];
  swapType: SwapType;
  isGaslessPreferred: boolean;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  cardCurrencies: ApiBaseCurrency[];
  accountId?: string;
  accountTitle?: string;
  hasMultipleAccounts?: boolean;
  areProviderTermsAccepted?: boolean;
  cexProviderName?: string;
}

const PERCENT_OPTIONS = [25, 50, 100];

function TokenTrade({
  currentSwap,
  currentSwap: {
    tradeDirection,
    tradeCardCurrency,
    tradeAmount,
    isTradeAmountInToken,
    isMaxAmount,
    amountIn,
    amountOut,
    amountOutMin,
    inputSource,
    isEstimating,
    errorType,
    isLoading,
    limits,
    dieselStatus,
    priceImpact,
    slippage,
    swapHint,
    swapQuoteHint,
    estimateDebugSummary,
  },
  tokens,
  swapType,
  isGaslessPreferred,
  baseCurrency,
  currencyRates,
  cardCurrencies,
  accountId,
  accountTitle,
  hasMultipleAccounts,
  isActive,
  areProviderTermsAccepted,
  cexProviderName,
}: OwnProps & StateProps) {
  const {
    setTradeAmount,
    setTradeAmountUnit,
    setTradeCardCurrency,
    setSwapTokenOut,
    setSwapScreen,
    setSwapCexAddress,
    authorizeDiesel,
    cancelSwap,
    openOnRampWidgetModal,
    openOffRampWidgetModal,
  } = getActions();
  const lang = useLang();

  const [isSlippageModalOpen, openSlippageModal, closeSlippageModal] = useFlag();
  const [isPriceImpactModalOpen, openPriceImpactModal, closePriceImpactModal] = useFlag();
  const [isProviderTermsDialogOpen, openProviderTermsDialog, closeProviderTermsDialog] = useFlag();

  const isBuy = tradeDirection === 'buy';
  const isCardMode = Boolean(tradeCardCurrency);

  const {
    tokenIn,
    tokenOut,
    explainedFee,
    maxAmount,
    isEnoughNative,
    isDieselNotAuthorized,
    canSubmit: canSubmitSwap,
    isAmountGreaterThanBalance,
    hasInsufficientFeeError,
    isPriceImpactError,
    isCrosschain,
  } = useSwapFormState(currentSwap, tokens, swapType, isGaslessPreferred);

  const screenToken = isBuy ? tokenOut : tokenIn;
  const counterToken = isBuy ? tokenIn : tokenOut;
  const screenChain = screenToken?.chain as ApiChain | undefined;

  const fieldCurrency = tradeCardCurrency ?? baseCurrency;
  const currencyDecimals = CURRENCIES[fieldCurrency].decimals;
  const currencySymbol = getShortCurrencySymbol(fieldCurrency);
  const price = screenToken
    ? calculateTokenPrice(getTradePriceUsd(screenToken), fieldCurrency, currencyRates) : 0;
  const hasPrice = price > 0;
  const isTokenUnit = Boolean(isTradeAmountInToken) || !hasPrice;

  useSwapEstimatePolling(currentSwap, isActive && !isCardMode);

  // The fiat currency can stop being offered: after a switch to an account without the chain, or when the
  // server narrows the allowed list. The screen then falls back to the counter token it still holds.
  useEffect(() => {
    if (tradeCardCurrency && !cardCurrencies.includes(tradeCardCurrency)) {
      setTradeCardCurrency({});
    }
  }, [tradeCardCurrency, cardCurrencies]);

  const handleAmountChange = useLastCallback((amount?: string) => {
    setTradeAmount({ amount });
  });

  const {
    inputValue,
    tokenAmount,
    currencyAmount,
    handleInputChange,
    applyTokenAmount,
    cancelPendingAmount,
  } = useTradeAmountField({
    tradeAmount,
    isTokenUnit,
    price,
    currencyDecimals,
    tokenDecimals: screenToken?.decimals,
    onAmountChange: handleAmountChange,
  });

  const cardMax = useOffRampMaxAmount({
    isActive: isCardMode && !isBuy,
    accountId,
    chain: screenChain,
    tokenId: screenToken?.tokenId,
    balance: screenToken?.amount,
  });

  const tokenAmountBigint = tokenAmount && screenToken ? fromDecimal(tokenAmount, screenToken.decimals) : 0n;
  // A percent of the paying balance becomes a screen amount only through the USD prices of both tokens
  const canConvertPercent = !isBuy || Boolean(tokenIn?.priceUsd && tokenOut?.priceUsd);
  const percentMaxAmount = isCardMode ? cardMax.amount : (canConvertPercent ? maxAmount : undefined);
  const shouldShowPercents = !(isCardMode && isBuy);
  // A sold 100% is the maximum of the current mode: the card takes the balance without the transfer fee, while a swap
  // estimate leaves room for its own fee. 100% chosen while a token was the counter is the whole balance, so the card
  // mode cuts it down to its own maximum. A field that differs from the global amount holds a typed amount on its way
  // to the global state, which drops the Max flag, so it is left as typed.
  const tradeAmountBigint = tradeAmount && screenToken ? fromDecimal(tradeAmount, screenToken.decimals) : 0n;
  const isCardMaxPending = isCardMode && !isBuy && Boolean(isMaxAmount) && tradeAmountBigint > 0n
    && tokenAmountBigint === tradeAmountBigint && cardMax.amount !== undefined && tradeAmountBigint !== cardMax.amount;

  useEffect(() => {
    if (!isCardMaxPending || !screenToken) return;

    const amount = toDecimal(cardMax.amount!, screenToken.decimals);
    applyTokenAmount(amount);
    setTradeAmount({ amount, isMaxAmount: true });
  }, [isCardMaxPending, cardMax.amount, screenToken, applyTokenAmount]);

  const handlePercentClick = useLastCallback((percent: number) => {
    if (!percentMaxAmount || !screenToken || !tokenIn) return;

    vibrate();

    if (isCardMode) {
      const amount = toDecimal(bigintMultiplePercent(percentMaxAmount, percent), screenToken.decimals);
      applyTokenAmount(amount);
      setTradeAmount({ amount, isMaxAmount: percent === 100 });
      return;
    }

    // The percent applies to the paying token. When buying, the screen amount is derived from it by the
    // reducer and arrives back through `tradeAmount`.
    const amount = toDecimal(bigintMultiplePercent(percentMaxAmount, percent), tokenIn.decimals);
    if (isBuy) {
      cancelPendingAmount();
    } else {
      applyTokenAmount(amount);
    }
    setTradeAmount({ amount, isMaxAmount: percent === 100, isAmountIn: true });
  });

  const handleClearClick = useLastCallback(() => {
    applyTokenAmount(undefined);
    setTradeAmount({ amount: undefined });
  });

  // The token to get first becomes the received one. When buying, it is the screen token, and the amount entered
  // for the previous token is cleared.
  const handleIntermediateHintClick = useLastCallback((tokenId: string) => {
    setSwapTokenOut({ tokenId });

    if (isBuy) {
      handleClearClick();
    }
  });

  const handleUnitToggle = useLastCallback(() => {
    vibrate();
    setTradeAmountUnit({ isInToken: !isTokenUnit });
  });

  const handleCounterClick = useLastCallback(() => {
    setSwapScreen({ state: isBuy ? SwapState.SelectTokenFrom : SwapState.SelectTokenTo });
  });

  const handleOpenAccountSelector = useLastCallback(() => {
    setSwapScreen({ state: SwapState.SelectAccount });
  });

  const proceedToConfirmation = useLastCallback(() => {
    if (swapType === SwapType.CrosschainFromWallet) {
      setSwapCexAddress({ toAddress: '' });
      setSwapScreen({ state: SwapState.Blockchain });
    } else {
      setSwapScreen({ state: SwapState.Password });
    }
  });

  let cardErrorText: string | undefined;
  let canSubmitCard = false;
  if (isCardMode) {
    if (!isBuy && cardMax.hasError) {
      cardErrorText = lang('Unexpected Error');
    } else if (!isBuy && !isCardMaxPending && cardMax.amount !== undefined && tokenAmountBigint > cardMax.amount) {
      cardErrorText = lang('Insufficient Balance');
    }
    canSubmitCard = !cardErrorText && (isBuy || (!cardMax.isLoading && !isCardMaxPending));
  }
  const canSubmit = tokenAmountBigint > 0n && (isCardMode ? canSubmitCard : canSubmitSwap);
  const quoteHint = !isEstimating
    && (swapQuoteHint?.type === 'betterRate' || swapQuoteHint?.type === 'betterRateMinimum')
    ? swapQuoteHint : undefined;
  const hint = !isCardMode ? (errorType !== undefined ? swapHint : undefined) ?? quoteHint : undefined;
  const isPriceImpactWarningShown = !isCardMode && !isCrosschain && isPriceImpactError;
  const isPriceImpactModalShown = isPriceImpactModalOpen && isPriceImpactWarningShown;

  // A new quote may drop the price impact below the threshold or report it as unknown while the warning is open
  useEffect(() => {
    if (!isPriceImpactWarningShown) closePriceImpactModal();
  }, [isPriceImpactWarningShown, closePriceImpactModal]);

  // A new estimate may pick a provider or make the form invalid while the price impact warning is open
  const continueToConfirmation = useLastCallback(() => {
    if (!canSubmit) return;

    if (cexProviderName && !areProviderTermsAccepted) {
      openProviderTermsDialog();
      return;
    }

    proceedToConfirmation();
  });

  const handlePriceImpactConfirm = useLastCallback(() => {
    // The closing dialog keeps its button and old figure for the animation, so only an open one may continue
    if (!isPriceImpactModalShown) return;
    closePriceImpactModal();

    continueToConfirmation();
  });

  const handleSubmit = useLastCallback((e: React.FormEvent | React.UIEvent) => {
    stopEvent(e);

    if (!canSubmit || !screenToken || !screenChain) {
      return;
    }

    if (isCardMode) {
      vibrate();

      if (isBuy) {
        openOnRampWidgetModal({ chain: screenChain, currency: tradeCardCurrency });
      } else {
        openOffRampWidgetModal({ chain: screenChain, currency: tradeCardCurrency, amount: tokenAmount });
      }
      cancelSwap({ shouldReset: true });
      return;
    }

    if (isDieselNotAuthorized) {
      authorizeDiesel();
      return;
    }

    vibrate();

    if (isPriceImpactError && !isCrosschain) {
      openPriceImpactModal();
      return;
    }

    continueToConfirmation();
  });

  // An estimate may have made the form invalid while the dialog was open
  const handleProviderTermsContinue = useLastCallback(() => {
    closeProviderTermsDialog();

    if (canSubmit) {
      proceedToConfirmation();
    }
  });

  const exchangeRate = screenToken && (isCardMode
    ? `${screenToken.symbol} ≈ ${formatCurrency(price, currencySymbol, undefined, true)}`
    : buildSwapExchangeRate(tokenIn, tokenOut, amountIn, amountOut));

  const rampProviderName = tradeCardCurrency && screenChain
    ? RAMP_PROVIDER_NAMES[getOnRampProvider(screenChain, tradeCardCurrency)]
    : undefined;
  const screenSymbol = screenToken?.symbol ?? '';
  let buttonLabel: string;
  if (rampProviderName) {
    buttonLabel = lang(isBuy ? 'Buy %token% via %provider%' : 'Sell %token% via %provider%', {
      token: screenSymbol,
      provider: rampProviderName,
    }) as string;
  } else {
    buttonLabel = lang(isBuy ? 'Buy %token%' : 'Sell %symbol%', {
      token: screenSymbol,
      symbol: screenSymbol,
    }) as string;
  }

  function renderHeader() {
    return (
      <TradeHeader
        accountId={accountId}
        accountTitle={accountTitle}
        hasMultipleAccounts={hasMultipleAccounts}
        menu={(
          <TokenTradeMenu
            mode={isCardMode ? 'card' : isCrosschain ? 'cex' : 'dex'}
            exchangeRate={exchangeRate}
            priceImpact={priceImpact}
            isPriceImpactError={isPriceImpactError}
            minimumReceived={amountOutMin !== undefined && tokenOut
              ? formatCurrency(amountOutMin, tokenOut.symbol, getAssetAmountFractionDigits(tokenOut, amountOutMin))
              : undefined}
            slippage={slippage}
            providerName={isCardMode ? rampProviderName : cexProviderName}
            onSlippageClick={openSlippageModal}
          />
        )}
        onAccountClick={handleOpenAccountSelector}
        onClose={cancelSwap}
      />
    );
  }

  function renderUnitChip() {
    // While the paying amount is what the backend quotes against, the chip shows how much the quote buys
    const isQuoted = isBuy && !isCardMode && inputSource === SwapInputSource.In && Boolean(tokenAmount);
    const quotedTokenAmount = isQuoted ? amountOut : undefined;
    const isQuoteLoading = isQuoted && Boolean(isEstimating);
    const screenAmount = quotedTokenAmount ?? tokenAmount ?? '0';
    const text = isTokenUnit
      ? `≈ ${formatCurrency(currencyAmount ?? '0', currencySymbol)}`
      : formatCurrency(
        screenAmount,
        screenSymbol,
        screenToken ? getAssetAmountFractionDigits(screenToken, screenAmount) : undefined,
      );

    return (
      <button
        type="button"
        className={styles.unitChip}
        disabled={!hasPrice}
        aria-label={lang('Switch Amount Currency')}
        onClick={handleUnitToggle}
      >
        <span className={buildClassName(styles.unitChipText, isQuoteLoading && styles.loading)}>{text}</span>
        <i className={buildClassName(styles.unitChipIcon, 'icon-switch')} aria-hidden />
      </button>
    );
  }

  function renderAmountField() {
    const isSymbolAtStart = getIsCurrencySymbolAtStart(currencySymbol);
    const prefix = !isTokenUnit && isSymbolAtStart ? currencySymbol : '';
    const suffix = isTokenUnit ? screenSymbol : (isSymbolAtStart ? '' : currencySymbol);

    return (
      <TradeAmountInput
        id="token-trade-amount"
        value={inputValue}
        prefix={prefix}
        suffix={suffix}
        decimals={isTokenUnit ? screenToken?.decimals : currencyDecimals}
        onChange={handleInputChange}
        onPressEnter={handleSubmit}
        onClear={handleClearClick}
      />
    );
  }

  function renderFee() {
    const fee = (hasInsufficientFeeError ? undefined : explainedFee.realFee) ?? explainedFee.fullFee;
    const shouldShow = !isCardMode && Boolean(tokenAmount) && fee && tokenIn;

    return (
      <FeeLine
        terms={shouldShow ? fee.networkTerms : undefined}
        token={tokenIn}
        precision={fee?.precision ?? 'exact'}
        isError={hasInsufficientFeeError}
        className={styles.feeLine}
      />
    );
  }

  function renderPriceImpactWarning() {
    return (
      <TradeNotice
        title={lang('The exchange rate is below market value!', { value: `${priceImpact}%` })}
        message={lang('We do not recommend to perform an exchange, try to specify a lower amount.')}
        isWarning
        className={styles.priceImpactWarning}
      />
    );
  }

  function renderCounterRow() {
    let rowAmount: string | undefined;
    let rowSymbol: string | undefined;
    let isRowLoading = false;

    if (isCardMode) {
      rowAmount = currencyAmount;
      rowSymbol = tradeCardCurrency;
    } else if (isBuy) {
      rowAmount = amountIn;
      rowSymbol = tokenIn?.symbol;
      isRowLoading = Boolean(isEstimating && inputSource === SwapInputSource.Out);
    } else {
      rowAmount = amountOut;
      rowSymbol = tokenOut?.symbol;
      isRowLoading = Boolean(isEstimating && inputSource === SwapInputSource.In);
    }

    return (
      <TradeCounterRow
        token={counterToken}
        currency={tradeCardCurrency}
        label={lang(isBuy ? 'You Pay' : 'You Receive')}
        amount={tokenAmount && rowAmount ? formatNumber(rowAmount) : undefined}
        isAmountLoading={isRowLoading}
        symbol={rowSymbol ?? lang('Select Token')}
        badge={tradeCardCurrency ? undefined : counterToken?.label}
        hasCaret
        onClick={handleCounterClick}
      />
    );
  }

  return (
    <>
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.topCard}>
          {renderHeader()}
          <div className={styles.amountArea}>
            <div className={styles.amountBlock}>
              {renderUnitChip()}
              {renderAmountField()}
            </div>
            {(!hint || hint.type === 'betterRate' || hint.type === 'betterRateMinimum') && renderFee()}
            {hint && (
              <SwapHint
                hint={hint}
                tokens={tokens}
                tokenOut={tokenOut}
                tradeDirection={tradeDirection}
                className={styles.hint}
                onIntermediateClick={handleIntermediateHintClick}
              />
            )}
            {isPriceImpactWarningShown && renderPriceImpactWarning()}
          </div>
        </div>
        <div className={styles.body}>
          {shouldShowPercents && (
            <TradePercentRow
              percents={PERCENT_OPTIONS}
              isDisabled={!percentMaxAmount}
              formatPercent={formatPercent}
              onSelect={handlePercentClick}
            />
          )}
          {renderCounterRow()}
          <div className={styles.footer}>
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
              isEstimating={isCardMode ? !isBuy && (cardMax.isLoading || isCardMaxPending) : isEstimating}
              isNotEnoughNative={!isCardMode && !isEnoughNative}
              isAmountGreaterThanBalance={!isCardMode && isAmountGreaterThanBalance}
              hasInsufficientFeeError={!isCardMode && hasInsufficientFeeError}
              dieselStatus={isCardMode ? undefined : dieselStatus}
              isSending={isLoading}
              isPriceImpactError={!isCardMode && isPriceImpactError}
              canSubmit={canSubmit}
              errorType={isCardMode ? undefined : errorType}
              limits={limits}
              label={buttonLabel}
              errorText={cardErrorText}
              kind={isBuy ? 'green' : 'red'}
            />
          </div>
        </div>
      </form>
      <TokenTradeSlippageModal isOpen={isSlippageModalOpen} slippage={slippage} onClose={closeSlippageModal} />
      <Modal
        isOpen={isPriceImpactModalShown}
        isCompact
        title={lang('The exchange rate is below market value!', { value: `${priceImpact ?? 0}%` })}
        titleClassName={styles.priceImpactModalTitle}
        onClose={closePriceImpactModal}
      >
        <p className={modalStyles.text}>
          {lang('We do not recommend to perform an exchange, try to specify a lower amount.')}
        </p>
        <div className={modalStyles.buttons}>
          <Button className={modalStyles.button} onClick={closePriceImpactModal}>{lang('Cancel')}</Button>
          <Button isDestructive className={modalStyles.button} onClick={handlePriceImpactConfirm}>
            {lang('Trade')}
          </Button>
        </div>
      </Modal>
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
      const account = selectCurrentAccount(global);

      return {
        currentSwap: global.currentSwap,
        tokens: selectSwapTokens(global),
        swapType: selectSwapType(global),
        isGaslessPreferred: selectIsGaslessPreferred(global),
        baseCurrency: global.settings.baseCurrency,
        currencyRates: global.currencyRates,
        cardCurrencies: selectTradeCardCurrencies(global),
        accountId: selectCurrentAccountId(global),
        accountTitle: account?.title,
        hasMultipleAccounts: selectHasMultipleAccounts(global),
        areProviderTermsAccepted: selectAreProviderTermsAccepted(global),
        cexProviderName: selectCurrentCexProviderName(global),
      };
    },
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(TokenTrade),
);

/** Before the first quote arrives, the rate is taken from the token prices */
function buildSwapExchangeRate(
  tokenIn?: UserSwapToken,
  tokenOut?: UserSwapToken,
  amountIn?: string,
  amountOut?: string,
) {
  const priceIn = tokenIn ? getTradePriceUsd(tokenIn) : 0;
  const priceOut = tokenOut ? getTradePriceUsd(tokenOut) : 0;
  const priceRate = priceIn && priceOut
    ? String(priceIn / priceOut)
    : undefined;
  const rate = getSwapRate(amountIn, amountOut, tokenIn, tokenOut, true)
    ?? (priceRate ? getSwapRate('1', priceRate, tokenIn, tokenOut, true) : undefined);

  return rate && `${rate.firstCurrencySymbol} ≈ ${rate.price} ${rate.secondCurrencySymbol}`;
}
