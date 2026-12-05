import type { ApiActivity } from '../../api/types';

/**
 * The newest activities known to have no gap between them: those newer than `completeAfter`, where a chain's slice
 * stopped, and at most `limit` of them unless the newest time alone holds more. A page never ends inside a time, since
 * the next page starts strictly before the oldest one it holds.
 */
export function takeGaplessPage(activities: ApiActivity[], limit: number, completeAfter = -Infinity) {
  const loaded = activities.filter(({ timestamp }) => timestamp > completeAfter);
  if (loaded.length <= limit) return loaded;

  const cutTimestamp = loaded[limit].timestamp;
  const items = loaded.filter(({ timestamp }) => timestamp > cutTimestamp);

  return items.length ? items : loaded.filter(({ timestamp }) => timestamp === cutTimestamp);
}
