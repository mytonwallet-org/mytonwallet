import type { ElementRef, TeactNode } from '../../../../lib/teact/teact';
import React, { memo, useMemo } from '../../../../lib/teact/teact';

import type {
  ApiActivityPerpsDeposit,
  ApiBaseCurrency,
  ApiChain,
  ApiCurrencyRates,
  ApiNft,
  ApiStakingState,
  ApiSwapCexLabel,
  ApiTokenWithPrice,
  ApiToncoinStakingState,
  ApiTransactionActivity,
} from '../../../../api/types';
import type { Account, SavedAddress, Theme } from '../../../../global/types';
import type { LangFn } from '../../../../hooks/useLang';

import {
  ANIMATED_STICKER_TINY_ICON_PX,
  TONCOIN,
} from '../../../../config';
import {
  getIsActivityPending,
  getIsActivityPendingForUser,
  isOurStakingTransaction,
  isScamTransaction,
  PERPS_TRANSACTION_TYPES,
  shouldShowTransactionAddress,
} from '../../../../util/activities';
import { getAssetAmountFractionDigits } from '../../../../util/assetPrecision';
import { bigintAbs } from '../../../../util/bigint';
import buildClassName from '../../../../util/buildClassName';
import { getChainTitle } from '../../../../util/chain';
import { formatDuration, formatRelativeHumanDateTime, SECOND } from '../../../../util/dateFormat';
import { toDecimal } from '../../../../util/decimals';
import { formatBaseCurrencyAmount } from '../../../../util/formatNumber';
import { getLocalAddressName } from '../../../../util/getLocalAddressName';
import getTestId from '../../../../util/getTestId';
import { toNativeDigits } from '../../../../util/nativeDigits';
import { getIsTransactionWithPoisoning } from '../../../../util/poisoningHash';
import { shortenAddress } from '../../../../util/shortenAddress';
import { getIsNewStakeAllowed, getStakingStateStatus } from '../../../../util/staking';
import { getCexProviderName, getCexTrackingUrl } from '../../../../util/swap/cex';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';

import useAppTheme from '../../../../hooks/useAppTheme';
import useLang from '../../../../hooks/useLang';
import useTransactionDetails from '../../../../hooks/useTransactionDetails';

import GramDiamond from '../../../common/GramDiamond';
import HeroAmount from '../../../common/HeroAmount';
import ReserveKeyArticleLink from '../../../common/ReserveKeyArticleLink';
import TransactionAmount from '../../../common/TransactionAmount';
import TransactionFee from '../../../common/TransactionFee';
import NftInfo from '../../../transfer/NftInfo';
import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';
import IconWithTooltip from '../../../ui/IconWithTooltip';
import InteractiveTextField from '../../../ui/InteractiveTextField';

import transferStyles from '../../../transfer/Transfer.module.scss';
import modalStyles from '../../../ui/Modal.module.scss';
import styles from './TransactionModal.module.scss';

import quantumImg from '../../../../assets/settings/settings_quantum.svg';

interface OwnProps {
  transaction?: ApiTransactionActivity;
  tokensByTokenId?: Record<string, ApiTokenWithPrice>;
  savedAddresses?: SavedAddress[];
  nftsByAddress?: Record<string, ApiNft>;
  accounts?: Record<string, Account>;
  currentAccountId: string;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  theme: Theme;
  isTestnet?: boolean;
  isOpen?: boolean;
  isSensitiveDataHidden?: true;
  isViewMode?: boolean;
  isGramDiamondEnabled?: boolean;
  stakingStates?: ApiStakingState[];
  isLongUnstakeRequested?: boolean;
  encryptedComment?: string;
  decryptedComment?: string;
  canDecryptComment?: boolean;
  onDecryptComment?: NoneToVoidFunction;
  unstakeDate?: number;
  shouldRenderUnstakeTimer?: boolean;
  unstakeTimerRef?: ElementRef<HTMLDivElement>;
  shouldRenderTransactionId?: boolean;
  transactionIdRef?: ElementRef<HTMLDivElement>;
  forceShowAddress?: boolean;
  showBothAddresses?: boolean;
  className?: string;
  onSendClick?: NoneToVoidFunction;
  onStartStakingClick?: NoneToVoidFunction;
  onUnstakeMoreClick?: NoneToVoidFunction;
  onTokenClick?: (tokenId: string) => void;
  selectedExplorerIds?: Partial<Record<ApiChain, string>>;
}

const PERPS_DEPOSIT_CEX_LABEL: ApiSwapCexLabel = 'near-intents';

const RESERVE_KEY_ML_HASH_LABEL = 'ML-DSA hash';
const RESERVE_KEY_SLH_HASH_LABEL = 'SLH-DSA hash';

function TransactionInfo({
  transaction,
  tokensByTokenId,
  savedAddresses,
  nftsByAddress,
  accounts,
  currentAccountId,
  baseCurrency,
  currencyRates,
  theme,
  isTestnet,
  isOpen,
  isSensitiveDataHidden,
  isViewMode,
  isGramDiamondEnabled,
  stakingStates,
  isLongUnstakeRequested,
  encryptedComment,
  decryptedComment,
  canDecryptComment,
  onDecryptComment,
  unstakeDate,
  shouldRenderUnstakeTimer: shouldRenderUnstakeTimerProp,
  unstakeTimerRef,
  shouldRenderTransactionId: shouldRenderTransactionIdProp,
  transactionIdRef,
  forceShowAddress,
  showBothAddresses,
  className,
  onSendClick,
  onStartStakingClick,
  onUnstakeMoreClick,
  onTokenClick,
  selectedExplorerIds,
}: OwnProps) {
  const lang = useLang();
  const appTheme = useAppTheme(theme);

  const {
    comment,
    fee,
    isIncoming,
    nft,
    status,
    tokenId,
    token,
    chain,
    nativeToken,
    address,
    fromAddress,
    toAddress,
    isActivityWithHash,
    transactionHash,
    doesNftExist,
    amountDisplayMode,
    addressName,
    transactionUrl,
    amount,
  } = useTransactionDetails({
    transaction,
    tokensByTokenId,
    nftsByAddress,
    accounts,
    savedAddresses,
    currentAccountId,
    isTestnet,
    selectedExplorerIds,
  });

  const addressCopiedMessage = lang(
    '%chain% Address Copied', { chain: chain ? getChainTitle(chain) : '' },
  ) as string;

  const senderAddressName = useMemo(() => {
    if (!showBothAddresses || !chain || !fromAddress) return undefined;

    const localName = getLocalAddressName({
      address: fromAddress,
      chain,
      currentAccountId,
      accounts: accounts!,
      savedAddresses,
    });
    // `metadata?.name` applies to the counterparty, which is sender for incoming transactions
    return localName
      || getCurrentAccountDomain(accounts, currentAccountId, chain, fromAddress)
      || (isIncoming ? transaction?.metadata?.name : undefined);
  }, [
    showBothAddresses, chain, fromAddress, currentAccountId, accounts,
    savedAddresses, isIncoming, transaction?.metadata?.name,
  ]);

  const recipientAddressName = useMemo(() => {
    if (!showBothAddresses || !chain || !toAddress) return undefined;

    const localName = getLocalAddressName({
      address: toAddress,
      chain,
      currentAccountId,
      accounts: accounts!,
      savedAddresses,
    });
    // `metadata?.name` applies to the counterparty, which is recipient for outgoing transactions
    return localName
      || getCurrentAccountDomain(accounts, currentAccountId, chain, toAddress)
      || (!isIncoming ? transaction?.metadata?.name : undefined);
  }, [
    showBothAddresses, chain, toAddress, currentAccountId, accounts,
    savedAddresses, isIncoming, transaction?.metadata?.name,
  ]);

  const isOurStaking = transaction && isOurStakingTransaction(transaction);
  const isOurUnstaking = isOurStaking && transaction?.type === 'unstake';
  const isApproval = transaction?.type === 'approval';
  const isNftTransfer = Boolean(transaction?.nft);
  const isPerpsTransfer = PERPS_TRANSACTION_TYPES.has(transaction?.type);
  const perpsDeposit = transaction?.extra?.perpsDeposit;
  const isPending = transaction && getIsActivityPending(transaction);
  // The fee is final once the chain confirms the transfer, whatever the transfer still waits for
  const isFeeFinal = transaction ? !isPending : undefined;
  const isTransactionWithPoisoning = transaction && getIsTransactionWithPoisoning(transaction);
  const isScam = Boolean(transaction) && isScamTransaction(transaction);
  const shouldLoadDetails = transaction?.shouldLoadDetails;
  const reserveKeyRegistration = transaction?.reserveKeyRegistration;

  const stakingState = stakingStates?.find((staking): staking is ApiToncoinStakingState => {
    return staking.tokenId === TONCOIN.tokenId && staking.balance > 0n;
  });
  const stakingStatus = stakingState && getStakingStateStatus(stakingState);
  const shouldRenderTransactionId = shouldRenderTransactionIdProp ?? (isActivityWithHash && Boolean(transactionUrl));

  const startOfStakingCycle = stakingState?.start;
  const shouldRenderUnstakeTimer = shouldRenderUnstakeTimerProp ?? (
    transaction?.type === 'unstakeRequest'
    && startOfStakingCycle !== undefined
    && (stakingStatus === 'unstakeRequested' || isLongUnstakeRequested)
    && (transaction.timestamp ?? 0) >= startOfStakingCycle
  );

  function renderTransactionWithPoisoningWarning() {
    return (
      <div className={styles.scamWarning}>
        {lang('This address mimics another address that you previously interacted with.')}
      </div>
    );
  }

  function renderFee() {
    const isGaslessFee = Boolean(transaction?.extra?.isGasless && token);
    const feeToken = isGaslessFee ? token : nativeToken;

    if (!(fee || shouldLoadDetails) || !feeToken) {
      return undefined;
    }

    return (
      <TransactionFee
        terms={isGaslessFee ? { token: fee } : { native: fee }}
        token={feeToken}
        precision={isFeeFinal ? 'exact' : 'approximate'}
        isLoading={shouldLoadDetails}
        className={styles.feeField}
      />
    );
  }

  function renderEstimatedTime() {
    const formattedEta = transaction?.etaSeconds !== undefined && transaction.etaSeconds > 0 && status !== 'completed'
      ? toNativeDigits(formatUtxoEtaForModal(lang, transaction.etaSeconds))
      : undefined;

    if (!formattedEta) return undefined;

    return (
      <>
        <div className={transferStyles.label}>{lang('Estimated Time')}</div>
        <div className={styles.estimatedTime}>
          {formattedEta}
        </div>
      </>
    );
  }

  function renderComment() {
    if (!comment && !encryptedComment) {
      return undefined;
    }

    const spoiler = encryptedComment
      ? lang('Message is encrypted')
      : isScam
        ? lang('Scam comment is hidden.')
        : undefined;

    return (
      <>
        <div className={transferStyles.label}>{lang('Comment')}</div>
        <InteractiveTextField
          text={encryptedComment ? decryptedComment : comment}
          spoiler={spoiler}
          spoilerRevealText={encryptedComment ? (canDecryptComment ? lang('Decrypt') : undefined) : lang('Display')}
          onSpoilerReveal={canDecryptComment ? onDecryptComment : undefined}
          copyNotification={lang('Comment Copied')}
          className={styles.copyButtonWrapper}
          textClassName={styles.comment}
        />
      </>
    );
  }

  function renderPerpsDepositSwapId({ swapId, depositAddress, depositMemo }: ApiActivityPerpsDeposit) {
    const trackingUrl = getCexTrackingUrl(PERPS_DEPOSIT_CEX_LABEL, {
      transactionId: swapId,
      payinAddress: depositAddress,
      payinExtraId: depositMemo,
    });

    return (
      <div className={buildClassName(styles.textFieldWrapper, styles.swapIdField)}>
        <span className={styles.textFieldLabel}>
          {lang('Swap ID for %provider%', { provider: getCexProviderName(PERPS_DEPOSIT_CEX_LABEL) })}
        </span>
        <InteractiveTextField
          text={swapId}
          textClassName={styles.cexTransactionId}
          addressUrl={trackingUrl}
          shareLink={trackingUrl}
          copyNotification={lang('Swap ID Copied')}
          noSavedAddress
        />
      </div>
    );
  }

  function renderTransactionId() {
    return (
      <div ref={transactionIdRef} className={styles.textFieldWrapper}>
        <span className={styles.textFieldLabel}>
          {lang('Transaction ID')}
        </span>
        <InteractiveTextField
          noSavedAddress
          chain={chain}
          address={transactionHash}
          addressUrl={transactionUrl}
          traceId={transaction?.traceId}
          isTransaction
          copyNotification={lang('Transaction ID Copied')}
          className={styles.cexTextField}
          testId={getTestId('transaction_id')}
        />
      </div>
    );
  }

  function renderReserveKeyHeader() {
    const title = getIsActivityPendingForUser(transaction!) ? '$qp_pending'
      : status === 'failed' ? '$qp_history_not_added' : '$qp_history_added';

    return (
      <div className={styles.reserveKeyHeader}>
        <img className={styles.reserveKeyIcon} src={quantumImg} alt="" />
        <div className={styles.reserveKeyTitle}>{lang(title)}</div>
        {status !== 'failed' && <div className={styles.reserveKeyNote}>{lang('$qp_fact_same')}</div>}
      </div>
    );
  }

  function renderReserveKeyHash(label: string, info: string, hash: string) {
    return (
      <div className={buildClassName(styles.textFieldWrapper, styles.reserveKeyHashField)}>
        <span className={buildClassName(styles.textFieldLabel, styles.reserveKeyHashLabel)}>
          {label}
          <IconWithTooltip message={lang(info)} size="small" />
        </span>
        <InteractiveTextField
          noSavedAddress
          text={shortenAddress(hash)}
          copyValue={hash}
          copyNotification={lang('Copied')}
          className={styles.cexTextField}
          textClassName={styles.cexTransactionId}
        />
      </div>
    );
  }

  function renderUnstakeTimer() {
    if (!unstakeDate) return undefined;

    return (
      <div ref={unstakeTimerRef} className={styles.unstakeTime}>
        <AnimatedIconWithPreview
          play={isOpen}
          size={ANIMATED_STICKER_TINY_ICON_PX}
          className={styles.unstakeTimeIcon}
          nonInteractive
          noLoop={false}
          tgsUrl={ANIMATED_STICKERS_PATHS[appTheme].iconClockGray}
          previewUrl={ANIMATED_STICKERS_PATHS[appTheme].preview.iconClockGray}
        />
        <div>
          {lang('$unstaking_when_receive', {
            time: (
              <strong>
                {formatRelativeHumanDateTime(lang.code, unstakeDate)}
              </strong>
            ),
          })}
        </div>
      </div>
    );
  }

  function renderFooter() {
    if (isViewMode) return undefined;

    const canUnstake = isOurStaking && (isOurUnstaking || transaction?.type === 'unstakeRequest')
      && stakingStatus === 'active';
    const buttons: TeactNode[] = [];

    if (
      !isOurStaking && !isApproval && !reserveKeyRegistration && !isIncoming && !isNftTransfer
      && !isPerpsTransfer && !isPending && onSendClick
    ) {
      buttons.push(
        <Button onClick={onSendClick} className={styles.button}>
          {lang('Repeat')}
        </Button>,
      );
    }
    if (isOurStaking && onStartStakingClick && getIsNewStakeAllowed(transaction?.tokenId)) {
      buttons.push(
        <Button
          onClick={onStartStakingClick}
          className={buildClassName(styles.button, canUnstake && styles.buttonWide)}
        >
          {lang('Stake Again')}
        </Button>,
      );
    }
    if (canUnstake && onUnstakeMoreClick) {
      buttons.push(
        <Button onClick={onUnstakeMoreClick} className={buildClassName(styles.button, styles.buttonWide)}>
          {lang('Unstake More')}
        </Button>,
      );
    }

    return buttons.length ? <div className={styles.footer}>{buttons}</div> : undefined;
  }

  // A plain GRAM transfer gets the diamond and the hero layout; staking, contract calls and other typed
  // transactions keep the regular amount with its sign rules and status. Scam and failed transfers keep
  // the regular amount too, so their red marking stays.
  const isGramHero = isGramDiamondEnabled && tokenId === TONCOIN.tokenId && !transaction?.type && !nft && !isScam
    && status !== 'failed' && !reserveKeyRegistration;

  return (
    <div className={buildClassName(modalStyles.transitionContent, className)}>
      {isGramHero && <GramDiamond isOpen={isOpen} />}
      {reserveKeyRegistration && renderReserveKeyHeader()}

      {isGramHero ? (
        <HeroAmount
          value={toDecimal(bigintAbs(amount!), TONCOIN.decimals)}
          decimals={TONCOIN.decimals}
          fractionDigits={getAssetAmountFractionDigits(
            token ?? TONCOIN,
            toDecimal(bigintAbs(amount!), TONCOIN.decimals),
          )}
          suffix={TONCOIN.symbol}
          baseCurrencyValue={token && formatBaseCurrencyAmount(amount!, baseCurrency, token, currencyRates)}
          isPositive={isIncoming}
          isNegative={!isIncoming}
          isSensitiveDataHidden={isSensitiveDataHidden}
          className={styles.heroAmount}
          testId={getTestId('transaction_amount')}
        />
      ) : amountDisplayMode !== 'hide' && (
        <TransactionAmount
          isSensitiveDataHidden={isSensitiveDataHidden}
          isIncoming={isIncoming}
          isScam={isScam}
          isFailed={status === 'failed'}
          amount={amount ?? 0n}
          token={token}
          status={isOurUnstaking && !shouldRenderUnstakeTimer ? lang('Successfully') : undefined}
          noSign={amountDisplayMode === 'noSign' || amountDisplayMode === 'approval'}
          isApproval={isApproval}
          isApprovalUnlimited={transaction?.isApprovalUnlimited}
          baseCurrency={baseCurrency}
          currencyRates={currencyRates}
          testId={getTestId('transaction_amount')}
          onTokenClick={onTokenClick}
        />
      )}

      {nft && (
        <NftInfo
          nft={nft}
          chain={chain}
          selectedExplorerId={chain && selectedExplorerIds?.[chain]}
          withMediaViewer={doesNftExist}
          withExplorer
        />
      )}

      {isTransactionWithPoisoning && renderTransactionWithPoisoningWarning()}

      {transaction && (forceShowAddress || shouldShowTransactionAddress(transaction).includes('modal')) && (
        showBothAddresses ? (
          <>
            {fromAddress && (
              <>
                <div className={transferStyles.label}>{lang(isApproval ? 'Owner' : 'Sender')}</div>
                <InteractiveTextField
                  chain={chain}
                  addressName={senderAddressName}
                  address={fromAddress}
                  copyNotification={addressCopiedMessage}
                  className={styles.copyButtonWrapper}
                  testId={isIncoming ? getTestId('transaction_address_row') : undefined}
                  textClassName={isScam && isIncoming ? styles.scamAddress : undefined}
                />
              </>
            )}
            {toAddress && (
              <>
                <div className={transferStyles.label}>{lang(isApproval ? 'Spender' : 'Recipient')}</div>
                <InteractiveTextField
                  chain={chain}
                  addressName={recipientAddressName}
                  address={toAddress}
                  isScam={isScam && !isIncoming}
                  copyNotification={addressCopiedMessage}
                  className={styles.copyButtonWrapper}
                  testId={isIncoming ? undefined : getTestId('transaction_address_row')}
                />
              </>
            )}
          </>
        ) : (
          <>
            <div className={transferStyles.label}>
              {lang(isApproval ? (isIncoming ? 'Owner' : 'Spender') : isIncoming ? 'Sender' : 'Recipient')}
            </div>
            <InteractiveTextField
              chain={chain}
              addressName={addressName}
              address={address}
              isScam={isScam && !isIncoming}
              copyNotification={addressCopiedMessage}
              className={styles.copyButtonWrapper}
              testId={getTestId('transaction_address_row')}
              textClassName={isScam && isIncoming ? styles.scamAddress : undefined}
            />
          </>
        )
      )}

      {renderEstimatedTime()}
      {renderFee()}
      {renderComment()}
      {perpsDeposit && renderPerpsDepositSwapId(perpsDeposit)}
      {shouldRenderTransactionId && renderTransactionId()}
      {reserveKeyRegistration && renderReserveKeyHash(
        RESERVE_KEY_ML_HASH_LABEL, '$qp_ml_hash_info', reserveKeyRegistration.mlHash,
      )}
      {reserveKeyRegistration && renderReserveKeyHash(
        RESERVE_KEY_SLH_HASH_LABEL, '$qp_slh_hash_info', reserveKeyRegistration.slhHash,
      )}
      {reserveKeyRegistration && <ReserveKeyArticleLink className={styles.reserveKeyArticleLink} />}
      {shouldRenderUnstakeTimer && renderUnstakeTimer()}
      {renderFooter()}
    </div>
  );
}

export function formatUtxoEtaForModal(lang: LangFn, etaSeconds: number) {
  const duration = formatDuration(lang, Math.max(0, etaSeconds) * SECOND, Math.ceil);
  return lang('$utxo_estimated_time', duration);
}

function getCurrentAccountDomain(
  accounts: Record<string, Account> | undefined,
  currentAccountId: string,
  chain: ApiChain,
  address: string,
) {
  const accountChain = accounts?.[currentAccountId]?.byChain[chain];

  return accountChain?.address === address ? accountChain.domain : undefined;
}

export default memo(TransactionInfo);
