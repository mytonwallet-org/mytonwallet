import type { RefObject } from '../../lib/teact/teact';
import React, {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { AgentNewsFeedItemV2, AgentNewsFeedLocaleV2, AgentV2ErrorCode } from '../../api/agentV2/protocol/types';
import type { AgentNewsFeedAnchor } from '../../util/agent/agentV2LocalState';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';
import type { AgentNewsFeedView } from './agentNewsFeedView';
import { MediaType } from '../../global/types';

import {
  forceMeasure, getPhase, requestMeasure, requestMutation,
} from '../../lib/fasterdom/fasterdom';
import { getAgentV2LocalState } from '../../util/agent/agentV2LocalState';
import animateScroll, {
  cancelScrollAnimation, isAnimatingScroll, restartScrollAnimation,
} from '../../util/animateScroll';
import buildClassName from '../../util/buildClassName';
import { formatAgentDay } from '../agent/helpers/agentDateFormat';
import { buildAgentNewsStreamDays } from './agentNewsFeedItems';
import { buildAgentNewsPictures, getAgentNewsPictureId } from './agentNewsPictures';
import { getAgentV2LoadErrorText } from './agentV2Copy';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import { useStateRef } from '../../hooks/useStateRef';
import useSyncEffect from '../../hooks/useSyncEffect';

import AgentLoadFailure from '../agent/AgentLoadFailure';
import ScrollToBottomButton from '../agent/ScrollToBottomButton';
import AgentNewsHeader from './AgentNewsHeader';
import AgentNewsStreamPost, { getAgentNewsStreamPostKey } from './AgentNewsStreamPost';
import { AgentFailureCaption } from './AgentStatusNotice';

import styles from './AgentNewsStream.module.scss';

interface OwnProps {
  view: AgentNewsFeedView;
  onViewChange: (view: AgentNewsFeedView) => void;
  isActive: boolean;
  /** The oldest first; absent until the first page loads */
  items?: AgentNewsFeedEntry[];
  /** All news's entries, whose digests the bar keeps until the Digests view's first page comes */
  allItems?: AgentNewsFeedEntry[];
  /** The language of the feed's pages, which its news are shared in */
  locale?: AgentNewsFeedLocaleV2;
  /** The first news that was new as the visit started, from which on the posts show a dot */
  unreadEventId?: number;
  /** The first digest that was new as the Digests view was first shown on the visit */
  unreadDigestId?: string;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  /** An older page failed and neither it nor a first page has come since */
  hasOlderPageFailed?: boolean;
  /** The feed has no digest yet and goes on looking for one in older pages */
  isLookingForDigests?: boolean;
  /** Why the latest reading of the news failed */
  errorCode?: AgentV2ErrorCode;
  /** The discussions the user has written in, whose posts offer to continue them */
  continuedThreadIds?: Set<string>;
  /** The posts the user expanded on the visit, which stay whole as the feed switches views */
  expandedKeys: ReadonlySet<string>;
  scrollToLatestRef?: RefObject<NoneToVoidFunction | undefined>;
  onExpand: (key: string) => void;
  onRetry: NoneToVoidFunction;
  onLoadMore: NoneToVoidFunction;
  onDigestReached: (id: string) => void;
  onOpenDiscussion: (item: AgentNewsFeedItemV2, postElement?: HTMLElement) => void;
  /** Opens the discussion of a news item the headline of digest [digestId] names */
  onOpenNewsDiscussion: (eventId: number, digestId: string) => void;
  onOpenDigestDiscussion: (id: string, postElement?: HTMLElement) => void;
}

type DigestEntry = Extract<AgentNewsFeedEntry, { kind: 'digest' }>;

/**
 * The post on top of the stream, and the scroll position it was found or kept at, which the post the stream opens with
 * lacks until the stream places it
 */
type ScrollAnchor = AgentNewsFeedAnchor & { scrollTop?: number };

/** The post on top of the stream under the header, and how far under the scroll container's top it stands */
interface TopPost {
  post: HTMLElement;
  offset: number;
}

const NO_DIGESTS: DigestEntry[] = [];
// What the user does to scroll the list on their own, which hands the pinned digest back to the scroll position
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
// The keys that scroll the stream
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);
// A wheel's events this close together, their steps not growing, make one gesture, as its inertia
const WHEEL_GESTURE_GAP_MS = 300;
const WHEEL_GESTURE_MAX_GROWTH = 1.2;
// Older news start loading once the row with this many rows under it, or a row under it, comes into view, at the same
// row as on iOS and with Android's `AGENT_HISTORY_LOAD_THRESHOLD`. The day lines and the line under the new posts count
// as rows.
const OLDER_NEWS_THRESHOLD_ROW_COUNT = 5;
const SKELETON_POST_COUNT = 3;
// The widths of a skeleton post's lines, in percent of the text's width
const SKELETON_HEADLINE_WIDTHS = [92, 56];
const SKELETON_BODY_WIDTHS = [100, 96, 64];
const POST_SELECTOR = '[data-agent-news-stream-post]';
const ROW_SELECTOR = `${POST_SELECTOR}, [data-agent-news-day-line], [data-agent-news-caught-up]`;

/**
 * News's feed as a stream of posts, newest first, under a header of the pinned digests and the
 * switch to the digests alone. A line names each day, and a capsule stuck under the header names the day on top. Older
 * news load below; once the user scrolls away from the newest, a button takes them back up.
 */
function AgentNewsFeed({
  view,
  onViewChange,
  isActive,
  items: feedItems,
  allItems,
  locale,
  unreadEventId,
  unreadDigestId,
  hasMore,
  isLoading,
  isLoadingMore,
  hasOlderPageFailed,
  isLookingForDigests,
  errorCode,
  continuedThreadIds,
  expandedKeys,
  scrollToLatestRef,
  onExpand,
  onRetry,
  onLoadMore,
  onDigestReached,
  onOpenDiscussion,
  onOpenNewsDiscussion,
  onOpenDigestDiscussion,
}: OwnProps) {
  const lang = useLang();
  const scrollRef = useRef<HTMLDivElement>();
  const headerRef = useRef<HTMLDivElement>();
  const streamRef = useRef<HTMLDivElement>();
  // The posts on the page, top to bottom, found once they render rather than as the list scrolls
  const postElementsRef = useRef<HTMLElement[]>([]);
  // The posts, the day lines and the line under the new posts, top to bottom
  const rowElementsRef = useRef<HTMLElement[]>([]);
  const scrollAnchorRef = useRef<ScrollAnchor>();
  const hasOlderPageFailedRef = useStateRef(Boolean(hasOlderPageFailed));
  // The user scrolled the stream since an older page failed, which asks for the page again
  const isPageRetryAllowedRef = useRef(false);
  const [pageRetryGestureCount, setPageRetryGestureCount] = useState(0);
  const items = useMemo(() => (
    view === 'digests' ? feedItems?.filter((item) => item.kind === 'digest') : feedItems
  ), [feedItems, view]);
  const days = useMemo(() => items && buildAgentNewsStreamDays(items), [items]);
  const shownEntries = useMemo(() => days?.flatMap(({ entries }) => entries), [days]);
  // The Digests view keeps the digests All News has until its first page comes, so the bar doesn't blink to skeletons
  const digests = useMemo(
    () => (items ?? (view === 'digests' ? allItems : undefined))
      ?.filter((item): item is DigestEntry => item.kind === 'digest') ?? NO_DIGESTS,
    [allItems, items, view],
  );
  // The digest the pinned bar shows, as Telegram's pinned message. Until the list scrolls it shows the newest; a click
  // holds what it chose until the user scrolls the list again.
  const [pinnedDigestId, setPinnedDigestId] = useState<string>();
  const [isPinnedDigestHeld, setIsPinnedDigestHeld] = useState(false);
  const pinnedIndex = getPinnedDigestIndex(digests, pinnedDigestId);
  const [isAwayFromLatest, setIsAwayFromLatest] = useState(false);
  // The newest day's capsule shows stuck under the header only once the stream is scrolled away from its top, as it has
  // no line of its own over the first post
  const [isScrolledFromTop, setIsScrolledFromTop] = useState(false);
  // Grows as the stream changes its width, which wraps the posts' lines anew
  const [layoutKey, setLayoutKey] = useState(0);
  // The posts from the first one that was new as the visit started show a dot, and a line ends them
  const unreadSince = useMemo(() => {
    const unreadEntry = items?.find((entry) => (
      entry.kind === 'news' ? entry.eventId === unreadEventId : entry.id === unreadDigestId
    ));
    return unreadEntry && Date.parse(unreadEntry.deliveredAt);
  }, [items, unreadDigestId, unreadEventId]);
  const caughtUpKey = useMemo(() => {
    if (unreadSince === undefined || !shownEntries) return undefined;
    const readIndex = shownEntries.findIndex((entry) => Date.parse(entry.deliveredAt) < unreadSince);
    return readIndex > 0 ? getAgentNewsStreamPostKey(shownEntries[readIndex - 1]) : undefined;
  }, [shownEntries, unreadSince]);
  // The media viewer pages through the pictures of the news loaded, in the stream's order
  const pictures = useMemo(() => {
    const newsItems = shownEntries?.filter((entry) => entry.kind === 'news');
    return newsItems
      ? buildAgentNewsPictures(newsItems.map((item) => ({ ...item, time: item.deliveredAt })), 'feed', locale)
      : undefined;
  }, [locale, shownEntries]);

  useEffect(() => {
    const stream = streamRef.current!;
    postElementsRef.current = Array.from(stream.querySelectorAll<HTMLElement>(POST_SELECTOR));
    rowElementsRef.current = Array.from(stream.querySelectorAll<HTMLElement>(ROW_SELECTOR));
  }, [caughtUpKey, days]);

  // The post on top keeps its place on the screen, as on iOS, as newer posts that a reload brings come in above it and
  // as the posts above it settle their height, a new long one folding to its tenth line a frame later. The stream turns
  // the browser's own scroll anchoring off. At its newest, the stream has no post to keep, and the new posts show.
  const findTopPost = useLastCallback((container: HTMLElement): TopPost | undefined => {
    const containerTop = container.getBoundingClientRect().top;
    const post = findFirstPostBelow(postElementsRef.current, containerTop + headerRef.current!.offsetHeight);
    return post && { post, offset: post.getBoundingClientRect().top - containerTop };
  });

  const restoreScrollAnchor = useLastCallback(() => {
    const anchor = scrollAnchorRef.current;
    if (!anchor) return;

    const container = scrollRef.current!;

    // An animated scroll takes its target's new place
    if (isAnimatingScroll(container)) {
      restartScrollAnimation();
      return;
    }

    const post = findPost(streamRef.current!, anchor.key);
    if (!post) return;

    measureLayout(() => {
      const { scrollTop } = container;
      // The user scrolled since, and the scroll's measure finds the post on top anew
      if (anchor.scrollTop !== undefined && scrollTop !== anchor.scrollTop && !getIsScrollClamped(container, anchor)) {
        return;
      }

      const offset = getOffsetInContainer(post, container);
      if (offset !== anchor.offset) {
        // The stream scrolls smoothly (`.custom-scroll`), which would slide the posts away and back. `scrollTo` lays
        // the page out, so it runs where the layout is read.
        container.scrollTo({ top: scrollTop + offset - anchor.offset, behavior: 'instant' });
      }
      scrollAnchorRef.current = { ...anchor, scrollTop: container.scrollTop };
    });
  });

  // The post on top is found before the stream changes, kept first where it was, as the posts above it may have folded
  // since the last frame
  useSyncEffect(() => {
    const container = scrollRef.current;
    const anchor = scrollAnchorRef.current;
    // The post the stream opened with waits for the posts
    if (!container || (anchor && anchor.scrollTop === undefined)) return;

    measureLayout(() => {
      restoreScrollAnchor();
      const { scrollTop } = container;
      const topPost = scrollTop > 0 ? findTopPost(container) : undefined;
      scrollAnchorRef.current = topPost && getScrollAnchor(topPost, scrollTop);
    });
  }, [shownEntries]);

  // The post the stream opened with is gone from the posts it shows, and the stream stays where it is
  const dropMissingAnchor = useLastCallback(() => {
    const anchor = scrollAnchorRef.current;
    if (anchor && anchor.scrollTop === undefined && shownEntries?.length) scrollAnchorRef.current = undefined;
  });

  useLayoutEffect(() => {
    restoreScrollAnchor();
    dropMissingAnchor();
  }, [dropMissingAnchor, restoreScrollAnchor, shownEntries]);

  // The stream opens again in this view with the post that was on top where it stood, as when the app switches
  // layouts, once the posts are in, and keeps it there as the posts above it fold to their tenth line and the header
  // takes its height
  useLayoutEffect(() => {
    const anchor = getAgentV2LocalState().newsFeedAnchorOnMount[view];
    if (!anchor) return;

    scrollAnchorRef.current = { key: anchor.key, offset: anchor.offset };
    restoreScrollAnchor();
    dropMissingAnchor();
  }, [dropMissingAnchor, restoreScrollAnchor, view]);

  useEffect(() => {
    const stream = streamRef.current!;
    let width = 0;
    const heights = new Map<Element, number>();
    const observer = new ResizeObserver((entries) => {
      let hasHeightChanged = false;
      entries.forEach(({ target, contentRect }) => {
        if (target === stream && contentRect.width !== width) {
          width = contentRect.width;
          setLayoutKey((key) => key + 1);
        }
        if (heights.get(target) !== contentRect.height) {
          heights.set(target, contentRect.height);
          hasHeightChanged = true;
        }
      });
      if (hasHeightChanged) restoreScrollAnchor();
    });
    observer.observe(headerRef.current!);
    observer.observe(stream);
    return () => observer.disconnect();
  }, [restoreScrollAnchor]);

  // A scroll the user made for a page that failed before doesn't ask for the next one that fails
  useSyncEffect(() => {
    if (!hasOlderPageFailed) isPageRetryAllowedRef.current = false;
  }, [hasOlderPageFailed]);

  // After an older page failed, older pages wait for the user to scroll the stream, also one too short to scroll, as
  // iOS and Android ask for them as the user drags: once for each wheel gesture, drag, press of a scroll key and press
  // on the scrollbar. The stream's own scrolls, which keep its post in place, don't ask for them.
  useEffect(() => {
    const container = scrollRef.current!;
    let lastWheel: { timeStamp: number; deltaY: number; peak: number } | undefined;
    let isTouchGestureCounted = false;

    function allowPageRetry() {
      if (!hasOlderPageFailedRef.current || isPageRetryAllowedRef.current) return false;

      isPageRetryAllowedRef.current = true;
      setPageRetryGestureCount((count) => count + 1);
      return true;
    }

    function handleWheel(event: WheelEvent) {
      const previous = lastWheel;
      const step = Math.abs(event.deltaY);
      // A gesture's steps grow as it speeds up and fall in its inertia; steps growing again after they fell are a new
      // flick of the wheel
      const isSameGesture = previous && event.timeStamp - previous.timeStamp < WHEEL_GESTURE_GAP_MS
        && Math.sign(event.deltaY) === Math.sign(previous.deltaY)
        && !(
          Math.abs(previous.deltaY) < previous.peak
          && step > Math.abs(previous.deltaY) * WHEEL_GESTURE_MAX_GROWTH + 1
        );
      lastWheel = {
        timeStamp: event.timeStamp,
        deltaY: event.deltaY,
        peak: isSameGesture ? Math.max(previous.peak, step) : step,
      };
      if (!isSameGesture) allowPageRetry();
    }

    function handleTouchStart() {
      isTouchGestureCounted = false;
    }

    // A drag asks once, at its first move after the page failed
    function handleTouchMove() {
      if (isTouchGestureCounted || !hasOlderPageFailedRef.current) return;

      isTouchGestureCounted = true;
      allowPageRetry();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!event.repeat && SCROLL_KEYS.has(event.key)) allowPageRetry();
    }

    // A press of the mouse or the pen on the stream's scrollbar, past the sides of the stream's content. A touch asks
    // at its first move.
    function handlePointerDown(event: PointerEvent) {
      if (event.target !== container || event.pointerType === 'touch') return;

      if (event.offsetX < 0 || event.offsetX >= container.clientWidth) allowPageRetry();
    }

    container.addEventListener('wheel', handleWheel, { passive: true });
    // A post stops its touch's `touchstart` for its long press, so the stream hears it on the way down
    container.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: true });
    container.addEventListener('keydown', handleKeyDown);
    container.addEventListener('pointerdown', handlePointerDown);
    return () => {
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('touchstart', handleTouchStart, true);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('keydown', handleKeyDown);
      container.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [hasOlderPageFailedRef]);

  // Older news load as the user nears the oldest posts
  useEffect(() => {
    const rows = rowElementsRef.current;
    const isPagingHeld = hasOlderPageFailed && !isPageRetryAllowedRef.current;
    if (!isActive || !hasMore || isLoading || isLoadingMore || isPagingHeld || !rows.length) return undefined;

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      if (hasOlderPageFailedRef.current && !isPageRetryAllowedRef.current) return;

      isPageRetryAllowedRef.current = false;
      onLoadMore();
    }, { root: scrollRef.current });
    rows.slice(Math.max(0, rows.length - 1 - OLDER_NEWS_THRESHOLD_ROW_COUNT)).forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [
    caughtUpKey, days, hasMore, hasOlderPageFailed, hasOlderPageFailedRef, isActive, isLoading, isLoadingMore,
    onLoadMore, pageRetryGestureCount,
  ]);

  // A digest the user reaches tells the feed how far back to read ahead
  useEffect(() => {
    const digestPosts = postElementsRef.current.filter((element) => element.dataset.agentNewsDigestId);
    if (!isActive || !digestPosts.length) return undefined;

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(({ isIntersecting, target }) => {
        if (isIntersecting) onDigestReached((target as HTMLElement).dataset.agentNewsDigestId!);
      });
    }, { root: scrollRef.current });
    digestPosts.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [days, isActive, onDigestReached]);

  useEffect(() => {
    if (!isPinnedDigestHeld) return undefined;

    function releasePinnedDigest() {
      setIsPinnedDigestHeld(false);
    }

    // The click's own events come first, so the hold starts with the next thing the user does
    const timeout = window.setTimeout(() => {
      USER_SCROLL_EVENTS.forEach((name) => document.addEventListener(name, releasePinnedDigest, true));
    });
    return () => {
      window.clearTimeout(timeout);
      USER_SCROLL_EVENTS.forEach((name) => document.removeEventListener(name, releasePinnedDigest, true));
    };
  }, [isPinnedDigestHeld]);

  // The bar follows the user's scrolling and shows the nearest digest above the posts on screen, or the newest of all
  const handleScroll = useLastCallback(() => {
    const container = scrollRef.current!;
    requestMeasure(() => {
      const anchor = scrollAnchorRef.current;
      // The browser pulled the position in as the posts above folded, and the stream keeps its post in place
      if (anchor && getIsScrollClamped(container, anchor)) restoreScrollAnchor();

      const { scrollTop, clientHeight } = container;
      const topPost = findTopPost(container);
      // A scroll the stream made to keep the post on top in place leaves it the post on top
      if (scrollTop !== scrollAnchorRef.current?.scrollTop) {
        const newAnchor = scrollTop > 0 && topPost ? getScrollAnchor(topPost, scrollTop) : undefined;
        scrollAnchorRef.current = newAnchor;
        getAgentV2LocalState().newsFeedAnchorOnMount[view] = newAnchor
          && { key: newAnchor.key, offset: newAnchor.offset };
      }
      setIsAwayFromLatest(scrollTop > clientHeight);
      setIsScrolledFromTop(scrollTop > 0);
      if (!digests.length || isPinnedDigestHeld || isAnimatingScroll(container)) return;

      const index = getPinnedDigestIndexForTopPost(topPost?.post, shownEntries!, digests);
      if (index !== pinnedIndex) setPinnedDigestId(digests[index].id);
    });
  });

  const handleScrollToLatest = useLastCallback(() => {
    const container = scrollRef.current!;
    requestMeasure(() => {
      requestMutation(animateScroll(container, () => 0));
    });
  });

  const jumpToLatest = useLastCallback(() => {
    const container = scrollRef.current!;
    scrollAnchorRef.current = undefined;
    getAgentV2LocalState().newsFeedAnchorOnMount[view] = undefined;
    if (isAnimatingScroll(container)) cancelScrollAnimation();
    requestMeasure(() => container.scrollTo({ top: 0, behavior: 'instant' }));
  });

  useLayoutEffect(() => {
    if (!scrollToLatestRef || !isActive) return undefined;

    scrollToLatestRef.current = jumpToLatest;
    return () => {
      if (scrollToLatestRef.current === jumpToLatest) scrollToLatestRef.current = undefined;
    };
  }, [isActive, jumpToLatest, scrollToLatestRef]);

  // A click goes to the digest the bar shows, as on Telegram's pinned message, and the bar moves on to the one before
  // it, and from the oldest back to the newest
  const handlePinnedDigestClick = useLastCallback(() => {
    const previousIndex = pinnedIndex === 0 ? digests.length - 1 : pinnedIndex - 1;
    scrollToDigest(digests[pinnedIndex].id);
    setPinnedDigestId(digests[previousIndex].id);
  });

  const handleToggleDigests = useLastCallback(() => {
    onViewChange(view === 'digests' ? 'all' : 'digests');
  });

  const handleOpenDiscussion = useLastCallback((entry: AgentNewsFeedEntry, postElement: HTMLElement) => {
    if (entry.kind === 'news') {
      onOpenDiscussion(entry, postElement);
    } else {
      onOpenDigestDiscussion(entry.id, postElement);
    }
  });

  // A picture is opened from a post, and posts render only from `items`, from which `pictures` is built
  const handleOpenPicture = useLastCallback((eventId: number) => {
    getActions().openMediaViewer({
      mediaType: MediaType.AgentNews,
      mediaId: getAgentNewsPictureId('feed', eventId),
      pictures: pictures!,
    });
  });

  // Goes to the digest as Telegram's pinned panel goes to its message: in the middle of the list under the header when
  // it fits there, otherwise with its top under the header, and holds the bar on it until the user scrolls
  function scrollToDigest(id: string) {
    const container = scrollRef.current!;
    const post = postElementsRef.current.find((element) => element.dataset.agentNewsDigestId === id);
    if (!post) return;

    setIsPinnedDigestHeld(true);
    requestMeasure(() => {
      requestMutation(animateScroll(container, () => {
        const headerHeight = headerRef.current!.offsetHeight;
        const { top, height } = post.getBoundingClientRect();
        const postTop = top - container.getBoundingClientRect().top + container.scrollTop;
        const available = container.clientHeight - headerHeight;
        return Math.max(0, postTop - headerHeight - Math.max(0, (available - height) / 2));
      }));
    });
  }

  function renderStream() {
    if (!days?.length) {
      if (errorCode) {
        return (
          <AgentLoadFailure text={getAgentV2LoadErrorText(errorCode, lang)} isRetrying={isLoading} onRetry={onRetry} />
        );
      }
      if (!days) return renderSkeleton();

      return (
        <div className={styles.empty}>
          {lang(view === 'digests' ? '$agent_news_digests_empty' : '$agent_news_empty')}
        </div>
      );
    }

    return (
      <>
        {/* A failed refresh keeps the news shown, under its failure */}
        {errorCode && (
          <div className={styles.failure}>
            <AgentFailureCaption
              text={getAgentV2LoadErrorText(errorCode, lang)}
              isRetryDisabled={isLoading}
              onRetry={onRetry}
            />
          </div>
        )}
        {days.map(({ dayStartAt, entries }, dayIndex) => (
          <section key={dayStartAt} className={styles.dayGroup} data-agent-news-day>
            <div
              className={buildClassName(styles.dayLine, dayIndex === 0 && styles.dayLineNewest)}
              data-agent-news-day-line
            >
              <span
                className={buildClassName(
                  styles.dayCapsule, dayIndex === 0 && !isScrolledFromTop && styles.dayCapsuleHidden,
                )}
              >
                {formatAgentDay(lang, dayStartAt)}
              </span>
            </div>
            {entries.flatMap((entry, index) => {
              const key = getAgentNewsStreamPostKey(entry);
              const threadId = entry.discussion?.threadId;
              const post = (
                <AgentNewsStreamPost
                  key={key}
                  entry={entry}
                  locale={locale}
                  isUnread={unreadSince !== undefined && Date.parse(entry.deliveredAt) >= unreadSince}
                  isDiscussionContinued={
                    entry.kind === 'news' && Boolean(threadId && continuedThreadIds?.has(threadId))
                  }
                  isExpanded={expandedKeys.has(key)}
                  isInDigestsView={view === 'digests'}
                  noSeparator={index === entries.length - 1 || key === caughtUpKey}
                  layoutKey={layoutKey}
                  onExpand={onExpand}
                  onOpenDiscussion={handleOpenDiscussion}
                  onOpenDigestNews={onOpenNewsDiscussion}
                  onOpenPicture={handleOpenPicture}
                />
              );

              return key === caughtUpKey ? [post, (
                <div key="caught-up" className={styles.caughtUp} data-agent-news-caught-up>
                  {lang('$agent_news_all_caught_up')}
                </div>
              )] : [post];
            })}
          </section>
        ))}
      </>
    );
  }

  function renderSkeleton() {
    return (
      <div className={styles.skeleton} role="status" aria-label={lang('Loading...')}>
        {Array.from({ length: SKELETON_POST_COUNT }, (_, index) => (
          <div key={index} className={styles.skeletonPost}>
            <div className={buildClassName(styles.skeletonShape, styles.skeletonAvatar)} />
            {/* The headline's and the body's lines, a picture in every other post and Discuss, as on iOS */}
            <div className={styles.skeletonLines}>
              {SKELETON_HEADLINE_WIDTHS.map((width) => (
                <div
                  key={`headline-${width}`}
                  className={buildClassName(styles.skeletonShape, styles.skeletonLine)}
                  style={`width: ${width}%`}
                />
              ))}
              <div className={styles.skeletonBody}>
                {SKELETON_BODY_WIDTHS.map((width) => (
                  <div
                    key={`body-${width}`}
                    className={buildClassName(styles.skeletonShape, styles.skeletonLine)}
                    style={`width: ${width}%`}
                  />
                ))}
              </div>
              {index % 2 === 0 && <div className={buildClassName(styles.skeletonShape, styles.skeletonPicture)} />}
              <div className={buildClassName(styles.skeletonShape, styles.skeletonPill)} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  // The bar holds the digests' skeleton until the first page comes, and while older pages may still bring a digest, so
  // the header doesn't collapse and open again
  const isLookingForPinnedDigests = (!items && !errorCode) || Boolean(isLookingForDigests && view === 'all');
  const hasHeaderBar = view === 'digests' || Boolean(digests[pinnedIndex]) || isLookingForPinnedDigests;

  return (
    <section className={styles.root} aria-label={lang('News')}>
      <div
        ref={scrollRef}
        data-agent-news-scroll
        className={buildClassName(styles.scroll, !hasHeaderBar && styles.scrollHeaderCollapsed, 'custom-scroll')}
        onScroll={handleScroll}
      >
        <div ref={headerRef} className={styles.headerBand} data-agent-news-header>
          <AgentNewsHeader
            view={view}
            digests={digests}
            pinnedIndex={pinnedIndex}
            isLoading={isLookingForPinnedDigests}
            hasBar={hasHeaderBar}
            onToggleDigests={handleToggleDigests}
            onPinnedDigestClick={handlePinnedDigestClick}
          />
        </div>
        <div ref={streamRef} className={styles.stream}>
          {renderStream()}
        </div>
      </div>
      <ScrollToBottomButton
        isVisible={isActive && isAwayFromLatest}
        isPointingUp
        className={styles.scrollButton}
        onClick={handleScrollToLatest}
      />
    </section>
  );
}

export default memo(AgentNewsFeed);

/** The digest the bar was given among those loaded, or the newest when it was given none or that one went */
function getPinnedDigestIndex(digests: DigestEntry[], id?: string) {
  const index = id === undefined ? -1 : digests.findIndex((digest) => digest.id === id);
  return index >= 0 ? index : digests.length - 1;
}

/**
 * The nearest digest above `topPost`, the post on top under the header, as Telegram shows the pinned message above the
 * messages on screen, or the newest of all when none is above
 */
function getPinnedDigestIndexForTopPost(
  topPost: HTMLElement | undefined, shownEntries: AgentNewsFeedEntry[], digests: DigestEntry[],
) {
  const topKey = topPost?.dataset.agentNewsStreamPost;
  const topPosition = topKey === undefined
    ? -1
    : shownEntries.findIndex((entry) => getAgentNewsStreamPostKey(entry) === topKey);
  if (topPosition < 0) return digests.length - 1;

  const index = digests.findIndex((digest) => {
    const position = shownEntries.indexOf(digest);
    return position < topPosition;
  });
  return index >= 0 ? index : digests.length - 1;
}

/**
 * The browser pulled the position in to the stream's new end, as the posts above folded, rather than the user: the
 * position the post was kept at is past the end now
 */
function getIsScrollClamped(container: HTMLElement, anchor: ScrollAnchor) {
  const { scrollTop, scrollHeight, clientHeight } = container;
  const maxScrollTop = scrollHeight - clientHeight;
  return anchor.scrollTop !== undefined && anchor.scrollTop > maxScrollTop + 1 && scrollTop >= maxScrollTop - 1;
}

function getScrollAnchor({ post, offset }: TopPost, scrollTop: number): ScrollAnchor {
  return { key: post.dataset.agentNewsStreamPost!, offset, scrollTop };
}

function findPost(stream: HTMLElement, key: string) {
  for (const post of stream.querySelectorAll<HTMLElement>(POST_SELECTOR)) {
    if (post.dataset.agentNewsStreamPost === key) return post;
  }

  return undefined;
}

function getOffsetInContainer(element: HTMLElement, container: HTMLElement) {
  return element.getBoundingClientRect().top - container.getBoundingClientRect().top;
}

// The stream renders and runs its layout effects in the mutation phase, where the layout is read through `forceMeasure`
function measureLayout<T>(measure: () => T): T {
  return getPhase() === 'mutate' ? forceMeasure(measure) : measure();
}

/** The first of the posts, top to bottom, that ends below `lineY` */
function findFirstPostBelow(posts: HTMLElement[], lineY: number): HTMLElement | undefined {
  let low = 0;
  let high = posts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (posts[middle].getBoundingClientRect().bottom > lineY) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return posts[low];
}
