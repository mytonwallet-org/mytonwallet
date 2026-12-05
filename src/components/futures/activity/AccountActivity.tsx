import React, { memo, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsHistoryState } from '../../../global/types';

import { getIsPerpsReviewAgainFailure } from '../../../global/helpers/perps';
import {
  isPerpsHistoryStale, selectCurrentAccountPerps, selectPerpsMarketAssetsByName, selectPerpsOperations,
} from '../../../global/selectors';
import { buildPerpsActivityItems } from '../helpers/perpsActivity';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import usePerpsStaleness from '../hooks/usePerpsStaleness';

import ActivityList from './ActivityList';

interface StateProps {
  history?: PerpsHistoryState;
  assetsByName?: Record<string, ApiPerpsMarketAsset>;
  operations?: ApiPerpsOperation[];
}

/** The trades of the account on the Futures screen */
function AccountActivity({ history, assetsByName, operations }: StateProps) {
  const { loadPerpsHistory } = getActions();
  const lang = useLang();

  // A refresh replaces `history` once to mark the loading and once with the result, while `fills` changes only with it
  const fills = history?.fills;
  const items = useMemo(() => buildPerpsActivityItems(fills ?? [], assetsByName), [assetsByName, fills]);
  // The history lists trades, failed ones too, but no balance withdrawals, so those come from the operations. A failure
  // that only sent the user back to the review moved nothing, so it stays out of the activity.
  const activityOperations = useMemo(() => operations?.filter((operation) => (
    operation.kind === 'withdraw' && !getIsPerpsReviewAgainFailure(operation)
  )), [operations]);
  const isStale = usePerpsStaleness(isPerpsHistoryStale(history), Boolean(history?.fills.length));

  const handleLoadMore = useLastCallback(() => {
    loadPerpsHistory({ isNextPage: true });
  });

  const handleRetry = useLastCallback(() => {
    loadPerpsHistory();
  });

  return (
    <ActivityList
      title={lang('Activity')}
      items={items}
      operations={activityOperations}
      nextCursor={history?.nextCursor}
      isStale={isStale}
      assetsByName={assetsByName}
      onRetry={history?.hasError ? handleRetry : undefined}
      onLoadMore={handleLoadMore}
    />
  );
}

export default memo(withGlobal((global): StateProps => {
  return {
    history: selectCurrentAccountPerps(global)?.history,
    operations: selectPerpsOperations(global),
    assetsByName: selectPerpsMarketAssetsByName(global),
  };
})(AccountActivity));
