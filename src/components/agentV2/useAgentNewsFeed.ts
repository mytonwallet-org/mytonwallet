import {
  requestAfterRender, useEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';

import type {
  AgentNewsFeedItemV2,
  AgentNewsFeedLocaleV2,
  AgentNewsFeedRequestV2,
  AgentV2ErrorCode,
} from '../../api/agentV2/protocol/types';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';
import type { AgentNewsFeedView } from './agentNewsFeedView';

import { subscribeToAgentV2Updates } from '../../util/agentV2Updates';
import { createCallbackManager } from '../../util/callbacks';
import { callApi } from '../../api';
import { getAgentNewsUnreadItems, mergeAgentNewsFeedEntries, mergeAgentNewsItems } from './agentNewsFeedItems';
import {
  getAgentNewsDigestsReadThrough,
  getAgentNewsReadThrough,
  markAgentNewsDigestsReadThrough,
  markAgentNewsReadThrough,
} from './agentNewsReadState';

import useLastCallback from '../../hooks/useLastCallback';
import { useStateRef } from '../../hooks/useStateRef';

type AgentNewsDiscussion = NonNullable<AgentNewsFeedItemV2['discussion']>;
type DigestEntry = Extract<AgentNewsFeedEntry, { kind: 'digest' }>;
type DigestSettings = Pick<LoadedAgentNewsFeed, 'digestHour' | 'digestMinute' | 'timeZone'>;

// The web takes its digests at 21:00 in the browser's time zone, the phones' default, with no setting of its own
const DIGEST_HOUR = 21;
const DIGEST_MINUTE = 0;

interface LoadedAgentNewsFeed {
  langCode: string;
  digestHour: number;
  digestMinute: NonNullable<AgentNewsFeedRequestV2['digestMinute']>;
  timeZone: string;
  pageItems: AgentNewsFeedEntry[];
  locale?: AgentNewsFeedLocaleV2;
  nextCursor?: string;
  /** The entries connected to the latest first page through cursor pages */
  continuousItems?: AgentNewsFeedEntry[];
  hasReachedHistoryEnd: boolean;
  discussions: Record<string, AgentNewsDiscussion>;
}

interface UseAgentNewsFeedProps {
  view?: AgentNewsFeedView;
  /** The feed loads once the SDK can answer; it needs no consent */
  isEnabled: boolean;
  /** News is on screen. Nothing announces new news, so the first page is read again as the feed comes on screen. */
  isActive: boolean;
  langCode: string;
  /**
   * The feed is on screen, rather than under a discussion: the news it shows count as read, and a feed already loaded
   * in the language reads its first page again only then
   */
  isFeedVisible: boolean;
  /**
   * News's visit. A new one keeps the news that are new as it starts marked as new while it goes on, also in the other
   * layout, from its first render.
   */
  visit?: object;
}

interface UseAgentNewsFeedResult {
  /** Oldest first; absent until the first page loads */
  items?: AgentNewsFeedEntry[];
  locale?: AgentNewsFeedLocaleV2;
  /** The first news that was new as the visit to News started */
  unreadEventId?: number;
  /** In the Digests view, the first digest that was new when the view was first shown after the feed opened */
  unreadDigestId?: string;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  /** An older page failed and neither it nor a first page has come since, so the stream waits for a scroll to ask again */
  hasOlderPageFailed: boolean;
  /** All news has no digest yet and goes on loading older pages in the background to find one */
  isLookingForDigests: boolean;
  /** Why the latest reading of the first page failed */
  errorCode?: AgentV2ErrorCode;
  refresh: NoneToVoidFunction;
  loadMore: NoneToVoidFunction;
  markDigestReached: (id: string) => void;
  /** Shows a news item's discussion before the server lists it, as right after the user starts one */
  markDiscussion: (eventId: number, discussion: AgentNewsDiscussion) => void;
  markDigestDiscussion: (id: string, discussion: AgentNewsDiscussion) => void;
  removeDiscussion: (threadId: string) => void;
}

// The feed as it was last loaded. A later mount, as when the app switches layouts, shows it at once and reads the
// first page again behind it as the feed shows.
let loadedFeed: LoadedAgentNewsFeed | undefined;
let loadedDigestsFeed: LoadedAgentNewsFeed | undefined;
// The news's mark as the visit to News started, after which the news are new while the visit goes on, also in the
// other layout and before the feed has loaded
let loadedUnreadCutoff: string | undefined;
// The digests' mark as the Digests view was first shown in a visit to News, after which the digests are new while the
// visit goes on
let loadedDigestUnreadCutoff: string | undefined;
let isDigestUnreadCutoffPending = false;
// The visit to News the marks above are of
let readingVisit: object | undefined;

const PREFETCH_WINDOW_MS = 48 * 60 * 60 * 1000;

// The mounted feeds, the Agent's included, which a chat deleted from either drops the discussion of
const discussionRemovals = createCallbackManager<(threadId: string) => void>();

export default function useAgentNewsFeed({
  view = 'all', visit, ...props
}: UseAgentNewsFeedProps): UseAgentNewsFeedResult & {
  allItems?: AgentNewsFeedEntry[];
} {
  const isVisitStarting = visit !== undefined && visit !== readingVisit;
  if (isVisitStarting) {
    readingVisit = visit;
    isDigestUnreadCutoffPending = true;
    loadedDigestUnreadCutoff = undefined;
  }
  const allFeed = useNewsFeed({
    ...props, view: 'all', isFeedVisible: props.isFeedVisible && view === 'all', isOnScreen: props.isFeedVisible,
    isVisitStarting,
  }, view);
  const digestsFeed = useNewsFeed({
    ...props, view: 'digests', isActive: props.isActive && view === 'digests',
    isFeedVisible: props.isFeedVisible && view === 'digests', isOnScreen: props.isFeedVisible,
  }, view);
  const { refresh: refreshAll } = allFeed;
  const previousRef = useRef({ view, isActive: props.isActive });
  const [digestsReadThrough, setDigestsReadThrough] = useState(getAgentNewsDigestsReadThrough);
  const shownItems = view === 'digests' ? digestsFeed.items : allFeed.items;
  const shownDigests = useMemo(
    () => shownItems?.filter((item): item is DigestEntry => item.kind === 'digest'),
    [shownItems],
  );
  const latestShownDigest = shownDigests?.[shownDigests.length - 1];
  const isTakingDigestUnreadCutoff = isDigestUnreadCutoffPending && view === 'digests' && props.isFeedVisible;
  // The Digests view takes the mark in its first render, which positions the list, and before the digests on screen
  // are marked read, so the digests that All News showed are not new here
  const shownDigestUnreadCutoff = isTakingDigestUnreadCutoff ? digestsReadThrough : loadedDigestUnreadCutoff;
  const unreadDigestId = useMemo(
    () => (view === 'digests' && shownDigests && shownDigestUnreadCutoff
      ? getAgentNewsUnreadDigests(shownDigests, shownDigestUnreadCutoff)[0]?.id
      : undefined),
    [shownDigestUnreadCutoff, shownDigests, view],
  );

  useEffect(() => {
    if (!isTakingDigestUnreadCutoff) return;
    isDigestUnreadCutoffPending = false;
    loadedDigestUnreadCutoff = digestsReadThrough;
  }, [digestsReadThrough, isTakingDigestUnreadCutoff]);

  // On the first launch the digests already published are not new, and the digests on screen, in either view, are read
  useEffect(() => {
    if (!latestShownDigest || (digestsReadThrough && !props.isFeedVisible)) return;
    setDigestsReadThrough(markAgentNewsDigestsReadThrough(latestShownDigest.deliveredAt));
  }, [digestsReadThrough, latestShownDigest, props.isFeedVisible]);

  // A switch to all news on screen reads them again; News opening on them reads them anyway
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { view, isActive: props.isActive };
    if (view === 'all' && previous.view !== view && previous.isActive && props.isEnabled && props.isActive) {
      refreshAll();
    }
  }, [props.isActive, props.isEnabled, refreshAll, view]);

  const markDiscussion = useLastCallback((eventId: number, discussion: AgentNewsDiscussion) => {
    allFeed.markDiscussion(eventId, discussion);
    digestsFeed.markDiscussion(eventId, discussion);
  });
  const markDigestDiscussion = useLastCallback((id: string, discussion: AgentNewsDiscussion) => {
    allFeed.markDigestDiscussion(id, discussion);
    digestsFeed.markDigestDiscussion(id, discussion);
  });
  // A chat deleted in the Agent's list leaves News's feed too, mounted or as a later mount opens it
  const removeDiscussion = useLastCallback((threadId: string) => {
    discussionRemovals.runCallbacks(threadId);
    loadedFeed = loadedFeed && removeLoadedDiscussion(loadedFeed, threadId);
    loadedDigestsFeed = loadedDigestsFeed && removeLoadedDiscussion(loadedDigestsFeed, threadId);
  });

  return {
    ...(view === 'digests' ? digestsFeed : allFeed),
    allItems: allFeed.items,
    unreadEventId: view === 'all' ? allFeed.unreadEventId : undefined,
    unreadDigestId,
    markDiscussion,
    markDigestDiscussion,
    removeDiscussion,
  };
}

function useNewsFeed({
  view,
  isEnabled,
  isActive,
  langCode,
  isFeedVisible,
  isOnScreen,
  isVisitStarting,
}: Omit<UseAgentNewsFeedProps, 'visit'> & {
  view: AgentNewsFeedView;
  /** News's feed is on screen in either view, which shows a digest's headlines from all news too */
  isOnScreen: boolean;
  isVisitStarting?: boolean;
}, shownView: AgentNewsFeedView): UseAgentNewsFeedResult {
  const [initialFeed] = useState(() => {
    const cachedFeed = view === 'digests' ? loadedDigestsFeed : loadedFeed;
    if (cachedFeed?.langCode !== langCode) return undefined;
    if (view === 'digests') return cachedFeed;
    const digestSettings = readDigestSettings();
    if (isSameDigestSchedule(cachedFeed, digestSettings)) return cachedFeed;
    return {
      ...cachedFeed,
      ...digestSettings,
      continuousItems: cachedFeed.continuousItems?.filter((entry) => entry.kind === 'news'),
      hasReachedHistoryEnd: false,
      pageItems: cachedFeed.pageItems.filter((entry) => entry.kind === 'news'),
      discussions: keepNewsDiscussions(cachedFeed.discussions),
    };
  });
  const [pageItems, setPageItems] = useState<AgentNewsFeedEntry[] | undefined>(initialFeed?.pageItems);
  const [loadedDigestSettings, setLoadedDigestSettings] = useState<DigestSettings>(() => (initialFeed ? {
    digestHour: initialFeed.digestHour, digestMinute: initialFeed.digestMinute, timeZone: initialFeed.timeZone,
  } : readDigestSettings()));
  const [locale, setLocale] = useState<AgentNewsFeedLocaleV2 | undefined>(initialFeed?.locale);
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialFeed?.nextCursor);
  const [continuousItems, setContinuousItems] = useState<AgentNewsFeedEntry[] | undefined>(
    initialFeed?.continuousItems,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [canPrefetch, setCanPrefetch] = useState(Boolean(initialFeed));
  const [hasReachedHistoryEnd, setHasReachedHistoryEnd] = useState(initialFeed?.hasReachedHistoryEnd ?? false);
  const [hasPrefetchFailed, setHasPrefetchFailed] = useState(false);
  // A page failed and no older page has come since, so the header doesn't open for a digest the feed may not get, also
  // while a scroll or a refresh asks for the page again
  const [hasPageFailed, setHasPageFailed] = useState(false);
  const [hasOlderPageFailed, setHasOlderPageFailed] = useState(false);
  const [reachedDigestAt, setReachedDigestAt] = useState<number>();
  const [errorCode, setErrorCode] = useState<AgentV2ErrorCode | undefined>();
  const [readThrough, setReadThrough] = useState(getAgentNewsReadThrough);
  if (isVisitStarting) loadedUnreadCutoff = readThrough;
  const unreadCutoff = view === 'all' ? loadedUnreadCutoff : undefined;
  const [discussions, setDiscussions] = useState<Record<string, AgentNewsDiscussion>>(
    initialFeed?.discussions ?? {},
  );
  const requestIdRef = useRef(0);
  const requestedCursorsRef = useRef(new Set<string>());
  const isRefreshingRef = useRef(false);
  const isPageLoadingRef = useRef(false);
  const feedLangCodeRef = useRef(langCode);
  // The language the page shown was read in, which a page of another language doesn't give a later mount
  const pageLangCodeRef = useRef(initialFeed?.langCode);
  const shownViewRef = useRef(shownView);
  shownViewRef.current = shownView;
  const digestSettingsRef = useRef(loadedDigestSettings);
  // The digests shown are another schedule's: they stay until the new schedule's first page replaces them, so the cards
  // and the pinned panel don't blink out and back while it loads
  const isDigestResetPendingRef = useRef(false);

  const items = useMemo(() => pageItems?.map((item) => {
    const discussion = discussions[item.kind === 'news' ? `news-${item.eventId}` : `digest-${item.id}`];
    return discussion ? { ...item, discussion } : item;
  }), [discussions, pageItems]);
  const newsItems = useMemo(() => items?.filter((item) => item.kind === 'news'), [items]);
  const latestItem = newsItems?.[newsItems.length - 1];
  const unreadEventId = useMemo(
    () => (newsItems && unreadCutoff ? getAgentNewsUnreadItems(newsItems, unreadCutoff)[0]?.eventId : undefined),
    [newsItems, unreadCutoff],
  );

  const refresh = useLastCallback(async () => {
    isRefreshingRef.current = true;
    const digestSettings = readDigestSettings();
    if (resetDigestsIfNeeded(digestSettings)) isDigestResetPendingRef.current = true;
    const hasLanguageChanged = feedLangCodeRef.current !== langCode;
    if (hasLanguageChanged) {
      feedLangCodeRef.current = langCode;
      setContinuousItems(undefined);
      setReachedDigestAt(undefined);
      setHasReachedHistoryEnd(false);
    }
    const requestId = ++requestIdRef.current;
    requestedCursorsRef.current.clear();
    setHasPrefetchFailed(false);
    setIsLoading(true);
    const result = await callApi('getAgentV2NewsFeed', {
      lang: langCode, ...digestSettings, ...(view === 'digests' && { view }),
    });
    if (requestId !== requestIdRef.current) return;
    isRefreshingRef.current = false;
    setIsLoading(false);
    const shouldDropDigests = isDigestResetPendingRef.current;
    if (result?.ok || view === 'all') isDigestResetPendingRef.current = false;
    // A digest of the other schedule reached while they stayed tells nothing of the new one's
    if (shouldDropDigests) setReachedDigestAt(undefined);
    // A failed refresh keeps the news already shown
    if (!result?.ok) {
      if (shouldDropDigests && view === 'all') dropDigests();
      setErrorCode(result?.error.code ?? 'network_error');
      setHasPageFailed(true);
      return;
    }

    const page = result.value;
    if (view === 'digests') setLoadedDigestSettings(digestSettings);
    const isSameLocale = page.locale === locale;
    const pageEntries = mergeAgentNewsFeedEntries(page.items, page.digests);
    const hasContinuousOverlap = isSameLocale && !shouldDropDigests && !hasLanguageChanged
      && Boolean(continuousItems?.some((entry) => (
        entry.kind === 'news'
          ? page.items.some((item) => item.eventId === entry.eventId)
          : page.digests?.some((digest) => digest.id === entry.id)
      )));
    setErrorCode(undefined);
    setHasPageFailed(false);
    // The pages go on from the new first page's cursor
    setHasOlderPageFailed(false);
    pageLangCodeRef.current = langCode;
    setLocale(page.locale);
    setPageItems((current) => mergeAgentNewsFeedEntries(
      page.items,
      page.digests,
      isSameLocale ? (shouldDropDigests ? keepNews(current) : current) : undefined,
    ));
    setContinuousItems((current) => (
      hasContinuousOverlap ? mergeAgentNewsFeedEntries(page.items, page.digests, current) : pageEntries
    ));
    if (!isSameLocale) {
      setDiscussions({});
    } else if (shouldDropDigests) {
      setDiscussions(keepNewsDiscussions);
    }
    if (view === 'digests') setHasReachedHistoryEnd(!page.nextCursor);
    else if (!hasContinuousOverlap) setHasReachedHistoryEnd(false);
    setNextCursor(page.nextCursor);
    setCanPrefetch(true);
    // On the first launch the news already published are not new
    const newestItem = mergeAgentNewsItems(page.items).pop();
    if (view === 'all' && shownViewRef.current === 'all' && !readThrough && newestItem) {
      setReadThrough(markAgentNewsReadThrough(newestItem.deliveredAt));
    }
  });

  const loadMore = useLastCallback(async () => {
    setHasPrefetchFailed(false);
    await loadOlderPage();
  });

  const loadOlderPage = useLastCallback(async () => {
    const cursor = nextCursor;
    if (!cursor || isRefreshingRef.current || isLoading || isPageLoadingRef.current
      || requestedCursorsRef.current.has(cursor)) return;

    const digestSettings = readDigestSettings();
    if (view === 'digests' && (isDigestResetPendingRef.current
      || !isSameDigestSchedule(digestSettings, digestSettingsRef.current))) {
      await refresh();
      return;
    }
    if (resetDigestsIfNeeded(digestSettings)) dropDigests();
    const requestId = requestIdRef.current;
    requestedCursorsRef.current.add(cursor);
    isPageLoadingRef.current = true;
    setIsLoadingMore(true);
    const result = await callApi('getAgentV2NewsFeed', {
      lang: langCode, cursor, ...digestSettings, ...(view === 'digests' && { view }),
    });
    isPageLoadingRef.current = false;
    setIsLoadingMore(false);
    if (requestId !== requestIdRef.current) return;
    // The next scroll to the top asks for the page again; a page in another language is dropped, as the refresh that
    // the language change starts replaces the feed
    if (!result?.ok || result.value.locale !== locale) {
      requestedCursorsRef.current.delete(cursor);
      setHasPrefetchFailed(true);
      setHasPageFailed(true);
      setHasOlderPageFailed(true);
      return;
    }

    const page = result.value;
    setPageItems((current) => mergeAgentNewsFeedEntries(page.items, page.digests, current));
    setContinuousItems((current) => mergeAgentNewsFeedEntries(page.items, page.digests, current));
    const pageCursor = page.nextCursor;
    if (!pageCursor) setHasReachedHistoryEnd(true);
    setNextCursor(pageCursor && !requestedCursorsRef.current.has(pageCursor) ? pageCursor : undefined);
    setHasPageFailed(false);
    setHasOlderPageFailed(false);
  });

  /**
   * Takes the schedule the next page is requested with, and tells whether it is another than the loaded digests'. The
   * digests shown stay for the caller to drop.
   */
  const resetDigestsIfNeeded = useLastCallback((settings: DigestSettings) => {
    if (isSameDigestSchedule(settings, digestSettingsRef.current)) return false;
    digestSettingsRef.current = settings;
    requestIdRef.current++;
    requestedCursorsRef.current.clear();
    setReachedDigestAt(undefined);
    setContinuousItems((current) => current?.filter((entry) => entry.kind === 'news'));
    setHasReachedHistoryEnd(false);
    setHasPrefetchFailed(false);
    if (view === 'all') setLoadedDigestSettings(settings);
    return true;
  });

  const dropDigests = useLastCallback(() => {
    setPageItems(keepNews);
    setDiscussions(keepNewsDiscussions);
  });

  const markDigestReached = useLastCallback((id: string) => {
    const digest = pageItems?.find((entry) => entry.kind === 'digest' && entry.id === id);
    if (!digest) return;
    const timestamp = Date.parse(digest.deliveredAt);
    if (reachedDigestAt !== undefined && timestamp >= reachedDigestAt) return;
    setReachedDigestAt((current) => (current === undefined ? timestamp : Math.min(current, timestamp)));
    setHasPrefetchFailed(false);
  });

  const markDiscussion = useLastCallback((eventId: number, discussion: AgentNewsDiscussion) => {
    setDiscussions((current) => ({ ...current, [`news-${eventId}`]: discussion }));
  });

  const markDigestDiscussion = useLastCallback((id: string, discussion: AgentNewsDiscussion) => {
    setDiscussions((current) => ({ ...current, [`digest-${id}`]: discussion }));
  });

  const removeDiscussion = useLastCallback((threadId: string) => {
    setDiscussions((current) => removeDiscussionOf(current, threadId));
    setPageItems((current) => current && removeEntryDiscussions(current, threadId));
  });

  useEffect(() => discussionRemovals.addCallback(removeDiscussion), [removeDiscussion]);

  // Under a discussion, a feed already loaded in the language reads its first page as the user comes back to the feed,
  // as on iOS and Android
  const isOnScreenRef = useStateRef(isOnScreen);
  const pageItemsRef = useStateRef(pageItems);
  useEffect(() => {
    const isLoaded = Boolean(pageItemsRef.current) && pageLangCodeRef.current === langCode;
    if (isEnabled && isActive && (isOnScreenRef.current || !isLoaded)) void refresh();
  }, [isActive, isEnabled, isOnScreenRef, langCode, pageItemsRef, refresh]);

  const isActiveRef = useStateRef(isActive);
  useEffect(() => {
    if (view !== 'digests' || !isEnabled || !isActive) return undefined;
    function handleFocus() {
      // The app coming back may start a new visit, which the render to come shows on all news without the digests
      requestAfterRender(() => {
        if (!isActiveRef.current || !isOnScreenRef.current) return;
        if (Intl.DateTimeFormat().resolvedOptions().timeZone !== digestSettingsRef.current.timeZone) void refresh();
      });
    }
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [isActive, isActiveRef, isEnabled, isOnScreenRef, refresh, view]);

  // All news loads older pages in the background until two digests older than the one reached are in, or two days of
  // news
  const shouldPrefetch = useMemo(() => {
    if (view === 'digests' || !canPrefetch || hasPrefetchFailed || hasReachedHistoryEnd || !nextCursor
      || !continuousItems) {
      return false;
    }

    const olderDigests = continuousItems.filter((entry) => entry.kind === 'digest'
      && (reachedDigestAt === undefined || Date.parse(entry.deliveredAt) < reachedDigestAt));
    if (olderDigests.length >= 2) return false;

    const continuousNews = continuousItems.filter((entry) => entry.kind === 'news');
    const oldestNews = continuousNews[0];
    const newestNews = continuousNews[continuousNews.length - 1];
    const referenceTime = reachedDigestAt ?? (newestNews ? Date.parse(newestNews.deliveredAt) : undefined);
    return !oldestNews || referenceTime === undefined
      || referenceTime - Date.parse(oldestNews.deliveredAt) < PREFETCH_WINDOW_MS;
  }, [canPrefetch, continuousItems, hasPrefetchFailed, hasReachedHistoryEnd, nextCursor, reachedDigestAt, view]);
  // The feed has no digest yet and goes on looking for one, so the header keeps the bar's skeleton rather than
  // collapse and open again
  const isLookingForDigests = shouldPrefetch && !hasPageFailed
    && !continuousItems?.some((entry) => entry.kind === 'digest');

  // Each page brings the cursor of the next, which starts it, also when the page came before its loading showed
  useEffect(() => {
    if (!shouldPrefetch || !nextCursor || !isEnabled || !isActive || !isFeedVisible || isLoading || isLoadingMore) {
      return;
    }

    void loadOlderPage();
  }, [isActive, isEnabled, isFeedVisible, isLoading, isLoadingMore, loadOlderPage, nextCursor, shouldPrefetch]);

  // Only the feed that loads keeps it for a later mount: the Agent's chats, which show none, hold the copy they mounted
  // with
  useEffect(() => {
    if (!isEnabled || !pageItems) return;
    // The digests still shown are another schedule's than the one cached, so a later mount opens without them
    const isDigestResetPending = view === 'all' && isDigestResetPendingRef.current;
    const cachedFeed: LoadedAgentNewsFeed = {
      langCode: pageLangCodeRef.current ?? langCode,
      pageItems: isDigestResetPending ? keepNews(pageItems)! : pageItems,
      continuousItems,
      locale,
      nextCursor,
      hasReachedHistoryEnd,
      discussions: isDigestResetPending ? keepNewsDiscussions(discussions) : discussions,
      ...loadedDigestSettings,
    };
    if (view === 'digests') loadedDigestsFeed = cachedFeed;
    else loadedFeed = cachedFeed;
  }, [
    continuousItems, discussions, hasReachedHistoryEnd, isEnabled, langCode, loadedDigestSettings, locale, nextCursor,
    pageItems, view,
  ]);

  useEffect(() => {
    if (!isFeedVisible || !latestItem) return;
    setReadThrough(markAgentNewsReadThrough(latestItem.deliveredAt));
  }, [isFeedVisible, latestItem]);

  // The agent names a discussion after its first answer, and the feed shows that emoji on the news card
  useEffect(() => {
    if (!isEnabled) return undefined;

    return subscribeToAgentV2Updates((update) => {
      if (update.kind !== 'threadChanged' || !update.thread.messageCount) return;
      const { id: threadId, icon, news, digest } = update.thread;
      const discussion = { threadId, ...(icon && { icon }) };
      if (news) markDiscussion(news.eventId, discussion);
      if (digest) markDigestDiscussion(digest.id, discussion);
    });
  }, [isEnabled, markDigestDiscussion, markDiscussion]);

  return {
    items,
    locale,
    unreadEventId,
    hasMore: Boolean(nextCursor),
    isLoading,
    isLoadingMore,
    hasOlderPageFailed,
    isLookingForDigests,
    errorCode,
    refresh,
    loadMore,
    markDigestReached,
    markDiscussion,
    markDigestDiscussion,
    removeDiscussion,
  };
}

function removeLoadedDiscussion(feed: LoadedAgentNewsFeed, threadId: string): LoadedAgentNewsFeed {
  return {
    ...feed,
    pageItems: removeEntryDiscussions(feed.pageItems, threadId),
    discussions: removeDiscussionOf(feed.discussions, threadId),
  };
}

// A chat that was no discussion of these leaves them as they are, so the feed doesn't render again for it
function removeDiscussionOf(discussions: Record<string, AgentNewsDiscussion>, threadId: string) {
  if (!Object.values(discussions).some((discussion) => discussion.threadId === threadId)) return discussions;
  return Object.fromEntries(Object.entries(discussions).filter(([, discussion]) => discussion.threadId !== threadId));
}

function removeEntryDiscussions(entries: AgentNewsFeedEntry[], threadId: string) {
  if (!entries.some((entry) => entry.discussion?.threadId === threadId)) return entries;
  return entries.map((entry) => (
    entry.discussion?.threadId === threadId ? { ...entry, discussion: undefined } : entry
  ));
}

/** The digests delivered after `readThrough`, oldest first, or none before the first launch's mark */
function getAgentNewsUnreadDigests(digests: DigestEntry[], readThrough: string) {
  const readAt = Date.parse(readThrough);
  return digests.filter((digest) => Date.parse(digest.deliveredAt) > readAt);
}

function readDigestSettings(): DigestSettings {
  return {
    digestHour: DIGEST_HOUR, digestMinute: DIGEST_MINUTE, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

function isSameDigestSchedule(first: DigestSettings, second: DigestSettings) {
  return first.digestHour === second.digestHour
    && first.digestMinute === second.digestMinute
    && first.timeZone === second.timeZone;
}

function keepNews(entries?: AgentNewsFeedEntry[]) {
  return entries?.filter((entry) => entry.kind === 'news');
}

function keepNewsDiscussions(discussions: Record<string, AgentNewsDiscussion>) {
  return Object.fromEntries(Object.entries(discussions).filter(([key]) => key.startsWith('news-')));
}
