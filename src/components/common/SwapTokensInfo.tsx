import React, { memo } from '../../lib/teact/teact';

import type { ApiSwapAsset, ApiToken } from '../../api/types';
import type { UserSwapToken } from '../../global/types';

import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import buildClassName from '../../util/buildClassName';
import { formatCurrencyExtended } from '../../util/formatNumber';
import getChainNetworkName from '../../util/swap/getChainNetworkName';
import getSwapRate from '../../util/swap/getSwapRate';
import { getIsRwaStockToken, getTokenName } from '../../util/tokens';

import useLang from '../../hooks/useLang';

import SensitiveData from '../ui/SensitiveData';
import TokenIcon from './TokenIcon';
import TokenLabel from './TokenLabel';

import styles from './SwapTokensInfo.module.scss';

interface OwnProps {
  isSensitiveDataHidden?: true;
  tokenIn?: UserSwapToken | ApiSwapAsset | ApiToken;
  amountIn?: string;
  tokenOut?: UserSwapToken | ApiSwapAsset | ApiToken;
  amountOut?: string;
  isError?: boolean;
  onTokenClick?: (tokenId: string) => void;
}

function SwapTokensInfo({
  isSensitiveDataHidden, tokenIn, amountIn, tokenOut, amountOut, isError = false, onTokenClick,
}: OwnProps) {
  const lang = useLang();

  function handleTokenClick(token?: UserSwapToken | ApiSwapAsset | ApiToken) {
    if (onTokenClick && token?.tokenId) {
      onTokenClick(token.tokenId);
    }
  }

  function renderTokenInfo(
    seed: string,
    token?: UserSwapToken | ApiSwapAsset | ApiToken,
    amount = '0',
    isReceived = false,
  ) {
    const amountWithSign = isReceived ? amount : `-${Math.abs(Number(amount)).toString()}`;
    const isClickable = Boolean(onTokenClick && token?.tokenId);

    return (
      <div
        className={buildClassName(
          styles.infoRow,
          !token && styles.noIcon,
          isReceived && styles.noCurrency,
          isClickable && styles.clickable,
        )}
        onClick={isClickable ? () => handleTokenClick(token) : undefined}
      >
        {Boolean(token) && (
          <TokenIcon
            token={token}
            withChainIcon
            className={styles.infoRowIcon}
          />
        )}

        <span className={styles.infoRowToken}>
          {getTokenName(lang, token)}
          {token?.label && <TokenLabel label={token.label} isRwaStock={getIsRwaStockToken(token)} />}
        </span>
        <SensitiveData
          isActive={isSensitiveDataHidden}
          min={5}
          max={13}
          seed={seed}
          rows={2}
          cellSize={8}
          align="right"
          className={buildClassName(
            styles.infoRowAmount,
            isReceived && styles.infoRowAmountGreen,
            isError && styles.infoRowAmountError,
          )}
        >
          {formatCurrencyExtended(
            amountWithSign,
            token?.symbol ?? '',
            false,
            getAssetAmountFractionDigits(token ?? {}, Math.abs(Number(amountWithSign))),
          )}
        </SensitiveData>
        <span className={styles.infoRowChain}>{getChainNetworkName(token?.chain)}</span>
        {!isReceived && renderCurrency(
          Math.abs(Number(amountIn)).toString(),
          Math.abs(Number(amountOut)).toString(),
          tokenIn,
          tokenOut,
        )}
      </div>
    );
  }

  return (
    <div className={styles.infoBlock}>
      {renderTokenInfo(amountIn ?? '', tokenIn, amountIn)}
      <div className={styles.infoSeparator}>
        <i
          className={buildClassName(
            styles.infoSeparatorIcon,
            isError && styles.infoSeparatorIconError,
            isError ? 'icon-close' : 'icon-arrow-down',
          )}
          aria-hidden
        />
      </div>
      {renderTokenInfo(amountOut ?? '', tokenOut, amountOut, true)}
    </div>
  );
}

export default memo(SwapTokensInfo);

function renderCurrency(
  amountIn?: string,
  amountOut?: string,
  fromToken?: ApiSwapAsset | ApiToken,
  toToken?: ApiSwapAsset | ApiToken,
) {
  const rate = getSwapRate(amountIn, amountOut, fromToken, toToken);
  if (!rate) return undefined;

  return (
    <span className={styles.infoRowCurrency}>
      {rate.firstCurrencySymbol} ≈
      <span className={styles.infoRowCurrencyValue}>
        {rate.price}{' '}{rate.secondCurrencySymbol}
      </span>
    </span>
  );
}
