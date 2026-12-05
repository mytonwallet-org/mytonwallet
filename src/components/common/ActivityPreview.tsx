import React, { memo } from '../../lib/teact/teact';

import type {
  ApiActivity,
  ApiBaseCurrency,
  ApiCurrencyRates,
  ApiNft,
  ApiStakingState,
  ApiSwapAsset,
  ApiToken,
  ApiTokenWithPrice,
} from '../../api/types';
import type { Account, AppTheme, SavedAddress } from '../../global/types';

import renderText from '../../global/helpers/renderText';

import useLang from '../../hooks/useLang';

import Activity from '../main/sections/Content/Activity';
import FeeLine from '../ui/FeeLine';
import IconWithTooltip from '../ui/IconWithTooltip';

import styles from './ActivityPreview.module.scss';

type OwnProps = {
  activities?: ApiActivity[];
  realFee?: bigint;
  feeToken?: Pick<ApiToken, 'tokenId' | 'symbol' | 'decimals'>;
  tokensByTokenId: Record<string, ApiTokenWithPrice>;
  swapTokensByTokenId?: Record<string, ApiSwapAsset>;
  appTheme: AppTheme;
  isFuturesEnabled?: boolean;
  nftsByAddress?: Record<string, ApiNft>;
  currentAccountId: string;
  stakingStateByPool: Record<string, ApiStakingState>;
  savedAddresses?: SavedAddress[];
  accounts?: Record<string, Account>;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  shouldHideStakingAnnualYield?: boolean;
  /** If undefined, the fee line is not clickable */
  onFeeDetailsClick?: NoneToVoidFunction;
};

function ActivityPreview({
  activities,
  realFee,
  feeToken,
  tokensByTokenId,
  swapTokensByTokenId,
  appTheme,
  isFuturesEnabled,
  nftsByAddress,
  currentAccountId,
  stakingStateByPool,
  savedAddresses,
  accounts,
  baseCurrency,
  currencyRates,
  shouldHideStakingAnnualYield,
  onFeeDetailsClick,
}: OwnProps) {
  const lang = useLang();

  if (!activities?.length) {
    return undefined;
  }

  const visibleActivities = activities.filter((activity) => !activity.shouldHide);
  if (!visibleActivities.length) {
    return undefined;
  }

  return (
    <div className={styles.root}>
      <p className={styles.label}>
        {lang('Preview')}
        {' '}
        <IconWithTooltip
          message={renderText(lang('$preview_not_guaranteed'))}
          type="warning"
          size="small"
        />
      </p>
      <div className={styles.activityList}>
        {visibleActivities.map((activity, index) => (
          <Activity
            key={activity.id}
            activity={activity}
            isFuture
            isLast={index === visibleActivities.length - 1}
            tokensByTokenId={tokensByTokenId}
            swapTokensByTokenId={swapTokensByTokenId}
            isFuturesEnabled={isFuturesEnabled}
            appTheme={appTheme}
            nftsByAddress={nftsByAddress}
            currentAccountId={currentAccountId}
            stakingStateByPool={stakingStateByPool}
            savedAddresses={savedAddresses}
            accounts={accounts}
            baseCurrency={baseCurrency}
            currencyRates={currencyRates}
            shouldHideStakingAnnualYield={shouldHideStakingAnnualYield}
          />
        ))}
      </div>
      {feeToken && realFee !== undefined && realFee !== 0n && (
        <FeeLine
          terms={{ native: realFee }}
          token={feeToken}
          precision="approximate"
          className={styles.fee}
          feeClassName={styles.feeValue}
          noDetailsLabel
          onDetailsClick={onFeeDetailsClick}
        />
      )}
    </div>
  );
}

export default memo(ActivityPreview);
