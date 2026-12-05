import { useState } from '../lib/teact/teact';
import { getGlobal } from '../global';

import type { ApiUpdatingStatus } from '../api/types';

import { getUpdateStartedAt } from '../global/helpers/updatingStatus';
import { selectCurrentAccountId } from '../global/selectors';
import useInterval from './useInterval';

const ONE_SECOND = 1000;
const SHOW_INDICATOR_DELAY_MS = 2 * ONE_SECOND;

export default function useUpdateIndicator(kind: ApiUpdatingStatus['kind'], accountId?: string) {
  const [isUpdating, setIsUpdating] = useState(false);

  useInterval(() => {
    const updatingAccountId = accountId ?? selectCurrentAccountId(getGlobal());
    const updateStartedAt = updatingAccountId ? getUpdateStartedAt(updatingAccountId, kind) : undefined;

    if (!updateStartedAt) {
      setIsUpdating(false);
      return;
    }

    const timeElapsedSinceLastUpdateStarted = Date.now() - updateStartedAt;

    setIsUpdating(timeElapsedSinceLastUpdateStarted > SHOW_INDICATOR_DELAY_MS);
  }, ONE_SECOND, false);

  return isUpdating;
}
