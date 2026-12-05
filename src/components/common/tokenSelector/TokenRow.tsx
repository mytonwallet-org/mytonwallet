import type { TeactNode } from '../../../lib/teact/teact';
import React from '../../../lib/teact/teact';

import type { TokenType } from '../../../util/tokenSearch';

import { getAssetAmountFractionDigits } from '../../../util/assetPrecision';
import buildClassName from '../../../util/buildClassName';
import { toDecimal } from '../../../util/decimals';
import { formatCurrency } from '../../../util/formatNumber';
import { getIsRwaStockToken, getTokenName } from '../../../util/tokens';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import SensitiveData from '../../ui/SensitiveData';
import TokenIcon from '../TokenIcon';
import TokenTitle from '../TokenTitle';
import SelectableRow from './SelectableRow';

import styles from './SelectableRow.module.scss';

interface OwnProps {
  token: TokenType;
  isAvailable: boolean;
  /** The row is on a list that is leaving the screen, so it can be neither focused nor picked */
  isInactive?: boolean;
  isSensitiveDataHidden?: true;
  isTradeMode?: boolean;
  withChainIcon: boolean;
  descriptionText?: string;
  valueText: TeactNode;
  testId?: string;
  onSelect: (token: TokenType) => void;
}

function TokenRow({
  token,
  isAvailable,
  isInactive,
  isSensitiveDataHidden,
  isTradeMode,
  withChainIcon,
  descriptionText,
  valueText,
  testId,
  onSelect,
}: OwnProps) {
  const lang = useLang();

  const handleSelect = useLastCallback(() => onSelect(token));
  const tokenName = getTokenName(lang, token);

  return (
    <SelectableRow
      isTradeMode={isTradeMode}
      isDisabled={!isAvailable || isInactive}
      testId={testId}
      value={token.tokenId}
      onSelect={handleSelect}
    >
      <div className={styles.tokenLogoContainer}>
        <TokenIcon
          token={token}
          withChainIcon={withChainIcon}
          size={isTradeMode ? 'large' : undefined}
          className={!isAvailable ? styles.tokenLogoDisabled : undefined}
        />

        <div className={styles.nameContainer}>
          <TokenTitle
            tokenName={tokenName}
            tokenLabel={token.label}
            isRwaStock={getIsRwaStockToken(token)}
            isDisabled={!isAvailable}
          />
          {/* The trade browser shows the chain by its badge, so the network line is left to screen readers */}
          {descriptionText && (
            <span
              className={buildClassName(
                isTradeMode ? 'visually-hidden' : styles.tokenNetwork,
                !isAvailable && styles.tokenTextDisabled,
              )}
            >
              {descriptionText}
            </span>
          )}
        </div>
      </div>
      <div className={buildClassName(styles.tokenPriceContainer, isTradeMode && styles.tokenPriceContainerTrade)}>
        <SensitiveData
          isActive={isSensitiveDataHidden}
          min={4}
          max={10}
          seed={token.tokenId}
          rows={2}
          cellSize={8}
          align="right"
          className={buildClassName(
            styles.tokenAmount,
            !isAvailable && styles.tokenTextDisabled,
          )}
        >
          {formatCurrency(
            toDecimal(token.amount, token?.decimals),
            token.symbol,
            getAssetAmountFractionDigits(token, toDecimal(token.amount, token?.decimals)),
          )}
        </SensitiveData>
        <SensitiveData
          isActive={isSensitiveDataHidden}
          min={4}
          max={10}
          seed={token.tokenId}
          rows={2}
          cellSize={8}
          align="right"
          className={buildClassName(
            styles.tokenValue,
            !isAvailable && styles.tokenTextDisabled,
          )}
        >
          {valueText}
        </SensitiveData>
      </div>
    </SelectableRow>
  );
}

export default TokenRow;
