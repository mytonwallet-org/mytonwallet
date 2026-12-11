import React, { memo, useEffect, useMemo, useRef } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type {
  ApiBalanceByTokenId,
  ApiBaseCurrency,
  ApiChain,
  ApiCurrencyRates,
  ApiPerpsAccountPosition,
  ApiPerpsDepositAsset,
  ApiPerpsMarketAsset,
  ApiSwapAsset,
  ApiTokenWithPrice,
} from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState, UserToken } from '../../../global/types';
import type { TokenType } from '../../../util/tokenSearch';

import { ARBITRUM, ARBITRUM_USDC_MAINNET } from '../../../config';
import { Big } from '../../../lib/big.js';
import {
  getPerpsChargedAmount, hasPerpsAmount, isPerpsAmountEqual, isPerpsNumber, isRetryablePerpsPreviewError,
} from '../../../global/helpers/perps';
import {
  buildUserTokenFromTokenInfo,
  selectCurrentAccount,
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsPosition,
  selectCurrentAccountState,
  selectCurrentAccountTokenBalance,
  selectIsSwapDisabled,
  selectPerpsCurrency,
} from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { getIsSupportedChain } from '../../../util/chain';
import { fromDecimal } from '../../../util/decimals';
import { stopEvent } from '../../../util/domEvents';
import { formatNumber, formatPercent, formatSignedPercent } from '../../../util/formatNumber';
import { vibrate } from '../../../util/haptics';
import { animateContentShift, animateFadeIn } from '../../../util/layoutChangeAnimation';
import { findNearDepositBalance, getNearDepositTokenIds } from '../../../util/nearDeposit';
import resolveSlideTransitionName from '../../../util/resolveSlideTransitionName';
import {
  formatLeverage,
  formatPerpsMoney,
  formatPerpsMoneyRounded,
  formatPerpsQuantity,
  formatPerpsRoundedNumber,
  getPerpsAssetName,
  getPerpsErrorText,
} from '../helpers/formatPerps';
import { findDepositAssetWorthMore } from '../helpers/perpsFunding';

import useEffectWithPrevDeps from '../../../hooks/useEffectWithPrevDeps';
import useFlag from '../../../hooks/useFlag';
import useHeightChange from '../../../hooks/useHeightChange';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import usePerpsAmountInput from '../hooks/usePerpsAmountInput';
import usePerpsTradeQuotes from '../hooks/usePerpsTradeQuotes';

import TokenSelector from '../../common/TokenSelector';
import TradeCounterRow from '../../swap/TradeCounterRow';
import TradeNotice from '../../swap/TradeNotice';
import TradePercentRow from '../../swap/TradePercentRow';
import Button from '../../ui/Button';
import Transition from '../../ui/Transition';
import AmountInput from './AmountInput';
import FormHeader from './FormHeader';
import FundingNotice, { getPerpsFundingBlock } from './FundingNotice';
import LeverageModal from './LeverageModal';

import tradeStyles from '../../swap/TokenTrade.module.scss';
import modalStyles from '../../ui/Modal.module.scss';
import styles from './TradeForm.module.scss';

interface OwnProps {
  isActive: boolean;
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
}

interface StateProps {
  position?: ApiPerpsAccountPosition;
  usdcBalance: bigint;
  ethBalance: bigint;
  /** The USDC on the Hyperliquid balance that an order in the `dex` of the market can post as margin */
  spendableUsdc?: string;
  /** Origin tokens from `GET /perps/depositAssets`, loaded when this form opens */
  depositAssets?: ApiPerpsDepositAsset[];
  balancesByTokenId?: ApiBalanceByTokenId;
  availableChains?: Partial<Record<ApiChain, unknown>>;
  tokensByTokenId: Record<string, ApiTokenWithPrice>;
  swapAssetsByTokenId: Record<string, ApiSwapAsset>;
  isSwapDisabled: boolean;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  currency: PerpsCurrency;
}

const enum Slide {
  Form,
  Tokens,
}

// The badge tells USDC on the Hyperliquid balance from USDC in the Arbitrum wallet
const HYPERLIQUID_USDC = { ...ARBITRUM_USDC_MAINNET, chain: 'hyperliquid' as const };
const ARBITRUM_USDC_TOKEN: ApiTokenWithPrice = { ...ARBITRUM_USDC_MAINNET, percentChange24h: 0 };

const OPEN_FRACTIONS = [25, 50, 100];
// Changes of the current collateral
const EDIT_FRACTIONS = [-25, -5, 5, 25];
// A longer market name gives way to its ticker in the title
const MAX_TITLE_NAME_LENGTH = 12;
const SCROLL_CONTAINER_SELECTOR = '.custom-scroll';

/** The form of a new position and of a change of an open one, where the amount is the collateral it gets */
function TradeForm({
  isActive, trade, asset, position, usdcBalance, ethBalance, spendableUsdc, depositAssets, balancesByTokenId,
  availableChains, tokensByTokenId, swapAssetsByTokenId, isSwapDisabled, baseCurrency, currencyRates, currency,
}: OwnProps & StateProps) {
  const {
    setPerpsTradeAmount, applyPerpsTradeFraction, resetPerpsTradeAmount, preparePerpsTrade,
    loadPerpsTradePreview, loadPerpsFundingRequirements, setPerpsTradeFundingSource, showDialog, cancelPerpsTrade,
    startSwap,
  } = getActions();
  const lang = useLang();

  const topCardRef = useRef<HTMLDivElement>();
  const noticeRef = useRef<HTMLDivElement>();
  const bodyRef = useRef<HTMLDivElement>();
  const footerRef = useRef<HTMLDivElement>();

  const [isLeverageModalOpen, openLeverageModal, closeLeverageModal] = useFlag();
  const [isPickerOpen, openPicker, closePicker] = useFlag();

  const {
    kind, side, amount, leverage, preview, funding, fundingError, error, errorDetails, isPreparing, isPreviewLoading,
    isFundingLoading,
  } = trade;
  const isEdit = kind === 'edit';
  const symbol = asset?.symbol ?? '';
  const assetName = asset ? getPerpsAssetName(asset) : symbol;
  const isAmountChanged = isEdit && !isPerpsAmountEqual(amount, trade.currentAmount);
  const fundingBlock = useMemo(
    () => funding && getPerpsFundingBlock(lang, funding, currency, isEdit),
    [lang, funding, currency, isEdit],
  );

  const fractions = isEdit ? EDIT_FRACTIONS : OPEN_FRACTIONS;
  // A reduce returns the margin to the wallet. The typed amount reveals a reduce before the preview loads, as on
  // Android.
  const isReducing = isAmountChanged && isPerpsNumber(amount) && Big(amount).lt(trade.currentAmount!);
  const depositAsset = trade.depositTokenId && !isReducing
    ? depositAssets?.find((item) => item.tokenId === trade.depositTokenId)
    : undefined;
  const depositBuyToken = useMemo(() => {
    if (error !== 'PerpsInsufficientDeposit' || !depositAsset || isSwapDisabled) return undefined;

    return getNearDepositTokenIds(depositAsset).map((tokenId) => swapAssetsByTokenId[tokenId]).find(Boolean);
  }, [error, depositAsset, isSwapDisabled, swapAssetsByTokenId]);

  usePerpsTradeQuotes(
    trade,
    isActive,
    usdcBalance,
    ethBalance,
    depositAsset && balancesByTokenId ? findNearDepositBalance(balancesByTokenId, depositAsset) : 0n,
    isLeverageModalOpen || isPickerOpen,
    Boolean(fundingBlock),
  );
  const amountInput = usePerpsAmountInput(amount, currency, (value) => setPerpsTradeAmount({ amount: value ?? '' }));
  const availableCollateral = funding?.availableCollateral;
  const canUseFractions = isEdit ? hasPerpsAmount(amountInput.value)
    : !fundingBlock && isPerpsNumber(availableCollateral) && Big(availableCollateral).gt(0);
  const isChanged = !isEdit || isAmountChanged;
  const hasAmount = hasPerpsAmount(amount);
  // An unchanged position has nothing to review, as on iOS
  const canReview = Boolean(asset && preview && preview.kind !== 'unchanged')
    && !error && !fundingError && !fundingBlock && isChanged && hasAmount;
  const isIdle = !preview && !isPreviewLoading && !error && !fundingError;
  const hasNotice = Boolean(fundingBlock || error || fundingError);
  const isFromBalance = trade.fundingSource === 'balance';
  const fundingValue = trade.depositTokenId ?? trade.fundingSource ?? 'bridge';

  const pickerTokens = useMemo(
    () => buildPickerTokens(
      depositAssets, balancesByTokenId, availableChains, tokensByTokenId, baseCurrency, currencyRates,
    ),
    [depositAssets, balancesByTokenId, availableChains, tokensByTokenId, baseCurrency, currencyRates],
  );
  const pickerBalance = useMemo(() => {
    if (!isPerpsNumber(spendableUsdc) || !Big(spendableUsdc).gt(0)) return undefined;

    const usdc = resolveArbitrumUsdc(tokensByTokenId);
    const balance = fromDecimal(Big(spendableUsdc).round(usdc.decimals, Big.roundDown).toString(), usdc.decimals);

    return {
      title: lang('PerpsBalance'),
      token: buildUserTokenFromTokenInfo(
        { ...usdc, chain: HYPERLIQUID_USDC.chain, label: undefined }, balance, baseCurrency, currencyRates,
      ),
    };
  }, [lang, spendableUsdc, tokensByTokenId, baseCurrency, currencyRates]);
  const canPickFunding = !isReducing && (
    (Boolean(pickerBalance) && fundingValue !== 'balance')
    || pickerTokens.some(({ tokenId }) => getWalletFundingValue(tokenId) !== fundingValue)
  );

  const canPreselectDeposit = isActive && (kind === 'open' || kind === 'edit') && !isReducing
    && !trade.hasSelectedFundingSource && !trade.depositTokenId && (trade.fundingSource ?? 'bridge') === 'bridge';
  useEffect(() => {
    if (!canPreselectDeposit || !depositAssets?.length) return;

    const depositTokenId = findDepositAssetWorthMore(
      depositAssets, balancesByTokenId, availableChains, tokensByTokenId,
    );
    if (depositTokenId) setPerpsTradeFundingSource({ depositTokenId, isAutomatic: true });
  }, [canPreselectDeposit, depositAssets, balancesByTokenId, availableChains, tokensByTokenId]);

  const payToken = useMemo(() => (
    (depositAsset && resolveDepositToken(depositAsset, tokensByTokenId))
    ?? (isFromBalance ? HYPERLIQUID_USDC : ARBITRUM_USDC_MAINNET)
  ), [depositAsset, isFromBalance, tokensByTokenId]);

  // A notice fades in, and the controls below the top card slide there from their old place when it changes the height
  // of the card. The button stays at the bottom of the form.
  useEffectWithPrevDeps(([prevHasNotice]) => {
    if (hasNotice && prevHasNotice === false && noticeRef.current) animateFadeIn(noticeRef.current);
  }, [hasNotice]);

  const handleTopCardHeightChange = useLastCallback((prevHeight: number, nextHeight: number) => {
    for (
      let element = bodyRef.current!.firstElementChild;
      element && element !== footerRef.current;
      element = element.nextElementSibling
    ) {
      animateContentShift(element as HTMLElement, SCROLL_CONTAINER_SELECTOR, prevHeight - nextHeight);
    }
  });

  useHeightChange(topCardRef, handleTopCardHeightChange);

  const handleFundingRetry = useLastCallback(() => {
    loadPerpsFundingRequirements();
  });

  const handlePreviewRetry = useLastCallback(() => {
    loadPerpsTradePreview();
  });

  const handleBuyDeposit = useLastCallback(() => {
    if (depositBuyToken && !fundingBlock) startSwap({ tokenOutId: depositBuyToken.tokenId });
  });

  const handleClearClick = useLastCallback(() => {
    setPerpsTradeAmount({ amount: '' });
  });

  const handleTokenSelect = useLastCallback(({ tokenId, chain }: TokenType) => {
    const value = tokenId === HYPERLIQUID_USDC.tokenId && chain === HYPERLIQUID_USDC.chain
      ? 'balance'
      : getWalletFundingValue(tokenId);

    if (value === 'bridge' || value === 'balance') {
      setPerpsTradeFundingSource({ fundingSource: value });
      return;
    }

    setPerpsTradeFundingSource({ depositTokenId: value });
  });

  const handlePositionSizeHelp = useLastCallback(() => {
    showDialog({ title: lang('Position Size'), message: lang('PerpsPositionSizeApproximation') });
  });

  const handleFractionClick = useLastCallback((fraction: number) => {
    vibrate();
    if (isEdit) amountInput.adjustAmount(fraction);
    else applyPerpsTradeFraction({ fraction });
  });

  const handleSubmit = useLastCallback((e: React.FormEvent | React.UIEvent) => {
    stopEvent(e);
    if (!canReview || isPreparing) return;

    vibrate();
    preparePerpsTrade();
  });

  function getTitle() {
    if (isEdit) return lang(side === 'long' ? '$perps_edit_long' : '$perps_edit_short', { asset: symbol }) as string;

    const titleName = assetName.length > MAX_TITLE_NAME_LENGTH ? symbol : assetName;

    return lang(side === 'long' ? '$perps_order_long' : '$perps_order_short', { asset: titleName }) as string;
  }

  // An error waits in a notice below the position details. A temporary estimate failure and a failed load of the
  // payment requirements can be retried, while any other error of the estimate stays until the form changes.
  function renderErrorNotice() {
    if (fundingBlock || (!error && !fundingError)) return undefined;

    const canRetry = !error || isRetryablePerpsPreviewError(error);
    const actionTitle = depositBuyToken ? lang('Buy %token%', { token: depositBuyToken.symbol })
      : canRetry ? lang('Retry') : undefined;
    const payment = kind === 'open' && depositAsset
      ? { symbol: payToken.symbol, priceUsd: depositAsset.priceUsd }
      : undefined;

    return (
      <TradeNotice
        ref={noticeRef}
        message={getPerpsErrorText(lang, error ?? fundingError, errorDetails, payment)}
        actionTitle={actionTitle}
        className={styles.errorNotice}
        onActionClick={depositBuyToken ? handleBuyDeposit : error ? handlePreviewRetry : handleFundingRetry}
      />
    );
  }

  // The payment notice takes the place of the position details and the leverage, as the order waits for the funds
  function renderFundingNotice() {
    return (
      <div ref={noticeRef} className={buildClassName(styles.fundingNoticeSlot, isEdit && styles.edit)}>
        <FundingNotice block={fundingBlock!} />
      </div>
    );
  }

  function renderLeverageButton() {
    return (
      <button
        type="button"
        className={styles.leverageButton}
        onClick={openLeverageModal}
      >
        {lang('$perps_leverage_value', { value: formatLeverage(leverage) })}
        <i className={buildClassName(styles.leverageCaret, 'icon-expand')} aria-hidden />
      </button>
    );
  }

  // The figures of a new amount wait for its quote, while the current position shows its own
  function renderDetails() {
    const isCurrentPosition = isEdit && !isAmountChanged;
    const notional = preview?.notional ?? (isCurrentPosition ? position?.raw.positionValue : undefined);
    const isPositionSizeEstimated = !isCurrentPosition && isPerpsNumber(notional);
    const positionSizeLabel = lang('Position Size');
    const positionSize = (
      <span className={styles.positionSize}>
        <span className={styles.detailsText}>{positionSizeLabel}:</span>
        <bdi className={styles.positionSizeValue}>
          {formatPerpsMoneyRounded(notional, currency)}
        </bdi>
        {isPositionSizeEstimated && (
          <button
            type="button"
            className={styles.positionSizeHelp}
            aria-label={positionSizeLabel}
            aria-haspopup="dialog"
            onClick={handlePositionSizeHelp}
          >
            <i className="icon-question" aria-hidden />
          </button>
        )}
      </span>
    );

    if (!isEdit) {
      return fundingBlock ? renderFundingNotice() : (
        <div className={styles.details}>
          {renderLeverageButton()}
          {notional !== undefined && positionSize}
        </div>
      );
    }

    const liquidationPrice = (isCurrentPosition ? position?.raw.liquidationPx : preview?.estimatedLiquidationPrice)
      ?? undefined;
    const liquidationText = `${lang('Liquidation Price')}: ${formatPerpsMoney(liquidationPrice, currency)}`;

    return (
      <>
        {/* The line keeps its place while it is empty, so the details below do not move */}
        <div className={styles.current}>
          {isAmountChanged && (
            <>
              {lang('Current:')}{' '}
              <span className={styles.currentValue}>{formatPerpsMoney(trade.currentAmount, currency)}</span>
            </>
          )}
        </div>
        {fundingBlock ? renderFundingNotice() : (
          <div className={buildClassName(styles.details, styles.detailsEdit)}>
            <span className={styles.detailsText}>{liquidationText}</span>
            {positionSize}
          </div>
        )}
      </>
    );
  }

  function getCoinText() {
    const size = preview?.size ?? (isEdit && !isAmountChanged ? position?.size : undefined);
    if (size !== undefined) return formatPerpsQuantity(symbol, size);

    // An empty field converts to zero coins, and a typed amount waits for its quote with the coins hidden
    return isIdle && !hasAmount ? formatPerpsQuantity(symbol, '0') : undefined;
  }

  function renderPayRow() {
    if (preview?.kind === 'reduce') {
      const { estimatedReceiveAmount } = preview;

      return (
        <TradeCounterRow
          token={ARBITRUM_USDC_MAINNET}
          label={lang('You Receive')}
          amount={estimatedReceiveAmount !== undefined ? formatPerpsRoundedNumber(estimatedReceiveAmount) : undefined}
          symbol={ARBITRUM_USDC_MAINNET.symbol}
        />
      );
    }

    const isPaying = !isEdit || preview?.kind === 'increase';
    // A Near Intents payment is the origin amount the quote names. The field above stays the dollar deposit.
    const paymentAmount = depositAsset
      ? preview?.nearIntents?.amountIn
      : (isPaying && preview ? getPerpsChargedAmount(preview) : undefined);

    return (
      <TradeCounterRow
        token={payToken}
        label={lang(isPaying ? 'You Pay' : 'You Pay or Receive')}
        amount={paymentAmount !== undefined ? formatNumber(paymentAmount) : undefined}
        symbol={payToken.symbol}
        isLabelMuted={!isPaying}
        hasCaret={canPickFunding}
        onClick={canPickFunding ? openPicker : undefined}
      />
    );
  }

  function renderForm() {
    return (
      <form className={tradeStyles.form} onSubmit={handleSubmit}>
        <div ref={topCardRef} className={tradeStyles.topCard}>
          <FormHeader title={getTitle()} asset={asset} preview={preview} isEdit={isEdit} />
          <div className={tradeStyles.amountArea}>
            <AmountInput
              value={amountInput.value}
              decimals={amountInput.decimals}
              currency={currency}
              coinText={getCoinText()}
              canReset={isAmountChanged}
              canClear={!isEdit}
              onChange={amountInput.onChange}
              onSubmit={handleSubmit}
              onClear={handleClearClick}
              onReset={resetPerpsTradeAmount}
            />
            {renderDetails()}
            {renderErrorNotice()}
          </div>
        </div>
        <div ref={bodyRef} className={tradeStyles.body}>
          <TradePercentRow
            percents={fractions}
            isDisabled={!canUseFractions}
            formatPercent={isEdit ? formatSignedPercent : formatPercent}
            onSelect={handleFractionClick}
          />
          {renderPayRow()}
          <div ref={footerRef} className={tradeStyles.footer}>
            <Button
              isPrimary
              isSubmit
              isDisabled={!canReview}
              isLoading={isPreparing || (isPreviewLoading && !preview && !error) || (isFundingLoading && !fundingBlock)}
              className={modalStyles.buttonFullWidth}
            >
              {fundingBlock?.buttonText ?? (
                error === 'PerpsInsufficientBalance' || error === 'PerpsInsufficientUsdc'
                  ? lang('Not Enough %symbol%', { symbol: ARBITRUM_USDC_MAINNET.symbol })
                  : lang('Review')
              )}
            </Button>
          </div>
        </div>
      </form>
    );
  }

  function renderSlide(isSlideActive: boolean, _: boolean, currentKey: Slide) {
    if (currentKey === Slide.Tokens) {
      return (
        <TokenSelector
          isActive={isActive && isSlideActive}
          tradeDirection="buy"
          accountTokens={pickerTokens}
          externalBalance={pickerBalance}
          onTokenSelect={handleTokenSelect}
          onBack={closePicker}
          onClose={cancelPerpsTrade}
        />
      );
    }

    return renderForm();
  }

  return (
    <>
      <Transition
        name={resolveSlideTransitionName()}
        slideClassName={modalStyles.transitionSlide}
        activeKey={isPickerOpen ? Slide.Tokens : Slide.Form}
      >
        {renderSlide}
      </Transition>
      {asset && !isEdit && (
        <LeverageModal
          isOpen={isLeverageModalOpen}
          trade={trade}
          asset={asset}
          currency={currency}
          onClose={closeLeverageModal}
        />
      )}
    </>
  );
}

export default memo(withGlobal<OwnProps>((global, { trade, asset }): StateProps => ({
  position: selectCurrentAccountPerpsPosition(global, trade.assetId),
  usdcBalance: selectCurrentAccountTokenBalance(global, ARBITRUM_USDC_MAINNET.tokenId),
  ethBalance: selectCurrentAccountTokenBalance(global, ARBITRUM.tokenId),
  spendableUsdc: asset && selectCurrentAccountPerps(global)?.snapshot?.spendableUsdcByDex?.[asset.dex],
  depositAssets: global.perps.depositAssets,
  balancesByTokenId: selectCurrentAccountState(global)?.balances?.byTokenId,
  availableChains: selectCurrentAccount(global)?.byChain,
  tokensByTokenId: global.tokenInfo.byTokenId,
  swapAssetsByTokenId: global.swapTokenInfo.byTokenId,
  isSwapDisabled: selectIsSwapDisabled(global),
  baseCurrency: global.settings.baseCurrency,
  currencyRates: global.currencyRates,
  currency: selectPerpsCurrency(global),
}))(TradeForm));

function getWalletFundingValue(tokenId: string) {
  return tokenId === ARBITRUM_USDC_MAINNET.tokenId ? 'bridge' : tokenId;
}

function buildPickerTokens(
  depositAssets: ApiPerpsDepositAsset[] = [],
  balancesByTokenId: ApiBalanceByTokenId = {},
  availableChains: Partial<Record<ApiChain, unknown>> = {},
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
): UserToken[] {
  const usdc = resolveArbitrumUsdc(tokensByTokenId);
  const tokens = [
    buildUserTokenFromTokenInfo(usdc, balancesByTokenId[usdc.tokenId] ?? 0n, baseCurrency, currencyRates),
  ];
  for (const asset of depositAssets) {
    if (getNearDepositTokenIds(asset).includes(ARBITRUM_USDC_MAINNET.tokenId)) continue;

    const token = resolveDepositToken(asset, tokensByTokenId);
    if (!token || !(token.chain in availableChains)) continue;

    tokens.push(buildUserTokenFromTokenInfo(
      token, findNearDepositBalance(balancesByTokenId, asset), baseCurrency, currencyRates,
    ));
  }

  return tokens;
}

function resolveDepositToken(
  asset: ApiPerpsDepositAsset,
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
): ApiTokenWithPrice | undefined {
  const known = tokensByTokenId[asset.tokenId];
  if (known) return fillMissingPrice(known, asset.priceUsd);
  if (!getIsSupportedChain(asset.blockchain)) return undefined;

  return {
    name: asset.name || asset.symbol,
    symbol: asset.symbol,
    chain: asset.blockchain,
    tokenId: asset.tokenId,
    decimals: asset.decimals,
    priceUsd: asset.priceUsd,
    percentChange24h: 0,
    image: asset.image || undefined,
    tokenAddress: asset.contract,
  };
}

function resolveArbitrumUsdc(tokensByTokenId: Record<string, ApiTokenWithPrice>) {
  const known = tokensByTokenId[ARBITRUM_USDC_MAINNET.tokenId];

  return known ? fillMissingPrice(known, ARBITRUM_USDC_TOKEN.priceUsd) : ARBITRUM_USDC_TOKEN;
}

function fillMissingPrice(token: ApiTokenWithPrice, priceUsd: number): ApiTokenWithPrice {
  return token.priceUsd > 0 || !(priceUsd > 0) ? token : { ...token, priceUsd };
}
