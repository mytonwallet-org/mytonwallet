import React, { memo, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type {
  ApiOperation, ApiPerpsAccountPosition, ApiPerpsMarketAsset, ApiPerpsOperation,
} from '../../../api/types';
import type { PerpsMarketDetailState } from '../../../global/types';

import { isPerpsOrderAwaitingTrade, isPerpsTradeUnderWay } from '../../../global/helpers/perps';
import {
  isPerpsHistoryStale,
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsPosition,
  selectCurrentAccountState,
  selectPerpsMarketAsset,
  selectPerpsOperations,
} from '../../../global/selectors';
import { buildPositionActivityItems } from '../helpers/perpsActivity';
import { PERPS_REFRESH_INTERVAL } from '../helpers/perpsRefresh';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import usePolling from '../../../hooks/usePolling';
import usePerpsStaleness from '../hooks/usePerpsStaleness';

import ActivityList from './ActivityList';

interface OwnProps {
  assetId: string;
  isActive?: boolean;
}

interface StateProps {
  detail?: PerpsMarketDetailState;
  asset?: ApiPerpsMarketAsset;
  position?: ApiPerpsAccountPosition;
  operations?: ApiPerpsOperation[];
  longOperations?: ApiOperation[];
}

/**
 * The trades of the market since the current position opened, or its recent trades without a position or when the
 * opening time is unknown
 */
function MarketActivity({
  assetId, isActive, detail, asset, position, operations, longOperations,
}: OwnProps & StateProps) {
  const { loadPerpsMarketDetail } = getActions();
  const lang = useLang();

  const refresh = useLastCallback(() => {
    loadPerpsMarketDetail({ assetId });
  });

  // A trade made from this screen, or on another device, reaches the list with the next refresh
  usePolling(refresh, isActive, PERPS_REFRESH_INTERVAL, [assetId]);

  const history = detail?.history;
  const fills = history?.fills;
  const { items, isSinceOpening } = useMemo(
    () => buildPositionActivityItems(fills ?? [], position),
    [fills, position],
  );
  const isStale = usePerpsStaleness(isPerpsHistoryStale(history), Boolean(history?.fills.length));
  // The list leaves out the trades of an earlier position, so a completed order is matched against the whole history,
  // or the closing of the earlier position would stand in for its trade under the new one
  const pendingOperations = useMemo(() => operations?.filter((operation) => (
    operation.assetId === assetId && (
      isPerpsTradeUnderWay(operation) || isPerpsOrderAwaitingTrade(operation, longOperations, fills)
    )
  )), [assetId, fills, longOperations, operations]);

  const handleLoadMore = useLastCallback(() => {
    loadPerpsMarketDetail({ assetId, isNextPage: true });
  });

  return (
    <ActivityList
      title={lang(isSinceOpening ? 'Activity' : 'Recent Market Activity')}
      items={items}
      operations={pendingOperations}
      nextCursor={history?.nextCursor}
      isStale={isStale}
      asset={asset}
      onRetry={detail?.hasError ? refresh : undefined}
      onLoadMore={handleLoadMore}
    />
  );
}

export default memo(withGlobal<OwnProps>((global, { assetId }): StateProps => {
  return {
    detail: selectCurrentAccountPerps(global)?.marketDetailById?.[assetId],
    asset: selectPerpsMarketAsset(global, assetId),
    position: selectCurrentAccountPerpsPosition(global, assetId),
    operations: selectPerpsOperations(global),
    longOperations: selectCurrentAccountState(global)?.operations,
  };
})(MarketActivity));
