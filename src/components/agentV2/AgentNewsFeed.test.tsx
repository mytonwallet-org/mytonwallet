import React, { requestAfterRender } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type {
  AgentNewsFeedDigestV2, AgentNewsFeedItemV2, AgentNewsFeedLocaleV2, AgentNewsFeedPageV2,
} from '../../api/agentV2/protocol/types';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';
import type { AgentNewsFeedView } from './agentNewsFeedView';

import { getAgentV2LocalState } from '../../util/agent/agentV2LocalState';
import { publishAgentV2Update } from '../../util/agentV2Updates';
import * as animateScrollModule from '../../util/animateScroll';
import Deferred from '../../util/Deferred';
import { pause, waitFor } from '../../util/schedulers';
import { callApi } from '../../api';
import { mergeAgentNewsFeedEntries } from './agentNewsFeedItems';
import {
  getAgentNewsDigestsReadThrough,
  getAgentNewsReadThrough,
  markAgentNewsDigestsReadThrough,
  markAgentNewsReadThrough,
} from './agentNewsReadState';
import useAgentNewsFeed from './useAgentNewsFeed';

import AgentNewsFeed from './AgentNewsFeed';

const mockOpenMediaViewer = jest.fn();
jest.mock('../../global', () => {
  const actual = jest.requireActual<typeof import('../../global')>('../../global');
  return {
    ...actual,
    getActions: () => ({ ...actual.getActions(), openMediaViewer: mockOpenMediaViewer }),
    withGlobal: () => (Component: unknown) => Component,
  };
});
jest.mock('../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../util/windowEnvironment', () => ({
  ...jest.requireActual('../../util/windowEnvironment'),
  REM: 20,
}));
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string, value?: Record<string, unknown>) => (
    value ? `${key} ${Object.values(value).join(' ')}` : key
  ), { code: 'en' }),
}));

const ITEMS: AgentNewsFeedItemV2[] = [2, 3].map((eventId) => ({
  eventId,
  deliveredAt: `2026-10-2${eventId}T09:00:00.000Z`,
  headline: `News ${eventId}`,
  body: 'Body',
  sources: [],
}));

const DIGEST: AgentNewsFeedDigestV2 = {
  id: 'digest', deliveredAt: '2026-10-22T21:00:00.000Z', total: 5,
  top: [{ eventId: 2, headline: 'News 2' }, { eventId: 3, headline: 'News 3' }],
};
const POST_SELECTOR = '[data-agent-news-stream-post]';
// Delivered at noon, on the same day in any time zone of the test
const DIGEST_2: AgentNewsFeedDigestV2 = {
  id: 'digest-2', deliveredAt: '2026-10-23T12:00:00.000Z', total: 1, top: [{ eventId: 3, headline: 'News 3' }],
};
const NOON_DIGEST: AgentNewsFeedDigestV2 = { ...DIGEST, deliveredAt: '2026-10-22T12:00:00.000Z' };

describe('AgentNewsFeed', () => {
  let root: HTMLDivElement;
  let portals: HTMLDivElement;
  let observers: { callback: IntersectionObserverCallback; targets: Element[] }[];
  const OriginalIntersectionObserver = global.IntersectionObserver;

  // A post measures its lines to fold its text, which jsdom lays out none of
  beforeAll(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    });
  });

  afterAll(() => {
    delete (Range.prototype as Partial<Range>).getClientRects;
  });

  beforeEach(() => {
    observers = [];
    global.IntersectionObserver = class {
      targets: Element[] = [];

      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback, targets: this.targets });
      }

      observe(target: Element) {
        this.targets.push(target);
      }

      unobserve() {}

      disconnect() {
        this.targets.length = 0;
      }
    } as unknown as typeof IntersectionObserver;
    root = document.createElement('div');
    portals = document.createElement('div');
    portals.id = 'portals';
    document.body.append(root, portals);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    portals.remove();
    global.IntersectionObserver = OriginalIntersectionObserver;
    localStorage.clear();
    getAgentV2LocalState().newsFeedAnchorOnMount = {};
    mockOpenMediaViewer.mockClear();
  });

  it('shows the news newest first, as posts, each day under its line', async () => {
    // Just after noon, on the same day in any time zone of the test
    const items = ITEMS.map((item) => ({ ...item, deliveredAt: item.deliveredAt.replace('T09:00', 'T12:00') }));
    const digest = { ...NOON_DIGEST, deliveredAt: '2026-10-22T12:01:00.000Z' };
    renderFeed({ items: mergeAgentNewsFeedEntries(items, [digest]) });
    await pause(20);

    expect(getPostKeys()).toEqual(['news-3', 'digest-digest', 'news-2']);
    const days = Array.from(root.querySelectorAll('[data-agent-news-day]'));
    expect(days.map((day) => day.querySelectorAll(POST_SELECTOR).length)).toEqual([1, 2]);
    // The time alone stands under the avatar, the line over the day's posts telling the day
    const time = root.querySelector('[data-agent-news-stream-post="news-3"] time')!;
    expect(time.getAttribute('datetime')).toBe(items[1].deliveredAt);
    expect(time.textContent).toMatch(/^\d{1,2}:\d{2}\s[AP]M$/);
  });

  it('marks the posts that came since the visit started and ends them with a line', async () => {
    const items = [1, 2, 3, 4].map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T1${eventId}:00:00.000Z`,
    }));
    renderFeed({ items: mergeAgentNewsFeedEntries(items), unreadEventId: 3 });
    await pause(20);

    const unreadKeys = Array.from(root.querySelectorAll(POST_SELECTOR))
      .filter((post) => post.querySelector('[aria-label="Unread"]'))
      .map((post) => post.getAttribute('data-agent-news-stream-post'));
    expect(unreadKeys).toEqual(['news-4', 'news-3']);
    const caughtUp = root.querySelector('[data-agent-news-caught-up]')!;
    expect(caughtUp.textContent).toBe('$agent_news_all_caught_up');
    expect(caughtUp.previousElementSibling!.getAttribute('data-agent-news-stream-post')).toBe('news-3');

    // With nothing read below them, the new posts end with no line
    renderFeed({ items: mergeAgentNewsFeedEntries(items), unreadEventId: 1 });
    await pause(20);
    expect(root.querySelector('[data-agent-news-caught-up]')).toBeNull();
  });

  it('opens a post\'s discussion from Discuss, and a digest\'s headline or discussion from its post', async () => {
    const onOpenDiscussion = jest.fn();
    const onOpenNewsDiscussion = jest.fn();
    const onOpenDigestDiscussion = jest.fn();
    renderFeed({
      items: mergeAgentNewsFeedEntries(ITEMS, [NOON_DIGEST]),
      onOpenDiscussion,
      onOpenNewsDiscussion,
      onOpenDigestDiscussion,
    });
    await pause(20);

    const newsPost = root.querySelector<HTMLElement>('[data-agent-news-stream-post="news-3"]')!;
    newsPost.querySelector<HTMLButtonElement>('[data-agent-news-discuss]')!.click();
    expect(onOpenDiscussion).toHaveBeenCalledWith(expect.objectContaining({ eventId: 3 }), newsPost);

    const digestPost = root.querySelector<HTMLElement>('[data-agent-news-stream-post="digest-digest"]')!;
    digestPost.querySelectorAll<HTMLButtonElement>('[data-agent-news-digest-headline]')[1].click();
    expect(onOpenNewsDiscussion).toHaveBeenCalledWith(3, 'digest');
    digestPost.querySelector<HTMLButtonElement>('[data-agent-news-discuss]')!.click();
    expect(onOpenDigestDiscussion).toHaveBeenCalledWith('digest', digestPost);
  });

  it('heads a digest with its target and title in All News, and starts it with its headlines in Digests', async () => {
    const entries = mergeAgentNewsFeedEntries(ITEMS, [NOON_DIGEST]);
    const getDigestPost = () => root.querySelector<HTMLElement>('[data-agent-news-stream-post="digest-digest"]')!;
    // The column of the posts' avatars, which holds a digest's target
    const getSide = () => getDigestPost().firstElementChild!;
    renderFeed({ items: entries });
    await pause(20);
    expect(getDigestPost().querySelector('h3')!.textContent).toBe('$agent_digest_title');
    expect(getSide().childElementCount).toBe(1);
    expect(getDigestPost().textContent).not.toContain('$agent_digest_more');

    renderFeed({ items: entries, view: 'digests' });
    await pause(20);
    expect(getDigestPost().querySelector('h3')).toBeNull();
    expect(getSide().childElementCount).toBe(0);
    expect(getDigestPost().querySelectorAll('[data-agent-news-digest-headline]')).toHaveLength(2);
    expect(getDigestPost().textContent).not.toContain('$agent_digest_more');
  });

  it('shares its news and their pictures in the language of its pages, in the stream\'s order', async () => {
    const items = ITEMS.map((item) => ({
      ...item, imageUrl: `https://pulse.mytonwallet.org/images/${item.eventId}.jpg`,
    }));
    renderFeed({ items: mergeAgentNewsFeedEntries(items), locale: 'ru' });
    await pause(20);

    // A picture opens once it shows
    const picture = root.querySelector<HTMLImageElement>('[data-agent-news-stream-post="news-2"] img')!;
    picture.dispatchEvent(new Event('load'));
    await pause(20);
    picture.click();
    const { mediaId, pictures } = mockOpenMediaViewer.mock.calls[0][0];
    expect(pictures.ids).toEqual(['agent-news-feed-3', 'agent-news-feed-2']);
    expect(mediaId).toBe('agent-news-feed-2');
    pictures.ids.forEach((id: string) => expect(pictures.byId[id].news.locale).toBe('ru'));
  });

  it('pins the digests as Telegram pins messages, a click going to the shown one and on to the next', async () => {
    renderFeed({ items: mergeAgentNewsFeedEntries(ITEMS, [NOON_DIGEST, DIGEST_2]) });
    await pause(20);

    const getPinnedDigest = () => root.querySelector<HTMLButtonElement>('[data-agent-news-pinned-digest]')!;
    // The newest digest shows first, its headlines as the text
    expect(getPinnedDigest().getAttribute('aria-label')).toContain('News 3');
    expect(getPinnedDigest().getAttribute('aria-label')).not.toContain('News 2');
    getPinnedDigest().click();
    expect(await waitFor(() => getPinnedDigest().getAttribute('aria-label')!.includes('News 2'), 10, 300))
      .toBe(true);
    // From the oldest back to the newest
    getPinnedDigest().click();
    expect(await waitFor(() => !getPinnedDigest().getAttribute('aria-label')!.includes('News 2'), 10, 300))
      .toBe(true);

    // Without digests the header holds nothing
    renderFeed({ items: mergeAgentNewsFeedEntries(ITEMS) });
    await pause(20);
    expect(root.querySelector('[data-agent-news-pinned-digest]')).toBeNull();
    expect(root.querySelector('[data-agent-news-digests-toggle]')).toBeNull();
  });

  it('switches to the digests alone, where the bar keeps the pinned digest\'s day and text', async () => {
    const onViewChange = jest.fn();
    renderFeed({ items: mergeAgentNewsFeedEntries(ITEMS, [NOON_DIGEST, DIGEST_2]), onViewChange });
    await pause(20);
    const pinnedText = root.querySelector('[data-agent-news-pinned-digest]')!.textContent;

    const toggle = root.querySelector<HTMLButtonElement>('[data-agent-news-digests-toggle]')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(onViewChange).toHaveBeenCalledWith('digests');

    renderFeed({ view: 'digests', items: mergeAgentNewsFeedEntries(ITEMS, [NOON_DIGEST, DIGEST_2]), onViewChange });
    await pause(20);
    expect(getPostKeys()).toEqual(['digest-digest-2', 'digest-digest']);
    expect(root.querySelector('[data-agent-news-pinned-digest]')!.textContent).toBe(pinnedText);
    const digestsToggle = root.querySelector<HTMLButtonElement>('[data-agent-news-digests-toggle]')!;
    expect(digestsToggle.getAttribute('aria-pressed')).toBe('true');
    digestsToggle.click();
    expect(onViewChange).toHaveBeenLastCalledWith('all');

    // Without digests, the bar keeps the switch back to all news
    renderFeed({ view: 'digests', items: [], onViewChange });
    await pause(20);
    expect(root.querySelector('[data-agent-news-pinned-digest]')).toBeNull();
    expect(root.querySelector('[data-agent-news-digests-toggle]')).not.toBeNull();
  });

  it('loads older news as the user nears the oldest posts, once the first page is in', async () => {
    const onLoadMore = jest.fn();
    // At noon, on the same day in any time zone of the test
    const items = Array.from({ length: 8 }, (_, index) => ({
      ...ITEMS[0], eventId: index + 1, deliveredAt: `2026-10-22T12:0${index + 1}:00.000Z`,
    }));
    renderFeed({ items: mergeAgentNewsFeedEntries(items), hasMore: true, isLoading: true, onLoadMore });
    await pause(20);
    expect(getLoadTriggers()).toEqual([]);

    renderFeed({ items: mergeAgentNewsFeedEntries(items), hasMore: true, onLoadMore });
    await pause(20);
    // As on Android and iOS, at the row with five rows under it, of the day's line and news 8 to 1, or a row under it
    expect(getLoadTriggers()).toEqual(['news-6', 'news-5', 'news-4', 'news-3', 'news-2', 'news-1']);
    const observer = observers.find(({ targets }) => targets.length === 6)!;
    const getEntry = (target: Element, isIntersecting: boolean) => (
      { isIntersecting, target } as IntersectionObserverEntry
    );
    observer.callback(observer.targets.map((target) => getEntry(target, false)), {} as IntersectionObserver);
    expect(onLoadMore).not.toHaveBeenCalled();
    // The oldest post comes into view past the row, as when a page that brought few rows came in at the bottom
    observer.callback([getEntry(observer.targets[5], true)], {} as IntersectionObserver);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('asks for an older page that failed again once for each scroll of the user\'s, not at once', async () => {
    const onLoadMore = jest.fn();
    const items = mergeAgentNewsFeedEntries(Array.from({ length: 8 }, (_, index) => ({
      ...ITEMS[0], eventId: index + 1, deliveredAt: `2026-10-22T12:0${index + 1}:00.000Z`,
    })));
    const getLoadObserver = () => observers.filter(({ targets }) => targets.length).at(-1);
    const reachOldest = () => {
      const { callback, targets } = getLoadObserver()!;
      callback([{ isIntersecting: true, target: targets[5] } as IntersectionObserverEntry], {} as IntersectionObserver);
    };
    const wheel = (deltaY: number, timeStamp: number) => {
      const event = new WheelEvent('wheel', { deltaY });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      root.querySelector('.custom-scroll')!.dispatchEvent(event);
    };

    // A page failed faster than a frame
    renderFeed({ items, hasMore: true, hasOlderPageFailed: true, onLoadMore });
    await pause(20);
    expect(getLoadTriggers()).toEqual([]);

    // A scroll the stream makes to keep its post in place, or a click on a post, asks for nothing
    const scroll = root.querySelector('.custom-scroll')!;
    scroll.dispatchEvent(new Event('scroll'));
    root.querySelector(POST_SELECTOR)!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    // Long enough for a render that a gesture would bring
    await pause(400);
    expect(getLoadTriggers()).toEqual([]);

    wheel(40, 1000);
    expect(await waitFor(() => getLoadTriggers().length === 6, 10, 300)).toBe(true);
    reachOldest();
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // It fails again, and the inertia of the same wheel gesture asks for nothing
    reachOldest();
    wheel(30, 1100);
    await pause(400);
    reachOldest();
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // A held key's repeats ask for nothing, but a new press of it does, and so does a new drag, once
    scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: true }));
    await pause(400);
    reachOldest();
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await pause(400);
    reachOldest();
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    scroll.dispatchEvent(new Event('touchstart'));
    scroll.dispatchEvent(new Event('touchmove'));
    await pause(400);
    reachOldest();
    scroll.dispatchEvent(new Event('touchmove'));
    await pause(400);
    reachOldest();
    expect(onLoadMore).toHaveBeenCalledTimes(3);
  });

  it('asks for a failed older page at a wheel flick, a scroll key, a scrollbar click, a drag from a post', async () => {
    const onLoadMore = jest.fn();
    const items = mergeAgentNewsFeedEntries(Array.from({ length: 8 }, (_, index) => ({
      ...ITEMS[0], eventId: index + 1, deliveredAt: `2026-10-22T12:0${index + 1}:00.000Z`,
    })));
    const reachOldest = () => {
      const observer = observers.filter(({ targets }) => targets.length).at(-1);
      const entry = { isIntersecting: true, target: observer?.targets[5] } as IntersectionObserverEntry;
      observer?.callback([entry], {} as IntersectionObserver);
    };
    // Waits for a render that the gesture would bring, and reaches the oldest posts as the user scrolls on
    const scrollOn = async () => {
      await pause(400);
      reachOldest();
    };
    let now = 0;
    const clientWidthMock = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const press = (target: Element, offsetX: number, pointerType: string) => {
      const event = new Event('pointerdown', { bubbles: true });
      Object.defineProperties(event, { offsetX: { value: offsetX }, pointerType: { value: pointerType } });
      target.dispatchEvent(event);
    };

    try {
      renderFeed({ items, hasMore: true, hasOlderPageFailed: true, onLoadMore });
      await pause(20);
      const scroll = root.querySelector('.custom-scroll')!;
      // The wheel's events come 50 ms apart, as its gesture's do
      const wheel = (deltaY: number) => {
        now += 50;
        const event = new WheelEvent('wheel', { deltaY });
        Object.defineProperty(event, 'timeStamp', { value: now });
        scroll.dispatchEvent(event);
      };

      // A wheel gesture asks once, and its steps growing as it speeds up and falling in its inertia ask for nothing
      wheel(4);
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(1);
      [12, 30, 60, 40, 20, 10].forEach(wheel);
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(1);
      // Steps growing again after they fell are a new flick, and so is a step the other way
      wheel(40);
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(2);
      wheel(-40);
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(3);

      // Other keys ask for nothing
      scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(3);
      scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(4);

      // A press in the stream past the posts, and a touch on the scrollbar, ask for nothing; a click on it does
      press(scroll, 200, 'mouse');
      press(scroll, 404, 'touch');
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(4);
      press(scroll, 404, 'mouse');
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(5);

      // A drag counts at its first move, and a drag that starts on a post, which keeps its `touchstart` for its long
      // press, is a new one
      scroll.dispatchEvent(new Event('touchstart'));
      scroll.dispatchEvent(new Event('touchmove'));
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(6);
      const post = root.querySelector(POST_SELECTOR)!;
      post.addEventListener('touchstart', (event) => event.stopPropagation());
      post.dispatchEvent(new Event('touchstart', { bubbles: true }));
      post.dispatchEvent(new Event('touchmove', { bubbles: true }));
      await scrollOn();
      expect(onLoadMore).toHaveBeenCalledTimes(7);
    } finally {
      clientWidthMock.mockRestore();
    }
  });

  it('holds older pages again at the next failure once a page came after the user scrolled', async () => {
    const onLoadMore = jest.fn();
    const items = mergeAgentNewsFeedEntries(Array.from({ length: 8 }, (_, index) => ({
      ...ITEMS[0], eventId: index + 1, deliveredAt: `2026-10-22T12:0${index + 1}:00.000Z`,
    })));
    renderFeed({ items, hasMore: true, hasOlderPageFailed: true, onLoadMore });
    await pause(20);
    root.querySelector('.custom-scroll')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    expect(await waitFor(() => getLoadTriggers().length === 6, 10, 300)).toBe(true);

    // The page comes by another way before the stream reaches the oldest posts, and the next one fails
    renderFeed({ items, hasMore: true, onLoadMore });
    await pause(20);
    renderFeed({ items, hasMore: true, hasOlderPageFailed: true, onLoadMore });
    await pause(20);
    expect(getLoadTriggers()).toEqual([]);
  });

  it('keeps placeholders until the first page and says there is no news yet when it is empty', async () => {
    renderFeed({});
    await pause(20);
    expect(root.querySelectorAll(POST_SELECTOR)).toHaveLength(0);
    expect(root.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // The pinned bar stands in the header with skeletons in place of its lines, keeping the room of the switch to
    // digests it has yet to find
    expect(root.querySelector('[data-agent-news-digests-toggle]')?.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('[data-agent-news-pinned-digest]')).toBeNull();

    // Without digests the header collapses
    renderFeed({ items: [] });
    await pause(20);
    expect(root.textContent).toContain('$agent_news_empty');
    expect(root.querySelector('[data-agent-news-digests-toggle]')).toBeNull();
    // The digests view keeps the switch back to all news alone
    renderFeed({ view: 'digests', items: [] });
    await pause(20);
    expect(root.textContent).toContain('$agent_news_digests_empty');
    expect(root.querySelector('[data-agent-news-digests-toggle]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('says the news are unavailable, with Retry, and keeps the news shown under a failed refresh', async () => {
    const onRetry = jest.fn();
    renderFeed({ errorCode: 'news_unavailable', onRetry });
    await pause(20);
    expect(root.textContent).toContain('$agent_news_unavailable');
    expect(root.querySelectorAll(POST_SELECTOR)).toHaveLength(0);

    renderFeed({ items: mergeAgentNewsFeedEntries(ITEMS), errorCode: 'network_error', onRetry });
    await pause(20);
    expect(root.textContent).toContain('No internet connection. Please check your connection and try again.');
    expect(getPostKeys()).toEqual(['news-3', 'news-2']);
    Array.from(root.querySelectorAll('button')).find(({ textContent }) => textContent === 'Retry')!.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('counts the day lines and the line under the new posts among the rows it loads older news at', async () => {
    // Two news a day, at noon, on the same day in any time zone of the test
    const items = Array.from({ length: 6 }, (_, index) => ({
      ...ITEMS[0],
      eventId: index + 1,
      deliveredAt: `2026-10-${20 + Math.floor(index / 2)}T12:0${index % 2}:00.000Z`,
    }));
    const entries = mergeAgentNewsFeedEntries(items);
    const onLoadMore = jest.fn();
    renderFeed({ items: entries, hasMore: true, onLoadMore });
    await pause(20);
    expect(getPostKeys()).toEqual(['news-6', 'news-5', 'news-4', 'news-3', 'news-2', 'news-1']);
    // From the row with five rows under it, the line of the middle day, to the oldest
    expect(getLoadTriggers()).toEqual(['day line', 'news-4', 'news-3', 'day line', 'news-2', 'news-1']);

    // The same posts, now with the line under the new ones after news 2, which counts too
    renderFeed({ items: entries, unreadEventId: 2, hasMore: true, onLoadMore });
    await pause(20);
    expect(root.querySelector('[data-agent-news-caught-up]')).not.toBeNull();
    expect(getLoadTriggers()).toEqual(['news-4', 'news-3', 'day line', 'news-2', 'caught up line', 'news-1']);
  });

  it('keeps the posts on screen in place as a reload brings newer posts, but not while at the newest', async () => {
    const [items, newerItems] = [[1, 2, 3], [4, 5]].map((eventIds) => eventIds.map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T12:0${eventId}:00.000Z`,
    })));
    const layout = mockStreamLayout();

    try {
      renderFeed({ items: mergeAgentNewsFeedEntries(items) });
      await pause(20);
      layout.scrollTop = 150;
      await layout.scroll();

      // A long newer post comes in whole, and folds to its tenth line a frame later
      layout.heights.set('news-4', 300);
      renderFeed({ items: mergeAgentNewsFeedEntries([...items, newerItems[0]]) });
      await pause(20);
      expect(getPostKeys()).toEqual(['news-4', 'news-3', 'news-2', 'news-1']);
      // News 2 stood 50 px above the container's top, and stays there under the newer post, at once
      expect(layout.scrollTop).toBe(450);
      expect(layout.smoothScrollCount).toBe(0);
      layout.heights.set('news-4', 100);
      layout.resizeStream(500);
      expect(layout.scrollTop).toBe(250);

      // An animated scroll aims at its target in each of its frames itself, and the stream doesn't scroll it back
      const animatingScrollMock = jest.spyOn(animateScrollModule, 'isAnimatingScroll').mockReturnValue(true);
      const restartScrollMock = jest.spyOn(animateScrollModule, 'restartScrollAnimation').mockImplementation();
      try {
        layout.heights.set('news-4', 200);
        layout.resizeStream(600);
        expect(layout.scrollTop).toBe(250);
        expect(restartScrollMock).toHaveBeenCalled();
      } finally {
        animatingScrollMock.mockRestore();
        restartScrollMock.mockRestore();
      }
      layout.heights.set('news-4', 100);
      layout.resizeStream(500);

      layout.scrollTop = 0;
      await layout.scroll();
      renderFeed({ items: mergeAgentNewsFeedEntries([...items, ...newerItems]) });
      await pause(20);
      expect(getPostKeys()[0]).toBe('news-5');
      expect(layout.scrollTop).toBe(0);
    } finally {
      layout.restore();
    }
  });

  it('opens again with the post that was on top where it stood, as the posts above it fold', async () => {
    const items = [1, 2, 3, 4, 5].map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T12:0${eventId}:00.000Z`,
    }));
    const entries = mergeAgentNewsFeedEntries(items);
    const layout = mockStreamLayout();

    try {
      renderFeed({ items: entries });
      await pause(20);
      // News 3 stands 50 px above the container's top
      layout.scrollTop = 250;
      await layout.scroll();
      TeactDOM.render(undefined, root);

      // As the layouts switch, the newest post comes in whole, and folds to its tenth line a frame later
      layout.scrollTop = 0;
      layout.heights.set('news-5', 400);
      renderFeed({ items: entries });
      expect(layout.scrollTop).toBe(550);
      // The scroll that placed the post is measured after the post folded, before the stream hears it
      layout.heights.set('news-5', 100);
      await layout.scroll();
      layout.resizeStream(500);
      expect(layout.scrollTop).toBe(250);
      expect(layout.smoothScrollCount).toBe(0);

      // The header takes its height after the feed opened
      layout.headerHeight = 68;
      layout.resizeHeader(68);
      expect(layout.scrollTop).toBe(318);

      // The posts come after the feed opened
      layout.headerHeight = 0;
      layout.scrollTop = 250;
      await layout.scroll();
      TeactDOM.render(undefined, root);
      layout.scrollTop = 0;
      renderFeed({});
      renderFeed({ items: entries });
      expect(layout.scrollTop).toBe(250);

      // At the newest, the feed opens at the newest
      layout.scrollTop = 0;
      await layout.scroll();
      TeactDOM.render(undefined, root);
      renderFeed({ items: entries });
      expect(layout.scrollTop).toBe(0);
    } finally {
      layout.restore();
    }
  });

  it('keeps the post on top in place as the posts above it fold before a reload renders', async () => {
    const items = [1, 2, 3].map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T12:0${eventId}:00.000Z`,
    }));
    const layout = mockStreamLayout();

    try {
      layout.heights.set('news-3', 300);
      renderFeed({ items: mergeAgentNewsFeedEntries(items) });
      await pause(20);
      // News 2 stands 50 px above the container's top
      layout.scrollTop = 350;
      await layout.scroll();

      // News 3 folds, and a reload renders before the stream hears its new height
      layout.heights.set('news-3', 100);
      renderFeed({ items: mergeAgentNewsFeedEntries(items) });
      expect(layout.scrollTop).toBe(150);
      await pause(20);
      layout.resizeStream(300);
      expect(layout.scrollTop).toBe(150);
    } finally {
      layout.restore();
    }
  });

  it('keeps the post on top in place as the browser pulls the position in, but not against the user', async () => {
    const items = [1, 2, 3, 4, 5].map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T12:0${eventId}:00.000Z`,
    }));
    const entries = mergeAgentNewsFeedEntries(items);
    const layout = mockStreamLayout();

    try {
      renderFeed({ items: entries });
      await pause(20);
      // News 3 stands 50 px above the container's top
      layout.scrollTop = 250;
      await layout.scroll();
      TeactDOM.render(undefined, root);

      // As the layouts switch, the newest post comes in whole. It folds, and the browser pulls the position in to the
      // stream's new end, which the stream hears of first.
      layout.scrollTop = 0;
      layout.heights.set('news-5', 400);
      renderFeed({ items: entries });
      expect(layout.scrollTop).toBe(550);
      layout.heights.set('news-5', 100);
      layout.scrollTop = 300;
      await layout.scroll();
      expect(layout.scrollTop).toBe(250);
      layout.resizeStream(500);
      expect(layout.scrollTop).toBe(250);

      // At the end, the user scrolls up a pixel, and stays there
      layout.scrollTop = 300;
      await layout.scroll();
      layout.scrollTop = 299;
      await layout.scroll();
      expect(layout.scrollTop).toBe(299);

      // The user scrolls on before the stream hears of a fold, and keeps where they scrolled to
      layout.scrollTop = 150;
      await layout.scroll();
      layout.scrollTop = 170;
      layout.heights.set('news-5', 80);
      layout.resizeStream(480);
      expect(layout.scrollTop).toBe(170);
    } finally {
      layout.restore();
    }
  });

  it('opens at the newest when the post that was on top is gone from the posts the feed opens with', async () => {
    const items = [1, 2, 3, 4, 5].map((eventId) => ({
      ...ITEMS[0], eventId, deliveredAt: `2026-10-22T12:0${eventId}:00.000Z`,
    }));
    const layout = mockStreamLayout();

    try {
      renderFeed({ items: mergeAgentNewsFeedEntries(items) });
      await pause(20);
      layout.scrollTop = 250;
      await layout.scroll();
      TeactDOM.render(undefined, root);

      // News 3 isn't among the posts, and comes later
      layout.scrollTop = 0;
      renderFeed({ items: mergeAgentNewsFeedEntries(items.slice(3)) });
      await pause(20);
      renderFeed({ items: mergeAgentNewsFeedEntries(items) });
      await pause(20);
      expect(layout.scrollTop).toBe(0);
    } finally {
      layout.restore();
    }
  });

  /**
   * Lays the posts out one under another from the scroll container's top, under the header, of no height unless given
   * one, 100 px tall unless given another height
   */
  function mockStreamLayout() {
    const heights = new Map<string, number>();
    const resizeObservers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
    const OriginalResizeObserver = global.ResizeObserver;
    global.ResizeObserver = class {
      targets: Element[] = [];

      constructor(callback: ResizeObserverCallback) {
        resizeObservers.push({ callback, targets: this.targets });
      }

      observe(target: Element) {
        this.targets.push(target);
      }

      unobserve() {}

      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const resize = (getTarget: (scroll: Element) => Element, height: number) => {
      const target = getTarget(root.querySelector('.custom-scroll')!);
      const { callback } = resizeObservers.filter(({ targets }) => targets.includes(target)).at(-1)!;
      const entries = [{ target, contentRect: { width: 400, height } }] as unknown as ResizeObserverEntry[];
      callback(entries, {} as ResizeObserver);
    };
    const getBoundingClientRectMock = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function measure(this: HTMLElement) {
        const posts = Array.from(root.querySelectorAll<HTMLElement>(POST_SELECTOR));
        const index = posts.indexOf(this);
        if (index < 0) return { top: 0, bottom: 0, height: 0 } as DOMRect;

        const getHeight = (post: HTMLElement) => heights.get(post.dataset.agentNewsStreamPost!) ?? 100;
        const top = layout.headerHeight + posts.slice(0, index).reduce((sum, post) => sum + getHeight(post), 0)
          - layout.scrollTop;
        return { top, bottom: top + getHeight(this), height: getHeight(this) } as DOMRect;
      });
    const isScroll = (element: HTMLElement) => element.classList.contains('custom-scroll');
    // The container shows 200 px of the header and the posts
    const scrollHeightMock = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function measure(this: HTMLElement) {
        return isScroll(this) ? Array.from(root.querySelectorAll<HTMLElement>(POST_SELECTOR)).reduce(
          (sum, post) => sum + (heights.get(post.dataset.agentNewsStreamPost!) ?? 100), layout.headerHeight,
        ) : 0;
      });
    const clientHeightMock = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function measure(this: HTMLElement) {
        return isScroll(this) ? 200 : 0;
      });
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
      configurable: true,
      get(this: HTMLElement) {
        return isScroll(this) ? layout.scrollTop : 0;
      },
      set(this: HTMLElement, value: number) {
        if (!isScroll(this)) return;
        layout.smoothScrollCount++;
        layout.scrollTop = value;
      },
    });
    const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value(this: HTMLElement, { top, behavior }: ScrollToOptions) {
        if (!isScroll(this)) return;
        if (behavior !== 'instant') layout.smoothScrollCount++;
        layout.scrollTop = top!;
      },
    });

    const layout = {
      heights,
      headerHeight: 0,
      scrollTop: 0,
      // The scrolls that would slide, as `.custom-scroll` scrolls smoothly
      smoothScrollCount: 0,
      resizeHeader(height: number) {
        resize((scroll) => scroll.children[0], height);
      },
      resizeStream(height: number) {
        resize((scroll) => scroll.children[1], height);
      },
      async scroll() {
        root.querySelector('.custom-scroll')!.dispatchEvent(new Event('scroll'));
        await pause(20);
      },
      restore() {
        getBoundingClientRectMock.mockRestore();
        scrollHeightMock.mockRestore();
        clientHeightMock.mockRestore();
        global.ResizeObserver = OriginalResizeObserver;
        delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTop;
        if (originalScrollTo) {
          Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo);
        } else {
          delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
        }
      },
    };
    return layout;
  }

  function getPostKeys() {
    return Array.from(root.querySelectorAll(POST_SELECTOR), (post) => post.getAttribute('data-agent-news-stream-post'));
  }

  function getLoadTriggers() {
    return observers.flatMap(({ targets }) => targets)
      .filter((target) => !(target as HTMLElement).dataset.agentNewsDigestId)
      .map((target) => target.getAttribute('data-agent-news-stream-post')
        ?? (target.hasAttribute('data-agent-news-day-line') ? 'day line' : 'caught up line'));
  }

  function renderFeed({
    view = 'all',
    items,
    locale,
    unreadEventId,
    unreadDigestId,
    hasMore = false,
    isLoading = false,
    isLoadingMore = false,
    hasOlderPageFailed = false,
    errorCode,
    onRetry = jest.fn(),
    onLoadMore = jest.fn(),
    onDigestReached = jest.fn(),
    onOpenDiscussion = jest.fn(),
    onOpenNewsDiscussion = jest.fn(),
    onOpenDigestDiscussion = jest.fn(),
    onViewChange = jest.fn(),
    expandedKeys = new Set<string>(),
    onExpand = jest.fn(),
  }: Partial<{
    view: AgentNewsFeedView;
    items: AgentNewsFeedEntry[];
    locale: AgentNewsFeedLocaleV2;
    unreadEventId: number;
    unreadDigestId: string;
    hasMore: boolean;
    isLoading: boolean;
    isLoadingMore: boolean;
    hasOlderPageFailed: boolean;
    errorCode: 'network_error' | 'news_unavailable';
    onRetry: NoneToVoidFunction;
    onLoadMore: NoneToVoidFunction;
    onDigestReached: (id: string) => void;
    onOpenDiscussion: (item: AgentNewsFeedItemV2, postElement?: HTMLElement) => void;
    onOpenNewsDiscussion: (eventId: number, digestId: string) => void;
    onOpenDigestDiscussion: (id: string, postElement?: HTMLElement) => void;
    onViewChange: (view: AgentNewsFeedView) => void;
    expandedKeys: ReadonlySet<string>;
    onExpand: (key: string) => void;
  }>) {
    TeactDOM.render(
      <AgentNewsFeed
        view={view}
        onViewChange={onViewChange}
        isActive
        items={items}
        locale={locale}
        unreadEventId={unreadEventId}
        unreadDigestId={unreadDigestId}
        hasMore={hasMore}
        isLoading={isLoading}
        isLoadingMore={isLoadingMore}
        hasOlderPageFailed={hasOlderPageFailed}
        errorCode={errorCode}
        onRetry={onRetry}
        onLoadMore={onLoadMore}
        onDigestReached={onDigestReached}
        onOpenDiscussion={onOpenDiscussion}
        onOpenNewsDiscussion={onOpenNewsDiscussion}
        onOpenDigestDiscussion={onOpenDigestDiscussion}
        expandedKeys={expandedKeys}
        onExpand={onExpand}
      />,
      root,
    );
  }
});

describe('useAgentNewsFeed digest hour', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    root = document.createElement('div');
    document.body.appendChild(root);
    jest.mocked(callApi).mockReset();
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    jest.restoreAllMocks();
    localStorage.clear();
  });

  it('sends the digests\' 19:00 and the current time zone on each page', async () => {
    let result: ReturnType<typeof useAgentNewsFeed>;
    let timeZone = 'America/New_York';
    const options = Intl.DateTimeFormat().resolvedOptions();
    jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(() => ({ ...options, timeZone }));
    const digest = {
      id: 'digest', deliveredAt: '2026-10-22T21:00:00.000Z', total: 2,
      top: [{ eventId: 2, headline: 'News 2' }],
    };
    jest.mocked(callApi).mockImplementation((...args) => {
      if (args[0] !== 'getAgentV2NewsFeed') return Promise.resolve(undefined) as never;
      const params = args[1];
      if (typeof params === 'object' && 'cursor' in params && params.cursor) {
        return Promise.resolve({ ok: true, value: {
          protocolVersion: 4, locale: 'en', items: [],
          digests: [{ ...digest, id: 'older-digest', deliveredAt: ITEMS[0].deliveredAt }],
        } }) as never;
      }
      return Promise.resolve({ ok: true, value: {
        protocolVersion: 4, locale: 'en', items: ITEMS, digests: [digest], nextCursor: 'older',
      } }) as never;
    });
    function Harness() {
      result = useAgentNewsFeed({ isEnabled: true, isActive: true, langCode: 'en', isFeedVisible: false });
      return undefined;
    }
    TeactDOM.render(<Harness />, root);
    expect(await waitFor(() => result?.items !== undefined && !result.isLoading, 10, 300)).toBe(true);
    expect(jest.mocked(callApi)).toHaveBeenLastCalledWith('getAgentV2NewsFeed', {
      lang: 'en', digestHour: 19, digestMinute: 0, timeZone: 'America/New_York',
    });

    timeZone = 'Europe/Moscow';
    result!.loadMore();
    expect(await waitFor(() => (
      result!.items?.some((item) => item.kind === 'digest' && item.id === 'older-digest') === true
      && !result!.isLoadingMore
    ), 10, 300)).toBe(true);
    expect(jest.mocked(callApi)).toHaveBeenLastCalledWith('getAgentV2NewsFeed', {
      lang: 'en', cursor: 'older', digestHour: 19, digestMinute: 0, timeZone: 'Europe/Moscow',
    });
  });

  it('drops cached digests on a new time zone, keeping news discussions', async () => {
    let result: ReturnType<typeof useAgentNewsFeed> | undefined;
    let timeZone = 'America/New_York';
    const options = Intl.DateTimeFormat().resolvedOptions();
    jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(() => ({ ...options, timeZone }));
    jest.mocked(callApi).mockResolvedValue({ ok: true, value: {
      protocolVersion: 4, locale: 'en', items: ITEMS,
      digests: [{ id: 'cached-digest', deliveredAt: ITEMS[0].deliveredAt, total: 1, top: [] }],
    } } as never);
    function Harness({ isEnabled = false }: { isEnabled?: boolean }) {
      result = useAgentNewsFeed({ isEnabled, isActive: isEnabled, langCode: 'en', isFeedVisible: isEnabled });
      return undefined;
    }
    TeactDOM.render(<Harness isEnabled />, root);
    expect(await waitFor(() => (
      jest.mocked(callApi).mock.calls.length === 1 && !result?.isLoading
      && result?.items?.some((item) => item.kind === 'digest' && item.id === 'cached-digest') === true
    ), 10, 300)).toBe(true);
    result!.markDiscussion(2, { threadId: 'news-thread' });
    result!.markDigestDiscussion('cached-digest', { threadId: 'stale-digest-thread' });
    expect(await waitFor(() => (
      result?.items?.some((item) => item.discussion?.threadId === 'stale-digest-thread') === true
    ), 10, 300)).toBe(true);
    await pause(50);
    TeactDOM.render(undefined, root);

    timeZone = 'Europe/Moscow';
    result = undefined;
    TeactDOM.render(<Harness />, root);
    expect(await waitFor(() => result?.items !== undefined, 10, 300)).toBe(true);
    await pause(50);
    expect(result!.items).toMatchObject([
      { kind: 'news', eventId: 2, discussion: { threadId: 'news-thread' } }, { kind: 'news', eventId: 3 },
    ]);
    expect(jest.mocked(callApi)).toHaveBeenCalledTimes(1);

    timeZone = 'America/New_York';
    TeactDOM.render(<Harness isEnabled />, root);
    expect(await waitFor(() => (
      jest.mocked(callApi).mock.calls.length === 2 && !result?.isLoading
      && result?.items?.some((item) => item.kind === 'digest' && item.id === 'cached-digest') === true
    ), 10, 300)).toBe(true);
    expect(result!.items?.find((item) => item.kind === 'digest')?.discussion).toBeUndefined();
    expect(result!.items?.find((item) => item.kind === 'news' && item.eventId === 2)?.discussion)
      .toEqual({ threadId: 'news-thread' });
  });
});

describe('useAgentNewsFeed prefetch', () => {
  let root: HTMLDivElement;
  let result: ReturnType<typeof useAgentNewsFeed>;
  let disabledResult: ReturnType<typeof useAgentNewsFeed>;
  const apiMock = jest.mocked(callApi);

  function DisabledHarness({ langCode }: { langCode: string }) {
    disabledResult = useAgentNewsFeed({
      isEnabled: false, isActive: true, langCode, view: 'all', isFeedVisible: false,
    });
    return undefined;
  }

  beforeEach(async () => {
    // Teact can have a real frame queued by the previous test
    jest.useFakeTimers({ doNotFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask'] });
    apiMock.mockReset();
    root = document.createElement('div');
    document.body.appendChild(root);
    // A distinct mount language excludes the cached feed from this hook instance
    TeactDOM.render(<Harness isDisabled langCode="prefetch-initialization" />, root);
    await flushFeed();
    expect(result.items).toBeUndefined();
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await flushFeed();
    root.remove();
    localStorage.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('sets the first-launch read-through only after the all view is shown', async () => {
    const allPage = buildFeedPage([0]);
    apiMock.mockImplementation((...args) => {
      const params = args[1];
      return Promise.resolve(
        params && typeof params === 'object' && 'view' in params && params.view === 'digests'
          ? buildFeedPage([], [0]) : allPage,
      ) as never;
    });
    expect(getAgentNewsReadThrough()).toBeUndefined();
    TeactDOM.render(<Harness view="digests" langCode="first-launch" isFeedHidden />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ kind: 'digest', id: 'digest-0' }]);
    expect(result.allItems).toMatchObject([{ kind: 'news', eventId: 1000 }]);
    expect(getAgentNewsReadThrough()).toBeUndefined();

    TeactDOM.render(<Harness view="all" langCode="first-launch" isFeedHidden />, root);
    await flushFeed();
    expect(getRequestedCursors()).toHaveLength(3);
    expect(getAgentNewsReadThrough()).toBe(allPage.value.items[0].deliveredAt);
  });

  it('pages digests to the history end, keeps a failed refresh and reloads the digest schedule', async () => {
    let timeZone = 'UTC';
    const createFormatter = Intl.DateTimeFormat;
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
      const formatter = createFormatter(...args);
      const options = formatter.resolvedOptions();
      formatter.resolvedOptions = () => ({ ...options, timeZone });
      return formatter;
    });
    const firstPage = buildFeedPage([], [0], 'ndv1:older');
    const olderPage = buildFeedPage([], [-24]);
    const refreshedPage = buildFeedPage([], [-1], 'ndv1:fresh');
    const responses = [firstPage, olderPage, undefined, refreshedPage, refreshedPage];
    apiMock.mockImplementation((...args) => {
      const params = args[1];
      return Promise.resolve(
        params && typeof params === 'object' && 'view' in params && params.view === 'digests'
          ? responses.shift() : { ok: true, value: { protocolVersion: 4, locale: 'en', items: ITEMS } },
      ) as never;
    });
    TeactDOM.render(undefined, root);
    await flushFeed();
    const readThrough = markAgentNewsReadThrough('2026-10-21T00:00:00.000Z');

    TeactDOM.render(<Harness view="digests" langCode="digests-lifecycle" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ kind: 'digest', id: 'digest-0' }]);
    expect(result.hasMore).toBe(true);
    expect(result.unreadEventId).toBeUndefined();
    // The digests on screen are read, and the news the Digests view doesn't show are not
    expect(getAgentNewsDigestsReadThrough()).toBe(result.items![0].deliveredAt);
    expect(getAgentNewsReadThrough()).toBe(readThrough);
    expect(getDigestRequests()).toEqual([{
      lang: 'digests-lifecycle', view: 'digests', digestHour: 19, digestMinute: 0, timeZone: 'UTC',
    }]);

    result.loadMore();
    await flushFeed();
    expect(result.items).toMatchObject([{ id: 'digest--24' }, { id: 'digest-0' }]);
    expect(result.hasMore).toBe(false);
    result.loadMore();
    await flushFeed();
    expect(getDigestRequests().map((params) => params.cursor)).toEqual([undefined, 'ndv1:older']);

    result.markDigestDiscussion('digest-0', { threadId: 'digest-thread' });
    await flushFeed();
    result.refresh();
    await flushFeed();
    expect(result.errorCode).toBe('network_error');
    expect(result.items).toMatchObject([
      { id: 'digest--24' }, { id: 'digest-0', discussion: { threadId: 'digest-thread' } },
    ]);
    publishAgentV2Update({
      kind: 'threadChanged', threadId: 'digest-thread', thread: {
        id: 'digest-thread', revision: 1, messageCount: 2, icon: '🗞️',
        createdAt: DIGEST.deliveredAt, updatedAt: DIGEST.deliveredAt, lastActivityAt: DIGEST.deliveredAt,
        digest: { id: 'digest-0', windowEnd: DIGEST.deliveredAt, top: DIGEST.top, total: DIGEST.total },
      },
    });
    await flushFeed();
    expect(result.items?.at(-1)?.discussion).toEqual({ threadId: 'digest-thread', icon: '🗞️' });
    result.removeDiscussion('digest-thread');
    await flushFeed();
    expect(result.items?.at(-1)?.discussion).toBeUndefined();

    timeZone = 'Europe/Moscow';
    window.dispatchEvent(new Event('focus'));
    await flushFeed();
    expect(getDigestRequests().at(-1)).toEqual({
      lang: 'digests-lifecycle', view: 'digests', digestHour: 19, digestMinute: 0, timeZone: 'Europe/Moscow',
    });
    expect(getAgentNewsReadThrough()).toBe(readThrough);
  });

  it('reads no digests for a new time zone as the app comes back on a new visit, which opens on all news', async () => {
    let timeZone = 'UTC';
    const createFormatter = Intl.DateTimeFormat;
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
      const formatter = createFormatter(...args);
      const options = formatter.resolvedOptions();
      formatter.resolvedOptions = () => ({ ...options, timeZone });
      return formatter;
    });
    apiMock.mockImplementation(() => Promise.resolve(buildFeedPage([0], [0])) as never);
    TeactDOM.render(<Harness view="digests" langCode="focus-new-visit" />, root);
    await flushFeed();
    apiMock.mockClear();

    timeZone = 'Asia/Tokyo';
    window.dispatchEvent(new Event('focus'));
    // The render of the new visit that the app coming back starts
    TeactDOM.render(<Harness langCode="focus-new-visit" />, root);
    await flushFeed();
    expect(getDigestRequests()).toEqual([]);
  });

  it('reads a loaded feed again as News shows it, not under a discussion, as iOS and Android read it as it appears',
    async () => {
      let timeZone = 'UTC';
      const createFormatter = Intl.DateTimeFormat;
      jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
        const formatter = createFormatter(...args);
        const options = formatter.resolvedOptions();
        formatter.resolvedOptions = () => ({ ...options, timeZone });
        return formatter;
      });
      apiMock.mockImplementation(() => Promise.resolve(buildFeedPage([0], [0])) as never);
      TeactDOM.render(<Harness view="digests" langCode="hidden-feed" />, root);
      await flushFeed();
      TeactDOM.render(<Harness view="digests" langCode="hidden-feed" isInactive />, root);
      await flushFeed();
      apiMock.mockClear();

      // News comes back with a discussion over the feed, and the time zone changes
      TeactDOM.render(<Harness view="digests" langCode="hidden-feed" isFeedHidden />, root);
      await flushFeed();
      timeZone = 'Asia/Tokyo';
      window.dispatchEvent(new Event('focus'));
      await flushFeed();
      expect(apiMock).not.toHaveBeenCalled();

      // News comes back on the feed
      TeactDOM.render(<Harness view="digests" langCode="hidden-feed" isInactive />, root);
      await flushFeed();
      TeactDOM.render(<Harness view="digests" langCode="hidden-feed" />, root);
      await flushFeed();
      expect(getDigestRequests()).toHaveLength(1);
    });

  it('reads a feed under a discussion again in a new language, and all news as News shows the digests', async () => {
    apiMock.mockImplementation(() => Promise.resolve(buildFeedPage([0], [0])) as never);
    const getReads = () => apiMock.mock.calls.map(([, params]) => {
      const { lang, view } = params as { lang: string; view?: string };
      return `${view ?? 'all'}:${lang}`;
    });
    TeactDOM.render(<Harness langCode="lang-a" />, root);
    await flushFeed();
    // The language changes while News is away, and News comes back with a discussion over the feed
    TeactDOM.render(<Harness langCode="lang-b" isInactive />, root);
    await flushFeed();
    apiMock.mockClear();
    TeactDOM.render(<Harness langCode="lang-b" isFeedHidden />, root);
    await flushFeed();
    expect(getReads()).toEqual(['all:lang-b']);

    // What News keeps for a later mount stays in the language it was read in
    TeactDOM.render(<Harness langCode="lang-a" />, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="lang-c" isInactive />, root);
    await flushFeed();
    TeactDOM.render(undefined, root);
    await flushFeed();
    apiMock.mockClear();
    TeactDOM.render(<Harness langCode="lang-c" isFeedHidden />, root);
    await flushFeed();
    expect(getReads()).toEqual(['all:lang-c']);

    // News comes back on the digests, whose headlines all news shows too
    TeactDOM.render(<Harness view="digests" langCode="lang-b" isInactive />, root);
    await flushFeed();
    apiMock.mockClear();
    TeactDOM.render(<Harness view="digests" langCode="lang-b" />, root);
    await flushFeed();
    expect(getReads().sort()).toEqual(['all:lang-b', 'digests:lang-b']);
  });

  it('counts the new digests in the Digests view and keeps the first one new while the feed is open', async () => {
    apiMock.mockImplementation((...args) => {
      const params = args[1];
      return Promise.resolve(
        params && typeof params === 'object' && 'view' in params && params.view === 'digests'
          ? buildFeedPage([], [0, -24, -48]) : buildFeedPage([0]),
      ) as never;
    });
    const digestTime = (hour: number) => new Date(Date.UTC(2026, 9, 30, 12) + hour * 3_600_000).toISOString();
    TeactDOM.render(undefined, root);
    await flushFeed();
    markAgentNewsDigestsReadThrough(digestTime(-48));
    TeactDOM.render(<Harness view="digests" langCode="digests-unread" isFeedHidden />, root);
    await flushFeed();
    // A hidden feed reads none of its digests
    expect(getAgentNewsDigestsReadThrough()).toBe(digestTime(-48));
    expect(result.unreadDigestId).toBeUndefined();

    // The feed opened from the chat list reads the digests on screen and keeps the line above the first new one, from
    // the first render, which positions the list
    const renderedUnreadDigestIds: (string | undefined)[] = [];
    const visit = {};
    function OpenedDigests() {
      result = useAgentNewsFeed({
        isEnabled: true, isActive: true, langCode: 'digests-unread', view: 'digests', isFeedVisible: true, visit,
      });
      renderedUnreadDigestIds.push(result.unreadDigestId);
      return undefined;
    }
    TeactDOM.render(<OpenedDigests />, root);
    await flushFeed();
    expect(renderedUnreadDigestIds[0]).toBe('digest--24');
    expect(result.unreadDigestId).toBe('digest--24');
    expect(getAgentNewsDigestsReadThrough()).toBe(digestTime(0));
    TeactDOM.render(<Harness langCode="digests-unread" />, root);
    await flushFeed();
    expect(result.unreadDigestId).toBeUndefined();
  });

  it('takes no digest that All News showed as new when the Digests view is shown later', async () => {
    apiMock.mockImplementation(() => Promise.resolve(buildFeedPage([0], [0, -24, -48])) as never);
    const digestTime = (hour: number) => new Date(Date.UTC(2026, 9, 30, 12) + hour * 3_600_000).toISOString();
    TeactDOM.render(undefined, root);
    await flushFeed();
    markAgentNewsDigestsReadThrough(digestTime(-48));
    TeactDOM.render(<Harness langCode="digests-seen-in-all" isFeedHidden />, root);
    await flushFeed();

    TeactDOM.render(<Harness langCode="digests-seen-in-all" visit={{}} />, root);
    await flushFeed();
    expect(getAgentNewsDigestsReadThrough()).toBe(digestTime(0));

    TeactDOM.render(<Harness view="digests" langCode="digests-seen-in-all" />, root);
    await flushFeed();
    expect(result.unreadDigestId).toBeUndefined();
  });

  it('shows each cached view immediately and rereads digests on activation and remount', async () => {
    const pendingPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let digestReads = 0;
    let allReads = 0;
    apiMock.mockImplementation((...args) => {
      const params = args[1];
      if (params && typeof params === 'object' && 'view' in params && params.view === 'digests') {
        digestReads++;
        return (digestReads === 1 ? Promise.resolve(buildFeedPage([], [0, -24])) : pendingPage.promise) as never;
      }
      allReads++;
      return Promise.resolve(buildFeedPage([0], [-1])) as never;
    });
    TeactDOM.render(<Harness view="digests" langCode="digests-cache" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ id: 'digest--24' }, { id: 'digest-0' }]);
    TeactDOM.render(<Harness langCode="digests-cache" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ kind: 'digest', id: 'digest--1' }, { kind: 'news' }]);
    expect(allReads).toBe(2);
    TeactDOM.render(<Harness view="digests" langCode="digests-cache" />, root);
    await flushFeed();
    expect(result.isLoading).toBe(true);
    expect(result.items).toMatchObject([{ id: 'digest--24' }, { id: 'digest-0' }]);
    expect(digestReads).toBe(2);
    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness view="digests" langCode="digests-cache" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ id: 'digest--24' }, { id: 'digest-0' }]);
    expect(digestReads).toBe(3);
    pendingPage.resolve(buildFeedPage([], [0, -24]));
    await flushFeed();
  });

  it('reads all news once as News opens on them after the Digests view, and again on a switch to them', async () => {
    apiMock.mockImplementation(() => Promise.resolve(buildFeedPage([0], [-1])) as never);
    const getReads = () => apiMock.mock.calls.map(([, params]) => (
      params && typeof params === 'object' && 'view' in params ? params.view : 'all'
    ));
    TeactDOM.render(<Harness view="digests" langCode="view-on-open" />, root);
    await flushFeed();
    TeactDOM.render(<Harness view="digests" langCode="view-on-open" isInactive />, root);
    await flushFeed();
    apiMock.mockClear();

    // A new visit opens on all news
    TeactDOM.render(<Harness langCode="view-on-open" />, root);
    await flushFeed();
    expect(getReads()).toEqual(['all']);

    TeactDOM.render(<Harness view="digests" langCode="view-on-open" />, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="view-on-open" />, root);
    await flushFeed();
    expect(getReads()).toEqual(['all', 'digests', 'all']);
  });

  it('keeps the feed the enabled mount loaded for a later mount, whatever a disabled one changes', async () => {
    const refreshedPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    const laterPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let reads = 0;
    apiMock.mockImplementation(() => {
      reads++;
      if (reads === 1) return Promise.resolve(buildFeedPage([0])) as never;
      return (reads === 2 ? refreshedPage.promise : laterPage.promise) as never;
    });
    TeactDOM.render(<Harness langCode="cache-owner" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }]);

    // The Agent's chats mount with the feed as it is now and load none of their own
    const otherRoot = document.createElement('div');
    document.body.appendChild(otherRoot);
    TeactDOM.render(<DisabledHarness langCode="cache-owner" />, otherRoot);
    await flushFeed();

    TeactDOM.render(<Harness langCode="cache-owner" isInactive />, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="cache-owner" />, root);
    await flushFeed();
    refreshedPage.resolve(buildFeedPage([1, 0]));
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }, { eventId: 1001 }]);

    disabledResult.markDiscussion(1000, { threadId: 'a-chat-of-the-agent' });
    await flushFeed();
    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="cache-owner" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }, { eventId: 1001 }]);
    expect(result.items![0].discussion).toBeUndefined();
    TeactDOM.render(undefined, otherRoot);
    otherRoot.remove();
    laterPage.resolve(buildFeedPage([1, 0]));
    await flushFeed();
  });

  it('drops a chat deleted in the Agent from News, mounted and in what a later mount opens with', async () => {
    const laterPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let reads = 0;
    apiMock.mockImplementation(() => {
      reads++;
      return (reads === 1 ? Promise.resolve(addDiscussion(buildFeedPage([0]))) : laterPage.promise) as never;
    });
    TeactDOM.render(<Harness langCode="deleted-discussion" />, root);
    await flushFeed();
    expect(result.items![0].discussion).toEqual({ threadId: 'deleted-chat' });

    const otherRoot = document.createElement('div');
    document.body.appendChild(otherRoot);
    TeactDOM.render(<DisabledHarness langCode="deleted-discussion" />, otherRoot);
    await flushFeed();
    disabledResult.removeDiscussion('deleted-chat');
    await flushFeed();
    expect(result.items![0].discussion).toBeUndefined();

    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="deleted-discussion" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }]);
    expect(result.items![0].discussion).toBeUndefined();
    TeactDOM.render(undefined, otherRoot);
    otherRoot.remove();
    laterPage.resolve(buildFeedPage([0]));
    await flushFeed();
  });

  it('drops a chat deleted in the Agent from what News opens with while News is not mounted', async () => {
    const laterPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let reads = 0;
    apiMock.mockImplementation(() => {
      reads++;
      return (reads === 1 ? Promise.resolve(addDiscussion(buildFeedPage([0]))) : laterPage.promise) as never;
    });
    TeactDOM.render(<Harness langCode="deleted-unmounted" />, root);
    await flushFeed();
    expect(result.items![0].discussion).toEqual({ threadId: 'deleted-chat' });
    TeactDOM.render(undefined, root);
    await flushFeed();

    // The Agent's chats, with News gone, delete the chat
    TeactDOM.render(<Harness langCode="deleted-unmounted" isDisabled />, root);
    await flushFeed();
    result.removeDiscussion('deleted-chat');
    await flushFeed();
    TeactDOM.render(undefined, root);
    await flushFeed();

    TeactDOM.render(<Harness langCode="deleted-unmounted" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }]);
    expect(result.items![0].discussion).toBeUndefined();
    laterPage.resolve(buildFeedPage([0]));
    await flushFeed();
  });

  it('keeps a visit\'s start for a later mount also while the feed waits for the consent', async () => {
    const laterPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let reads = 0;
    apiMock.mockImplementation(() => {
      reads++;
      return (reads === 1 ? Promise.resolve(buildFeedPage([0, 1])) : laterPage.promise) as never;
    });
    const firstPage = buildFeedPage([0, 1]);
    // A mount of its own, which reads the mark set here
    TeactDOM.render(undefined, root);
    await flushFeed();
    markAgentNewsReadThrough(firstPage.value.items[0].deliveredAt);
    TeactDOM.render(<Harness langCode="visit-before-consent" isFeedHidden visit={{}} />, root);
    await flushFeed();
    expect(result.unreadEventId).toBe(1001);
    // The feed on screen reads the newest news
    TeactDOM.render(<Harness langCode="visit-before-consent" />, root);
    await flushFeed();
    expect(getAgentNewsReadThrough()).toBe(firstPage.value.items[1].deliveredAt);

    // The next visit starts before the consent is known, then the layouts switch
    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="visit-before-consent" isDisabled visit={{}} />, root);
    await flushFeed();
    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness langCode="visit-before-consent" />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }, { eventId: 1001 }]);
    expect(result.unreadEventId).toBeUndefined();
    laterPage.resolve(buildFeedPage([0, 1]));
    await flushFeed();
  });

  it('keeps a visit\'s start for the other layout also when it began before any page loaded', async () => {
    const page = buildFeedPage([0, 1]);
    apiMock.mockImplementation(() => Promise.resolve(page) as never);
    TeactDOM.render(undefined, root);
    await flushFeed();
    markAgentNewsReadThrough(page.value.items[0].deliveredAt);
    TeactDOM.render(<Harness langCode="visit-without-feed" isDisabled visit={{}} />, root);
    await flushFeed();
    TeactDOM.render(undefined, root);
    await flushFeed();

    // The mount in the other layout goes on with the visit, without starting one
    TeactDOM.render(<Harness langCode="visit-without-feed" isFeedHidden />, root);
    await flushFeed();
    expect(result.items).toMatchObject([{ eventId: 1000 }, { eventId: 1001 }]);
    expect(result.unreadEventId).toBe(1001);
  });

  it('resumes looking for digests after retrying the first page and loads one page at a time', async () => {
    const olderPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    apiMock
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(buildFeedPage([0], [], 'one') as never)
      .mockReturnValueOnce(olderPage.promise as never)
      .mockResolvedValueOnce(buildFeedPage([-36], [-35], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-72]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    expect(result.errorCode).toBe('network_error');
    result.refresh();
    await flushFeed();
    // Without a digest yet, the feed looks for one in the older pages
    expect(result.isLookingForDigests).toBe(true);

    olderPage.resolve(buildFeedPage([-12], [-11], 'two'));
    await flushFeed();
    expect(result.isLookingForDigests).toBe(false);

    expect(getRequestedCursors()).toEqual([undefined, undefined, 'one', 'two']);
    expect(result.items?.filter(({ kind }) => kind === 'digest')).toHaveLength(2);
    expect(result.hasMore).toBe(true);
    expect(result.isLoadingMore).toBe(false);
  });

  it('stops at exactly 48 hours from the newest news when there are no digests', async () => {
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0], [], 'one') as never)
      .mockResolvedValueOnce(buildFeedPage([-24], [], 'two') as never)
      .mockResolvedValueOnce(buildFeedPage([-48], [], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-72]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();

    expect(getRequestedCursors()).toEqual([undefined, 'one', 'two']);
    expect(result.items).toHaveLength(3);
    expect(result.hasMore).toBe(true);
    // Two days of news without a digest end the search for one
    expect(result.isLookingForDigests).toBe(false);
  });

  it('keeps the end of history across refreshes and remounts without blocking scroll loading', async () => {
    apiMock.mockImplementation((method, ...args) => {
      if (method !== 'getAgentV2NewsFeed') return Promise.resolve(undefined);
      const params = args[0];
      return Promise.resolve(
        params && typeof params === 'object' && 'cursor' in params && params.cursor
          ? buildFeedPage([-12]) : buildFeedPage([0], [-1], 'p2'),
      ) as never;
    });
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'p2']);

    result.refresh();
    result.markDigestReached('digest--1');
    await flushFeed();
    result.refresh();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'p2', undefined, undefined]);
    expect(getRequestedCursors().filter((cursor) => cursor === 'p2')).toHaveLength(1);
    expect(result.hasMore).toBe(true);

    TeactDOM.render(undefined, root);
    await flushFeed();
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    expect(getRequestedCursors().filter((cursor) => cursor === 'p2')).toHaveLength(1);

    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors().filter((cursor) => cursor === 'p2')).toHaveLength(2);

    TeactDOM.render(<Harness langCode="ru" />, root);
    await flushFeed();
    expect(getRequestedCursors().filter((cursor) => cursor === 'p2')).toHaveLength(3);
  });

  it('fills a refreshed feed gap without counting disconnected cached entries', async () => {
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0, -26], [-1, -25], 'old') as never)
      .mockResolvedValueOnce(buildFeedPage([-30], [-29]) as never)
      .mockResolvedValueOnce(buildFeedPage([60, 50], [59, 51], 'gap') as never)
      .mockResolvedValueOnce(buildFeedPage([36], [35], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    result.loadMore();
    await flushFeed();
    const oldEntries = result.items!;
    expect(result.hasMore).toBe(false);

    result.refresh();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'old', undefined]);
    expect(result.items).toEqual(expect.arrayContaining(oldEntries));

    result.markDigestReached('digest-59');
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'old', undefined, 'gap']);
    expect(result.items?.some((item) => item.kind === 'digest' && item.id === 'digest-35')).toBe(true);
    expect(result.items).toEqual(expect.arrayContaining(oldEntries));
  });

  it('prefetches two digests older than the oldest reached digest and keeps that reference', async () => {
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0, -26], [-1, -25], 'older') as never)
      .mockResolvedValueOnce(buildFeedPage([-50], [-49, -50], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined]);

    result.markDigestReached('digest--25');
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'older']);
    expect(result.items?.filter(({ kind }) => kind === 'digest')).toHaveLength(4);

    result.markDigestReached('digest--1');
    result.markDigestReached('digest--25');
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'older']);
  });

  it('pauses on a page error without losing news and retries that cursor on a scroll to the top', async () => {
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0], [], 'older') as never)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(buildFeedPage([-26], [-1, -25], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(getRequestedCursors()).toEqual([undefined, 'older']);
    expect(result.items).toMatchObject([{ kind: 'news', eventId: 1000 }]);
    expect(result.errorCode).toBeUndefined();
    expect(result.isLoadingMore).toBe(false);
    expect(result.hasMore).toBe(true);
    expect(result.hasOlderPageFailed).toBe(true);
    // The failed page stops the search for a digest, so the header collapses
    expect(result.isLookingForDigests).toBe(false);

    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'older', 'older']);
    expect(result.items?.filter(({ kind }) => kind === 'digest')).toHaveLength(2);
    expect(result.hasOlderPageFailed).toBe(false);
  });

  it('holds older pages after an older page fails, not after a first page does, until a first page comes', async () => {
    const retriedPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0], [], 'older') as never)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => retriedPage.promise as never)
      .mockResolvedValueOnce(buildFeedPage([0], [], 'older') as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(getRequestedCursors()).toEqual([undefined, 'older']);
    expect(result.hasOlderPageFailed).toBe(true);

    // A failed first page keeps the older page's cursor, which still waits for a scroll; the search for a digest asks
    // for it again meanwhile
    result.refresh();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'older', undefined, 'older']);
    expect(result.errorCode).toBe('network_error');
    expect(result.hasOlderPageFailed).toBe(true);

    // The first page that comes starts the pages over from its cursor
    result.refresh();
    await flushFeed();
    expect(result.errorCode).toBeUndefined();
    expect(result.hasOlderPageFailed).toBe(false);
    retriedPage.resolve(undefined as never);
    await flushFeed();
    expect(result.hasOlderPageFailed).toBe(false);
  });

  it('prefetches after reaching an older digest when a first-page refresh fails', async () => {
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0, -26], [-1, -25], 'older') as never)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(buildFeedPage([-50], [-49, -50], 'beyond') as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    const initialItems = result.items;
    expect(getRequestedCursors()).toEqual([undefined]);

    result.refresh();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, undefined]);
    expect(result.items).toBe(initialItems);
    expect(result.errorCode).toBe('network_error');
    expect(result.hasOlderPageFailed).toBe(false);

    result.markDigestReached('digest--25');
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, undefined, 'older']);
    expect(result.items?.filter(({ kind }) => kind === 'digest')).toHaveLength(4);
  });

  it.each(['language', 'timeZone'] as const)(
    'discards an older page and resets the reached digest after a %s change', async (setting) => {
      const oldPage = new Deferred<ReturnType<typeof buildFeedPage>>();
      let timeZone = 'UTC';
      const createFormatter = Intl.DateTimeFormat;
      // Fake timers bind `resolvedOptions` on each formatter, bypassing the native prototype
      jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
        const formatter = createFormatter(...args);
        const options = formatter.resolvedOptions();
        formatter.resolvedOptions = () => ({ ...options, timeZone });
        return formatter;
      });
      apiMock
        .mockResolvedValueOnce(buildFeedPage([0], [-1], 'old') as never)
        .mockImplementationOnce(() => oldPage.promise as never)
        .mockResolvedValueOnce(buildFeedPage([0], [-0.5, -1.5], 'fresh') as never)
        .mockResolvedValue(buildFeedPage([-100]) as never);
      TeactDOM.render(<Harness />, root);
      await flushFeed();
      result.markDigestReached('digest--1');
      await flushFeed();
      expect(getRequestedCursors()).toEqual([undefined, 'old']);
      expect(apiMock).toHaveBeenNthCalledWith(1, 'getAgentV2NewsFeed', expect.objectContaining({ timeZone: 'UTC' }));

      if (setting === 'language') TeactDOM.render(<Harness langCode="ru" />, root);
      else {
        timeZone = 'Europe/Moscow';
        result.refresh();
      }
      await flushFeed();
      expect(getRequestedCursors()).toEqual([undefined, 'old', undefined]);
      expect(apiMock).toHaveBeenNthCalledWith(3, 'getAgentV2NewsFeed', expect.objectContaining({
        timeZone: setting === 'timeZone' ? 'Europe/Moscow' : 'UTC',
      }));

      oldPage.resolve(buildFeedPage([-3], [-3], 'stale'));
      await flushFeed();
      expect(getRequestedCursors()).toEqual([undefined, 'old', undefined]);
      expect(result.items?.some((item) => item.kind === 'digest' && item.id === 'digest--3')).toBe(false);
      expect(result.items?.some((item) => item.kind === 'news' && item.eventId === 997)).toBe(false);
      expect(result.isLoadingMore).toBe(false);
    },
  );

  it('serializes background and scroll loads even across a first-page refresh', async () => {
    const firstPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    const secondPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    let activePages = 0;
    let maximumActivePages = 0;
    let firstPageReads = 0;
    apiMock.mockImplementation(async (method, ...args) => {
      if (method !== 'getAgentV2NewsFeed') return undefined;
      const params = args[0];
      if (!params || typeof params !== 'object' || !('cursor' in params) || !params.cursor) {
        return buildFeedPage([0], [], ++firstPageReads === 1 ? 'one' : 'two') as never;
      }
      activePages++;
      maximumActivePages = Math.max(maximumActivePages, activePages);
      const page = await (params.cursor === 'one' ? firstPage.promise : secondPage.promise);
      activePages--;
      return page as never;
    });
    TeactDOM.render(<Harness />, root);
    await flushFeed();
    result.loadMore();
    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one']);

    result.refresh();
    await flushFeed();
    result.loadMore();
    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one', undefined]);

    firstPage.resolve(buildFeedPage([-12], [], 'ignored'));
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one', undefined, 'two']);
    secondPage.resolve(buildFeedPage([-26], [-1, -25], 'two'));
    await flushFeed();
    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one', undefined, 'two']);
    expect(maximumActivePages).toBe(1);
    expect(result.hasMore).toBe(false);
  });

  it('blocks cursor loading while reopening the feed refreshes its first page', async () => {
    const olderPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    const refreshedPage = new Deferred<ReturnType<typeof buildFeedPage>>();
    apiMock
      .mockResolvedValueOnce(buildFeedPage([0], [], 'one') as never)
      .mockImplementationOnce(() => olderPage.promise as never)
      .mockImplementationOnce(() => refreshedPage.promise as never)
      .mockResolvedValue(buildFeedPage([-100]) as never);
    TeactDOM.render(<Harness />, root);
    await flushFeed();

    TeactDOM.render(<Harness isInactive />, root);
    await flushFeed();
    olderPage.resolve(buildFeedPage([-12], [-11], 'stale-cursor'));
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one']);

    TeactDOM.render(<Harness />, root);
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one', undefined]);

    refreshedPage.resolve(buildFeedPage([0], [-1, -2], 'fresh'));
    await flushFeed();
    result.loadMore();
    await flushFeed();
    expect(getRequestedCursors()).toEqual([undefined, 'one', undefined, 'fresh']);
  });

  function Harness({
    isDisabled = false, isInactive = false, isFeedHidden = false, langCode = 'en', view = 'all', visit,
  }: {
    isDisabled?: boolean;
    isInactive?: boolean;
    isFeedHidden?: boolean;
    langCode?: string;
    view?: AgentNewsFeedView;
    visit?: object;
  }) {
    const isActive = !isInactive;
    result = useAgentNewsFeed({
      isEnabled: !isDisabled, isActive, langCode, view, isFeedVisible: isActive && !isFeedHidden, visit,
    });
    return undefined;
  }

  function getRequestedCursors() {
    return apiMock.mock.calls.map(([, params]) => (
      params && typeof params === 'object' && 'cursor' in params ? params.cursor : undefined
    ));
  }

  function getDigestRequests() {
    return apiMock.mock.calls.flatMap(([, params]) => (
      params && typeof params === 'object' && 'view' in params && params.view === 'digests'
        ? [params] : []
    ));
  }

  async function flushFeed() {
    let previousResult: typeof result | undefined;
    let previousCallCount = -1;
    for (let frame = 0; frame < 20; frame++) {
      await new Promise<void>(requestAfterRender);
      await jest.advanceTimersByTimeAsync(0);
      if (result === previousResult && apiMock.mock.calls.length === previousCallCount) return;
      previousResult = result;
      previousCallCount = apiMock.mock.calls.length;
    }
    throw new Error('News feed did not settle across render and request boundaries');
  }
});

function addDiscussion(page: ReturnType<typeof buildFeedPage>) {
  page.value.items[0].discussion = { threadId: 'deleted-chat' };
  return page;
}

function buildFeedPage(newsHours: number[], digestHours: number[] = [], nextCursor?: string) {
  return { ok: true, value: {
    protocolVersion: 4,
    locale: 'en',
    items: newsHours.map((hour) => ({
      ...ITEMS[0], eventId: 1000 + hour, deliveredAt: new Date(Date.UTC(2026, 9, 30, 12 + hour)).toISOString(),
    })),
    digests: digestHours.map((hour) => ({
      ...DIGEST,
      id: `digest-${hour}`,
      deliveredAt: new Date(Date.UTC(2026, 9, 30, 12) + hour * 3_600_000).toISOString(),
    })),
    nextCursor,
  } satisfies AgentNewsFeedPageV2 };
}
