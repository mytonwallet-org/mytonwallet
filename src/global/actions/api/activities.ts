import type { ApiActivity } from '../../../api/types';

import { getActivityContinuationTimestamp, getIsHiddenNftActivity } from '../../../util/activities';
import { mergeSortedActivities } from '../../../util/activities/order';
import { getIsTransactionWithPoisoning } from '../../../util/poisoningHash';
import { pause, throttle, waitFor } from '../../../util/schedulers';
import { callApi } from '../../../api';
import { SEC } from '../../../api/constants';
import { getIsTinyOrScamTransaction } from '../../helpers';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { addPastActivities, updateActivitiesLoadError, updateActivity } from '../../reducers';
import {
  selectAccount,
  selectAccountState,
  selectCurrentAccountId,
  selectIsHistoryEndReached,
  selectLastActivityTimestamp,
} from '../../selectors';

const PAST_ACTIVITY_DELAY = 200;
const PAST_ACTIVITY_BATCH = 50;
const ACTIVITY_DETAILS_ATTEMPTS = 6;
const ACTIVITY_DETAILS_RETRY_DELAY = 5 * SEC;

const pastActivityThrottle: Record<string, NoneToVoidFunction> = {};
const initialActivityWaitingByAccountId: Record<string, Promise<unknown>> = {};
const loadingActivityDetails = new Set<string>();

addActionHandler('fetchPastActivities', (global, actions, payload) => {
  const accountId = payload.accountId ?? selectCurrentAccountId(global);
  if (!accountId) return;

  const { tokenId, shouldLoadWithBudget } = payload;
  const throttleKey = `${accountId} ${tokenId ?? '__main__'}`;

  // Besides the throttling itself, the `throttle` avoids concurrent activity loading
  pastActivityThrottle[throttleKey] ||= throttle(
    fetchPastActivities.bind(undefined, accountId, tokenId),
    PAST_ACTIVITY_DELAY,
    true,
  );

  pastActivityThrottle[throttleKey]();
  if (shouldLoadWithBudget) {
    pastActivityThrottle[throttleKey]();
  }
});

async function fetchPastActivities(accountId: string, tokenId?: string) {
  // To avoid gaps in the history, we need to wait until the initial activities are loaded. The worker starts watching
  // for new activities at the moment the initial activities are loaded. This also prevents requesting the activities
  // that the worker is already loading.
  await waitInitialActivityLoading(accountId);

  let global = getGlobal();

  if (selectIsHistoryEndReached(global, accountId, tokenId)) {
    return;
  }

  // Every call is a fresh attempt, including a retry after a failure, so the list goes back to the
  // loading state instead of keeping the previous failure on screen
  global = updateActivitiesLoadError(global, accountId, tokenId, false);
  setGlobal(global);

  let fetchedActivities: ApiActivity[] = [];
  const historyEndTimestamp = selectLastActivityTimestamp(global, accountId, tokenId);
  let toTimestamp = historyEndTimestamp;
  let hasMore = true;
  let isEndReached = false;

  while (hasMore) {
    const result = await callApi('fetchPastActivities', accountId, PAST_ACTIVITY_BATCH, tokenId, toTimestamp);
    if (!result) {
      // The request failed and the list stays without ids. The flag tells the list apart from one
      // that is still loading, which would otherwise show a spinner until the screen is reopened.
      setGlobal(updateActivitiesLoadError(getGlobal(), accountId, tokenId, true));
      return;
    }

    const { activities, hasMore: apiHasMore } = result;

    global = getGlobal();

    // A snapshot that does not reach the held history drops it, and what was read below that history would be held
    // below a gap, so the history is read on from where the snapshot left it
    if (selectLastActivityTimestamp(global, accountId, tokenId) !== historyEndTimestamp) {
      return fetchPastActivities(accountId, tokenId);
    }

    if (!activities.length) {
      isEndReached = true;
      break;
    }

    const { areTinyTransfersHidden, areUnverifiedNftsHidden } = global.settings;
    const { blacklistedNftAddresses, whitelistedNftAddresses } = selectAccountState(global, accountId) || {};

    const filteredResult = activities.filter((tx) => {
      if (tx.shouldHide === true) return false;

      const shouldHide = tx.kind === 'transaction'
        && (
          getIsTransactionWithPoisoning(tx)
          || getIsHiddenNftActivity(tx, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden)
          || (areTinyTransfersHidden && getIsTinyOrScamTransaction(tx))
        );

      return !shouldHide;
    });

    fetchedActivities = mergeSortedActivities(fetchedActivities, activities);
    const oldestInBatch = activities[activities.length - 1].timestamp;

    if (toTimestamp !== undefined && oldestInBatch >= toTimestamp) {
      isEndReached = true;
      break;
    }

    hasMore = apiHasMore
      && (
        filteredResult.length < PAST_ACTIVITY_BATCH
        && fetchedActivities.length < PAST_ACTIVITY_BATCH
      );
    const nextTimestamp = getActivityContinuationTimestamp(activities, (activity) => activity);
    // The cursor must move backwards on every iteration. Upstream is asked for activities mined
    // before it, so a page can only push it back; a cursor that fails to move means the next
    // request would repeat this page forever. Stopping defers at most one page - the next trigger
    // resumes from the stored anchor - while spinning here is unbounded.
    if (nextTimestamp === undefined || (toTimestamp !== undefined && nextTimestamp >= toTimestamp)) {
      break;
    }

    toTimestamp = nextTimestamp;
  }

  global = addPastActivities(global, accountId, tokenId, fetchedActivities, isEndReached);
  setGlobal(global);
}

addActionHandler('fetchActivityDetails', async (global, actions, { id }) => {
  const accountId = selectCurrentAccountId(global)!;
  const loadingKey = `${accountId} ${id}`;

  if (loadingActivityDetails.has(loadingKey)) {
    return;
  }

  loadingActivityDetails.add(loadingKey);

  try {
    for (let attempt = 0; attempt < ACTIVITY_DETAILS_ATTEMPTS; attempt++) {
      if (attempt) {
        await pause(ACTIVITY_DETAILS_RETRY_DELAY);
      }

      const isLoaded = await loadActivityDetails(accountId, id, attempt > 0);
      if (isLoaded !== false) {
        return;
      }
    }
  } finally {
    loadingActivityDetails.delete(loadingKey);
  }
});

/** Returns `false` when the details are not available yet and another attempt makes sense */
async function loadActivityDetails(accountId: string, id: string, isRetry: boolean) {
  const accountState = selectAccountState(getGlobal(), accountId);
  const activity = accountState?.activities?.byId[id];

  // A retry serves the user who still looks at the activity
  if (!activity?.shouldLoadDetails || (isRetry && accountState?.currentActivityId !== id)) {
    return undefined;
  }

  const newActivity = await callApi('fetchActivityDetails', accountId, activity);

  if (!newActivity) {
    return undefined;
  }

  if (newActivity.shouldLoadDetails) {
    return false;
  }

  let global = getGlobal();
  const current = selectAccountState(global, accountId)?.activities?.byId[id];
  // The exchange may have moved a CEX swap on during the request, so only what the request loaded is taken
  const loaded = current?.kind === 'swap' && current.cex && newActivity.kind === 'swap'
    ? {
      ...current,
      networkFee: newActivity.networkFee,
      extra: { ...current.extra, isGasless: newActivity.extra?.isGasless },
      shouldLoadDetails: undefined,
    }
    : newActivity;

  global = updateActivity(global, accountId, loaded);
  setGlobal(global);

  return true;
}

function waitInitialActivityLoading(accountId: string) {
  initialActivityWaitingByAccountId[accountId] ||= waitFor(() => {
    const global = getGlobal();

    return !selectAccount(global, accountId) // The account has been removed, the initial activities will never appear
      || selectAccountState(global, accountId)?.activities?.idsMain !== undefined;
  }, SEC, 60);

  return initialActivityWaitingByAccountId[accountId];
}
