import React, { memo, useEffect, useMemo } from '../../../../lib/teact/teact';
import { getActions, getGlobal, withGlobal } from '../../../../global';

import type { ApiChain, ApiSwapActivity, ApiSwapAsset, ApiTokenWithPrice } from '../../../../api/types';
import type { Account, Theme } from '../../../../global/types';
import { SwapType } from '../../../../global/types';

import {
  ANIMATED_STICKER_TINY_ICON_PX,
  ANIMATION_END_DELAY,
  ANIMATION_LEVEL_MIN,
  CEX_WAITING_DEADLINE,
} from '../../../../config';
import { resolveSwapAsset } from '../../../../global/helpers';
import {
  selectCurrentAccount,
  selectCurrentAccountState,
  selectIsCurrentAccountReadOnly,
} from '../../../../global/selectors';
import { getIsActivityPendingForUser, getShouldSkipSwapWaitingStatus } from '../../../../util/activities';
import { getTonAggregatedSwapDetailsTraceId } from '../../../../util/activities/tonDetails';
import buildClassName from '../../../../util/buildClassName';
import { getChainTitle, getIsSupportedChain } from '../../../../util/chain';
import { formatFullDay, formatTime } from '../../../../util/dateFormat';
import { formatCurrencyExact } from '../../../../util/formatNumber';
import { shareUrl } from '../../../../util/share';
import { getCexExternalExchangeId, getCexTrackingUrl } from '../../../../util/swap/cex';
import getChainNetworkName from '../../../../util/swap/getChainNetworkName';
import { getIsInternalSwap, getSwapType } from '../../../../util/swap/getSwapType';
import { getLifiReceivedToken } from '../../../../util/swap/lifiHistory';
import { getSwapTransactionIdRows } from '../../../../util/swap/transactionIds';
import { getChainByTokenId } from '../../../../util/tokens';
import { getExplorerTransactionUrl, getViewTransactionUrl } from '../../../../util/url';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';

import useAppTheme from '../../../../hooks/useAppTheme';
import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import usePrevDuringAnimation from '../../../../hooks/usePrevDuringAnimation';
import useQrCode from '../../../../hooks/useQrCode';

import CexSupportText from '../../../common/CexSupportText';
import Countdown from '../../../common/Countdown';
import SwapTokensInfo from '../../../common/SwapTokensInfo';
import TransactionFee from '../../../common/TransactionFee';
import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';
import InteractiveTextField from '../../../ui/InteractiveTextField';
import Modal, { CLOSE_DURATION, CLOSE_DURATION_PORTRAIT } from '../../../ui/Modal';
import ModalHeader from '../../../ui/ModalHeader';

import modalStyles from '../../../ui/Modal.module.scss';
import styles from './TransactionModal.module.scss';

const cexSupportClassNames = {
  description: styles.cexDescription,
  descriptionBold: styles.cexDescriptionBold,
  supportContact: styles.cexSupportContact,
};

type StateProps = {
  accountChains?: Account['byChain'];
  activity?: ApiSwapActivity;
  swapTokensByTokenId?: Record<string, ApiSwapAsset>;
  tokensByTokenId?: Record<string, ApiTokenWithPrice>;
  theme: Theme;
  isSwapDisabled?: boolean;
  isSensitiveDataHidden?: true;
  isTestnet?: boolean;
  selectedExplorerIds?: Partial<Record<ApiChain, string>>;
};

const CEX_EXPIRE_CHECK_STATUSES = new Set(['new', 'waiting']);
const CEX_PENDING_STATUSES = new Set(['new', 'waiting', 'confirming', 'exchanging', 'sending']);
const CEX_ERROR_STATUSES = new Set(['failed', 'expired', 'refunded', 'overdue']);
const ONCHAIN_ERROR_STATUSES = new Set(['failed', 'expired']);

function SwapActivityModal({
  activity,
  tokensByTokenId,
  swapTokensByTokenId,
  theme,
  accountChains,
  isSwapDisabled,
  isSensitiveDataHidden,
  isTestnet,
  selectedExplorerIds,
}: StateProps) {
  const {
    fetchActivityDetails,
    startSwap,
    closeActivityInfo,
    showTokenActivity,
    openTransactionInfo,
  } = getActions();

  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const isOpen = Boolean(activity);
  const animationLevel = getGlobal().settings.animationLevel;
  const animationDuration = animationLevel === ANIMATION_LEVEL_MIN
    ? 0
    : (isPortrait ? CLOSE_DURATION_PORTRAIT : CLOSE_DURATION) + ANIMATION_END_DELAY;
  const renderedActivity = usePrevDuringAnimation(activity, animationDuration);
  const appTheme = useAppTheme(theme);

  const {
    id,
    timestamp,
    networkFee = '0',
    shouldLoadDetails,
  } = renderedActivity ?? {};
  const { payinAddress, payoutAddress, payinExtraId } = renderedActivity?.cex || {};
  const aggregatedSwapDetailsTraceId = renderedActivity
    ? getTonAggregatedSwapDetailsTraceId(renderedActivity)
    : undefined;
  const isAggregatedSwap = Boolean(aggregatedSwapDetailsTraceId);

  let fromAmount = '0';
  let toAmount = '0';
  let isPending = true;
  let isError = false;
  let shouldRenderCexInfo = false;
  let isCexError = false;
  let isCexHold = false;
  let isCexWaiting = false;
  let isCexPending = false;
  let isExpired = false;
  let title = '';
  let titleBadge: string | undefined;
  let isTitleBadgeWarning = false;
  let cexErrorMessage = '';
  let isCountdownFinished = false;

  const fromToken = useMemo(() => {
    if (!renderedActivity?.from) return undefined;

    const prioritySwapToken = swapTokensByTokenId
      ? resolveSwapAsset(swapTokensByTokenId, renderedActivity.from)
      : undefined;
    if (prioritySwapToken) return prioritySwapToken;

    return tokensByTokenId ? resolveSwapAsset(tokensByTokenId, renderedActivity.from) : undefined;
  }, [renderedActivity?.from, swapTokensByTokenId, tokensByTokenId]);

  const toToken = useMemo(() => {
    if (!renderedActivity) return undefined;

    const prioritySwapToken = renderedActivity.to && swapTokensByTokenId
      ? resolveSwapAsset(swapTokensByTokenId, renderedActivity.to)
      : undefined;
    if (prioritySwapToken) return getLifiReceivedToken(renderedActivity, prioritySwapToken);

    const token = renderedActivity.to && tokensByTokenId
      ? resolveSwapAsset(tokensByTokenId, renderedActivity.to)
      : undefined;
    return getLifiReceivedToken(renderedActivity, token);
  }, [renderedActivity, swapTokensByTokenId, tokensByTokenId]);

  const isInternalSwap = getIsInternalSwap({
    from: fromToken, to: toToken, toAddress: payoutAddress, accountChains,
  });

  if (renderedActivity) {
    const { status, cex } = renderedActivity;
    fromAmount = renderedActivity.fromAmount;
    toAmount = renderedActivity.toAmount;

    if (cex) {
      isCountdownFinished = timestamp
        ? (timestamp + CEX_WAITING_DEADLINE - Date.now() < 0)
        : false;
      isExpired = CEX_EXPIRE_CHECK_STATUSES.has(cex.status) && isCountdownFinished;
      shouldRenderCexInfo = cex.status !== 'finished';
      isPending = !isExpired && CEX_PENDING_STATUSES.has(cex.status);
      isCexPending = isPending;
      isCexError = isExpired || CEX_ERROR_STATUSES.has(cex.status);
      isCexHold = cex.status === 'hold';
      isCexWaiting = cex.status === 'waiting'
        && !isExpired && !getShouldSkipSwapWaitingStatus(renderedActivity, accountChains ?? {});
    } else {
      isPending = getIsActivityPendingForUser(renderedActivity);
      isError = ONCHAIN_ERROR_STATUSES.has(status);
    }

    if (isPending) {
      title = lang('Swapping');
    } else if (isCexHold) {
      title = lang('$swap_action');
      titleBadge = lang('On Hold');
      isTitleBadgeWarning = true;
    } else if (isCexError) {
      const { status: cexStatus } = renderedActivity.cex ?? {};
      if (cexStatus === 'expired' || cexStatus === 'overdue') {
        title = lang('$swap_action');
        titleBadge = lang('Expired');
        cexErrorMessage = lang('You have not sent the coins to the specified address.');
      } else if (cexStatus === 'refunded') {
        title = lang('$swap_action');
        titleBadge = lang('Refunded');
        cexErrorMessage = lang('Exchange failed and coins were refunded to your wallet.');
      } else {
        title = lang('$swap_action');
        titleBadge = lang('Failed');
      }
    } else if (renderedActivity.lifi?.outcome === 'refunded') {
      title = lang('$swap_action');
      titleBadge = lang('Refunded');
      cexErrorMessage = lang('Exchange failed and coins were refunded to your wallet.');
      shouldRenderCexInfo = true;
    } else if (renderedActivity.lifi?.outcome === 'partial') {
      title = lang('Action Partially Completed');
    } else if (isError) {
      title = lang('$swap_action');
      titleBadge = lang('Failed');
    } else {
      title = lang('Swapped');
    }
  }

  const cexTransactionId = getCexExternalExchangeId(renderedActivity?.cex);
  const isCexTransactionIdInSupportInfo = shouldRenderCexInfo && (isCexHold || isCountdownFinished);

  const handleClose = useLastCallback(() => {
    closeActivityInfo({ id: id! });
  });

  const handleSwapClick = useLastCallback(() => {
    closeActivityInfo({ id: id! });
    startSwap({
      tokenInId: fromToken!.tokenId,
      tokenOutId: toToken!.tokenId,
      amountIn: fromAmount,
    });
  });

  const handleTokenClick = useLastCallback((tokenId: string) => {
    closeActivityInfo({ id: id! });
    showTokenActivity({ tokenId });
  });

  const swapTransactionInfo = renderedActivity ? getSwapTransactionIdRows(renderedActivity)[0] : undefined;
  const swapChain = swapTransactionInfo?.chain && getIsSupportedChain(swapTransactionInfo.chain)
    ? swapTransactionInfo.chain
    : undefined;

  const handleShareClick = useLastCallback(() => {
    if (!swapChain || !swapTransactionInfo?.hash) return;

    const url = getViewTransactionUrl(swapChain, swapTransactionInfo.hash, isTestnet);
    void shareUrl(url);
  });

  const handleViewDetails = useLastCallback(() => {
    if (!renderedActivity) return;

    const traceId = aggregatedSwapDetailsTraceId;
    const chain = getChainByTokenId(renderedActivity.from);

    if (!traceId || !chain) {
      return;
    }

    openTransactionInfo({ txId: traceId, chain });
  });

  useEffect(() => {
    if (id && shouldLoadDetails) fetchActivityDetails({ id });
  }, [id, shouldLoadDetails]);

  const modalTitle = useMemo(() => (
    <div className={styles.transactionHeader}>
      <div className={styles.headerTitle}>
        {title}
        {isPending && (
          <AnimatedIconWithPreview
            play={isOpen}
            size={ANIMATED_STICKER_TINY_ICON_PX}
            nonInteractive
            noLoop={false}
            tgsUrl={ANIMATED_STICKERS_PATHS[appTheme].iconClock}
            previewUrl={ANIMATED_STICKERS_PATHS[appTheme].preview.iconClock}
          />
        )}
        {!!titleBadge && (
          <span className={buildClassName(styles.headerTitle__badge, isTitleBadgeWarning && styles.warning)}>
            {titleBadge}
          </span>
        )}
      </div>
      {!!timestamp && (
        <div className={styles.headerDate}>
          {formatFullDay(lang.code!, timestamp)}, {formatTime(timestamp)}
        </div>
      )}
    </div>
  ), [appTheme, isOpen, isPending, isTitleBadgeWarning, lang.code, timestamp, title, titleBadge]);

  function renderFooterButton() {
    let isButtonVisible = true;
    let buttonText = 'Swap Again';

    if (renderedActivity?.lifi?.outcome === 'refunded' || renderedActivity?.lifi?.outcome === 'partial') {
      return undefined;
    }

    if (isCexWaiting) {
      return (
        <Button onClick={handleClose} className={buildClassName(styles.button, styles.swapFooterButton)}>
          {lang('Close')}
        </Button>
      );
    }

    if (isCexHold) {
      isButtonVisible = false;
    } else if (isCexError) {
      const { status: cexStatus } = renderedActivity?.cex ?? {};
      if (cexStatus === 'expired' || cexStatus === 'refunded' || cexStatus === 'overdue') {
        buttonText = 'Try Again';
      }
    }

    if (!isButtonVisible) {
      return undefined;
    }

    return (
      <Button onClick={handleSwapClick} className={buildClassName(styles.button, styles.swapFooterButton)}>
        {lang(buttonText)}
      </Button>
    );
  }

  function renderCexTransactionId(transactionId: string, copyNotification: string) {
    const trackingUrl = getCexTrackingUrl(renderedActivity!.cexLabel, renderedActivity!.cex!);

    return (
      <InteractiveTextField
        text={transactionId}
        textClassName={styles.cexTransactionId}
        addressUrl={trackingUrl}
        shareLink={trackingUrl}
        copyNotification={copyNotification}
        noSavedAddress
      />
    );
  }

  function renderSwapProviderId(transactionId: string) {
    const providerName = renderedActivity?.cex?.providerName;

    return (
      <div className={styles.textFieldWrapper}>
        <span className={styles.textFieldLabel}>
          {providerName ? lang('Swap ID for %provider%', { provider: providerName }) : lang('Swap ID')}
        </span>
        {renderCexTransactionId(transactionId, lang('Swap ID Copied'))}
      </div>
    );
  }

  function renderCexInformation() {
    if (isCexHold) {
      return (
        <div className={styles.textFieldWrapper}>
          <CexSupportText cex={renderedActivity?.cex} isHold classNames={cexSupportClassNames}>
            {cexTransactionId && renderCexTransactionId(cexTransactionId, lang('External Exchange ID Copied'))}
          </CexSupportText>
        </div>
      );
    }

    return (
      <div className={buildClassName(styles.textFieldWrapper, styles.swapSupportBlock)}>
        {cexErrorMessage && <span className={styles.errorCexMessage}>{cexErrorMessage}</span>}

        {isCexPending && (
          <span className={buildClassName(styles.cexDescription)}>
            {lang('Swaps like this usually take a few minutes. In rare cases, up to two hours.')}
          </span>
        )}
        {isCountdownFinished && (
          <CexSupportText cex={renderedActivity?.cex} classNames={cexSupportClassNames}>
            {cexTransactionId && renderCexTransactionId(cexTransactionId, lang('External Exchange ID Copied'))}
          </CexSupportText>
        )}
      </div>
    );
  }

  function renderMemo() {
    if (!payinExtraId) return undefined;

    return (
      <div className={styles.textFieldWrapper}>
        <span className={styles.textFieldLabel}>
          {lang('Memo')}
        </span>
        <InteractiveTextField
          address={payinExtraId}
          copyNotification={lang('Memo Copied')}
          noSavedAddress
          noExplorer
        />
      </div>
    );
  }

  function renderTransactionIds() {
    if (!renderedActivity) return undefined;

    const transactionIdRows = getSwapTransactionIdRows(renderedActivity);
    if (!transactionIdRows.length) return undefined;

    return transactionIdRows.map(({ label, hash, chain, traceId }) => {
      const transactionUrl = getExplorerTransactionUrl(
        chain,
        { hash, traceId },
        isTestnet,
        selectedExplorerIds?.[chain],
      );

      return (
        <div key={`${label}-${hash}`} className={styles.textFieldWrapper}>
          <span className={styles.textFieldLabel}>
            {lang(label)}
          </span>
          <InteractiveTextField
            noSavedAddress
            address={hash}
            addressUrl={transactionUrl}
            traceId={traceId}
            chain={chain}
            isTransaction
            copyNotification={lang('Transaction ID Copied')}
          />
        </div>
      );
    });
  }

  function renderFee() {
    if (!(Number(networkFee) || shouldLoadDetails) || !fromToken) {
      return undefined;
    }

    const terms = renderedActivity?.extra?.isGasless ? { token: networkFee } : { native: networkFee };

    return (
      <TransactionFee
        terms={terms}
        token={fromToken}
        precision={isPending ? 'approximate' : 'exact'}
        isLoading={shouldLoadDetails}
      />
    );
  }

  function renderAddress() {
    const isToWallet = renderedActivity
      && getSwapType(renderedActivity.from, renderedActivity.to, accountChains ?? {}) === SwapType.CrosschainToWallet;
    const address = isToWallet ? payinAddress : payoutAddress;
    const token = isToWallet ? fromToken : toToken;
    const chain = getIsSupportedChain(token?.chain) ? token.chain : undefined;

    if (!address) {
      return undefined;
    }

    const isOwnAddress = !!chain && accountChains?.[chain]?.address === address;
    const label = isToWallet
      ? lang('Address for %blockchain% transfer', { blockchain: token?.name })
      : lang(isOwnAddress ? 'Your %blockchain% Address' : 'Receiver %blockchain% Address', {
        blockchain: chain ? getChainTitle(chain) : token?.name,
      });

    return (
      <div className={styles.textFieldWrapper}>
        <span className={styles.textFieldLabel}>{label}</span>
        <InteractiveTextField
          chain={chain}
          address={address}
          copyNotification={lang('%chain% Address Copied', { chain: chain ? getChainTitle(chain) : '' }) as string}
          noSavedAddress
          noExplorer
          noDimming
        />
      </div>
    );
  }

  function renderSwapInfo() {
    if (isCexWaiting) {
      const chain = getIsSupportedChain(fromToken?.chain) ? fromToken.chain : undefined;

      return (
        <div className={styles.cexInfoBlock}>
          {renderFee()}
          <span className={styles.cexDescription}>{lang('$swap_cex_to_wallet_description', {
            value: (
              <span className={styles.cexDescriptionBold}>
                {formatCurrencyExact(fromAmount, fromToken?.symbol ?? '')}
              </span>
            ),
            blockchain: (
              <span className={styles.cexDescriptionBold}>
                {getChainNetworkName(fromToken?.chain)}
              </span>
            ),
            time: <Countdown timestamp={timestamp ?? 0} deadline={CEX_WAITING_DEADLINE} />,
          })}
          </span>
          <InteractiveTextField
            chain={chain}
            address={payinAddress}
            copyNotification={lang('%chain% Address Copied', { chain: chain ? getChainTitle(chain) : '' }) as string}
            noSavedAddress
            noExplorer
            noDimming
          />
          {renderMemo()}
          {payinAddress && !payinExtraId && <AddressQr isActive={isOpen} address={payinAddress} />}
        </div>
      );
    }

    return (
      <>
        {renderFee()}
        {!isInternalSwap && renderAddress()}
        {!isInternalSwap && renderMemo()}
      </>
    );
  }

  function renderContent() {
    const footerButton = !isSwapDisabled ? renderFooterButton() : undefined;

    const viewDetailsButton = isAggregatedSwap ? (
      <Button onClick={handleViewDetails} className={buildClassName(styles.button, styles.swapFooterButton)}>
        {lang('View details')}
      </Button>
    ) : undefined;

    const shouldRenderFooter = footerButton || viewDetailsButton;
    const shouldUseGridFooter = Boolean(footerButton && viewDetailsButton);

    return (
      <div className={modalStyles.transitionContent}>
        <SwapTokensInfo
          isSensitiveDataHidden={isSensitiveDataHidden}
          tokenIn={fromToken}
          amountIn={fromAmount}
          tokenOut={toToken}
          amountOut={toAmount}
          isError={isError || isCexError}
          onTokenClick={handleTokenClick}
        />
        <div className={styles.infoBlock}>
          {renderSwapInfo()}
          {shouldRenderCexInfo && renderCexInformation()}
          {renderTransactionIds()}
          {cexTransactionId && !isCexTransactionIdInSupportInfo && renderSwapProviderId(cexTransactionId)}
        </div>
        {shouldRenderFooter && (
          <div className={buildClassName(styles.footer, shouldUseGridFooter && styles.swapFooter)}>
            {viewDetailsButton}
            {footerButton}
          </div>
        )}
      </div>
    );
  }

  return (
    <Modal
      hasCloseButton
      isOpen={isOpen}
      onClose={handleClose}
    >
      <ModalHeader
        title={modalTitle}
        className={styles.modalTitle}
        onShareClick={swapChain && swapTransactionInfo?.hash ? handleShareClick : undefined}
        onClose={handleClose}
      />
      {renderContent()}
    </Modal>
  );
}

export default memo(
  withGlobal((global): StateProps => {
    const accountState = selectCurrentAccountState(global);
    const account = selectCurrentAccount(global);
    const { isSwapDisabled } = global.restrictions;
    const { theme, isSensitiveDataHidden, isTestnet } = global.settings;

    const id = accountState?.currentActivityId;
    const activity = id ? accountState?.activities?.byId[id] : undefined;

    return {
      activity: activity?.kind === 'swap' ? activity : undefined,
      swapTokensByTokenId: global.swapTokenInfo?.byTokenId,
      tokensByTokenId: global.tokenInfo.byTokenId,
      theme,
      accountChains: account?.byChain,
      isSwapDisabled: isSwapDisabled || isTestnet || selectIsCurrentAccountReadOnly(global),
      isSensitiveDataHidden,
      isTestnet,
      selectedExplorerIds: global.settings.selectedExplorerIds,
    };
  })(SwapActivityModal),
);
function AddressQr({ isActive, address }: { isActive: boolean; address: string }) {
  const { qrCodeRef, isInitialized } = useQrCode({
    address,
    isActive,
    hiddenClassName: styles.qrCodeHidden,
    hideLogo: true,
  });

  return <div className={buildClassName(styles.qrCode, !isInitialized && styles.qrCodeHidden)} ref={qrCodeRef} />;
}
