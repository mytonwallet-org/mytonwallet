import { PERPS_DATA_OUTDATED_AGE } from '../../../global/helpers/perps';

import useForceUpdate from '../../../hooks/useForceUpdate';
import useTimeout from '../../../hooks/useTimeout';

export default function usePerpsDataOutdated(isLoadFailed: boolean | undefined, savedAt: number | undefined) {
  const forceUpdate = useForceUpdate();
  const outdatedAt = isLoadFailed && savedAt !== undefined ? savedAt + PERPS_DATA_OUTDATED_AGE : undefined;
  const isOutdated = Boolean(isLoadFailed) && (outdatedAt === undefined || Date.now() >= outdatedAt);

  useTimeout(forceUpdate, outdatedAt !== undefined && !isOutdated ? outdatedAt - Date.now() : undefined, [outdatedAt]);

  return isOutdated;
}
