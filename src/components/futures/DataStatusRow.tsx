import React, { memo } from '../../lib/teact/teact';
import { getActions } from '../../global';

import { formatSavedTime } from '../../util/dateFormat';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import StatusRow from '../common/StatusRow';

interface OwnProps {
  savedAt?: number;
  className?: string;
}

function DataStatusRow({ savedAt, className }: OwnProps) {
  const { loadPerpsSnapshot } = getActions();
  const lang = useLang();

  const handleRetry = useLastCallback(() => {
    loadPerpsSnapshot();
  });

  return (
    <StatusRow
      className={className}
      status={{
        icon: 'outdated',
        title: lang('PerpsDataOutdated'),
        detail: savedAt
          ? lang('$perps_saved_at', { date: formatSavedTime(lang, savedAt, Date.now()) }) as string
          : lang('PerpsDataOutdatedDescription'),
        isWarning: true,
        actionTitle: lang('Retry'),
      }}
      onAction={handleRetry}
    />
  );
}

export default memo(DataStatusRow);
