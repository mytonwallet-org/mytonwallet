import React, { memo, useLayoutEffect, useRef } from '../../lib/teact/teact';

import type { ApiBaseCurrency, ApiCurrencyRates, ApiTokenWithPrice } from '../../api/types';

import { UNKNOWN_TOKEN } from '../../config';
import { bigintAbs } from '../../util/bigint';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { formatBaseCurrencyAmount, formatCurrencyExtended } from '../../util/formatNumber';

import useFontScale from '../../hooks/useFontScale';
import useWindowSize from '../../hooks/useWindowSize';

import SensitiveData from '../ui/SensitiveData';

import styles from './TransactionAmount.module.scss';

interface OwnProps {
  amount: bigint;
  token?: Pick<ApiTokenWithPrice, 'decimals' | 'symbol' | 'priceUsd' | 'tokenId'>;
  isIncoming?: boolean;
  isScam?: boolean;
  isFailed?: boolean;
  status?: string;
  noSign?: boolean;
  isApproval?: boolean;
  isApprovalUnlimited?: boolean;
  isSensitiveDataHidden?: true;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  testId?: string;
  onTokenClick?: (tokenId: string) => void;
}

function TransactionAmount({
  isIncoming,
  isScam,
  isFailed,
  amount,
  token,
  status,
  noSign = false,
  isApproval = false,
  isApprovalUnlimited = false,
  isSensitiveDataHidden,
  baseCurrency,
  currencyRates,
  testId,
  onTokenClick,
}: OwnProps) {
  const amountRef = useRef<HTMLDivElement>();
  const { updateFontScale } = useFontScale(amountRef);
  const { width: windowWidth } = useWindowSize();

  const typeClass = isFailed || isScam
    ? styles.operationNegative
    : isIncoming && !isApproval ? styles.operationPositive : undefined;

  useLayoutEffect(updateFontScale, [
    amount, token?.decimals, token?.symbol, noSign, isIncoming, isApproval, isApprovalUnlimited,
    isSensitiveDataHidden, windowWidth, updateFontScale,
  ]);

  function handleClick() {
    if (onTokenClick && token?.tokenId) {
      onTokenClick(token.tokenId);
    }
  }

  function renderAmount() {
    const { decimals, symbol } = token ?? UNKNOWN_TOKEN;
    const amountString = toDecimal(noSign ? bigintAbs(amount) : amount, decimals);
    const [wholePart, fractionPart] = isApprovalUnlimited
      ? ['∞']
      : formatCurrencyExtended(amountString, '', noSign, decimals, !isIncoming).split('.');
    const withStatus = Boolean(status);
    const isClickable = Boolean(onTokenClick && token?.tokenId);

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        cols={12}
        rows={withStatus ? 7 : 4}
        align="center"
        cellSize={withStatus ? 17 : 18}
        className={buildClassName(styles.amountSensitiveData, status && styles.withStatus)}
        contentClassName={styles.amountContent}
      >
        <div
          ref={amountRef}
          className={buildClassName(
            styles.amount,
            isApproval && styles.approval,
            status && styles.withStatus,
            typeClass,
            'rounded-font',
            isClickable && styles.clickable,
          )}
          data-testid={testId}
          onClick={isClickable ? handleClick : undefined}
        >
          {wholePart.trim().replace('\u202F', '')}
          {fractionPart && <span className={styles.amountFraction}>.{fractionPart.trim()}</span>}
          <span className={styles.amountSymbol}>{symbol}</span>
        </div>
        {withStatus && (
          <div className={buildClassName(styles.status, typeClass)}>
            {status}
          </div>
        )}
      </SensitiveData>
    );
  }

  function renderBaseCurrencyAmount() {
    if (!token || isApproval) {
      return undefined;
    }

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        cols={10}
        rows={3}
        align="center"
        cellSize={12}
        className={styles.baseCurrencyAmountSensitiveData}
        contentClassName={buildClassName(styles.baseCurrencyAmount, 'rounded-font', typeClass)}
      >
        {formatBaseCurrencyAmount(amount, baseCurrency, token, currencyRates)}
      </SensitiveData>
    );
  }

  return (
    <>
      {renderAmount()}
      {renderBaseCurrencyAmount()}
    </>
  );
}

export default memo(TransactionAmount);
