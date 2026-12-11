import React, { memo, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiOperation, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency, PerpsOperationReceipt, Theme } from '../../../global/types';
import type { PerpsActivityListItem } from '../helpers/perpsActivity';

import { getPerpsUncertainStep, isPerpsOperationTrade } from '../../../global/helpers/perps';
import { selectCurrentAccountState, selectPerpsCurrency } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { readActivityLeverage } from '../helpers/perpsActivity';

import useAppTheme from '../../../hooks/useAppTheme';
import useInfiniteLoader from '../../../hooks/useInfiniteLoader';
import useLastCallback from '../../../hooks/useLastCallback';

import LoadError from '../LoadError';
import ActivityRow, { OperationActivityRow } from './ActivityRow';

import futuresStyles from '../Futures.module.scss';
import styles from './ActivityList.module.scss';

interface OwnProps {
  title: string;
  items: PerpsActivityListItem[];
  operations?: ApiPerpsOperation[];
  nextCursor?: string;
  isStale: boolean;
  /** The market of every trade, when the list shows one market */
  asset?: ApiPerpsMarketAsset;
  assetsByName?: Record<string, ApiPerpsMarketAsset>;
  /** Present when the history failed to load, so an empty list offers a retry */
  onRetry?: NoneToVoidFunction;
  onLoadMore: NoneToVoidFunction;
}

interface StateProps {
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  /** The operations this app submitted, whose reviewed quotes give the leverage a trade in the history lacks */
  operationsById?: Record<string, ApiPerpsOperation>;
  receipts?: Record<string, PerpsOperationReceipt>;
  longOperations?: ApiOperation[];
  theme: Theme;
}

/** A list of trades, older pages loading on scroll */
function ActivityList({
  title,
  items,
  operations,
  nextCursor,
  isStale,
  asset,
  assetsByName,
  currency,
  isSensitiveDataHidden,
  operationsById,
  receipts,
  longOperations,
  theme,
  onRetry,
  onLoadMore,
}: OwnProps & StateProps) {
  const { openPerpsActivity } = getActions();
  const appTheme = useAppTheme(theme);

  const handleItemClick = useLastCallback((fill: ApiPerpsFill) => {
    openPerpsActivity({ fill });
  });

  const { handleIntersection } = useInfiniteLoader({ loadMore: onLoadMore });

  // The loader gets a new element with each page, so a page that leaves it in view loads the next one too
  const loader = nextCursor && (
    <div key={nextCursor} ref={handleIntersection} className={styles.loader} />
  );

  const entries = useMemo(() => {
    if (!operations?.length) return items;
    const rows = operations
      .filter((operation) => !items.some(({ fill }) => isPerpsOperationTrade(fill, operation, longOperations)))
      .map((operation) => ({ key: operation.id, operation }));
    return [...items, ...rows].sort((a, b) => (
      ('fill' in b ? b.fill.time : b.operation.createdAt) - ('fill' in a ? a.fill.time : a.operation.createdAt)
    ));
  }, [items, longOperations, operations]);

  // A page can hold only trades the list skips, so the loader alone fetches the next one
  if (!entries.length && !onRetry) return loader || undefined;

  return (
    <section className={styles.root}>
      <h2 className={styles.heading}>{title}</h2>
      {Boolean(entries.length) && (
        <div className={buildClassName(futuresStyles.card, futuresStyles.dimmable, isStale && futuresStyles.stale)}>
          {entries.map((item) => {
            if ('operation' in item) {
              const quote = receipts?.[item.operation.id]?.quote;
              const operationAsset = asset ?? Object.values(assetsByName ?? {})
                .find(({ id }) => id === item.operation.assetId);

              return (
                <OperationActivityRow
                  key={item.key}
                  operation={item.operation}
                  quote={quote}
                  symbol={operationAsset?.symbol}
                  currency={currency}
                  isSensitiveDataHidden={isSensitiveDataHidden}
                  uncertainStep={getPerpsUncertainStep(item.operation, longOperations)}
                  appTheme={appTheme}
                />
              );
            }

            const rowAsset = asset ?? assetsByName?.[item.fill.coin];

            return (
              <ActivityRow
                key={item.key}
                fill={item.fill}
                asset={rowAsset}
                leverage={readActivityLeverage(item.fill, rowAsset?.id, operationsById, receipts)}
                currency={currency}
                isSensitiveDataHidden={isSensitiveDataHidden}
                appTheme={appTheme}
                onClick={handleItemClick}
              />
            );
          })}
          {loader}
        </div>
      )}
      {/* Withdrawals come from the journal, so they show even when the trades failed to load */}
      {!items.length && onRetry && <LoadError onRetry={onRetry} />}
    </section>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const accountState = selectCurrentAccountState(global);

  return {
    currency: selectPerpsCurrency(global),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    operationsById: accountState?.perpsOperations,
    receipts: accountState?.perpsReceipts,
    longOperations: accountState?.operations,
    theme: global.settings.theme,
  };
})(ActivityList));
