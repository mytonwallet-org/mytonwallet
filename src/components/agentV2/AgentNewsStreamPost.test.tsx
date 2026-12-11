import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type {
  AgentNewsFeedDigestV2, AgentNewsFeedItemV2, AgentNewsFeedLocaleV2,
} from '../../api/agentV2/protocol/types';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';

import { openUrl } from '../../util/openUrl';
import { pause, waitFor } from '../../util/schedulers';
import { shareUrl } from '../../util/share';
import { copyAgentText } from '../agent/helpers/copyAgentText';

import AgentNewsPost from './AgentNewsPost';
import AgentNewsStreamPost from './AgentNewsStreamPost';

let mockLangCode = 'en';
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string, value?: Record<string, unknown>) => (
    value ? `${key} ${Object.values(value).join(' ')}` : key
  ), { code: mockLangCode }),
}));
jest.mock('../../util/openUrl', () => ({ openUrl: jest.fn() }));
jest.mock('../../util/share', () => ({ shareUrl: jest.fn() }));
jest.mock('../../hooks/useDeviceScreen', () => ({ useDeviceScreen: () => ({ isPortrait: true }) }));
// Every style module maps to the same stub, so its one mock names the classes of the post, the menu and the digest
jest.mock('../agent/MessageBubble.module.scss', () => ({
  menu: 'bubble-menu',
  post: 'post',
  postWithMenu: 'post-with-menu',
  body: 'body',
  digestThumbnailPlace: 'thumbnail-place',
  digestThumbnailPlaceLoading: 'thumbnail-place-loading',
  postIcon: 'news-mark',
  pictureLoading: 'picture-loading',
  pictureAppearing: 'picture-appearing',
}));
jest.mock('../agent/helpers/copyAgentText', () => ({ copyAgentText: jest.fn() }));
const mockOpenMediaViewer = jest.fn();
jest.mock('../../global', () => {
  const actual = jest.requireActual<typeof import('../../global')>('../../global');
  return { ...actual, getActions: () => ({ ...actual.getActions(), openMediaViewer: mockOpenMediaViewer }) };
});

const ITEM: AgentNewsFeedItemV2 = {
  eventId: 7,
  deliveredAt: '2026-10-21T09:00:00.000Z',
  headline: 'News headline',
  body: 'Complete **news** body',
  sources: [{ name: 'Source', url: 'https://example.com/news' }],
  imageUrl: 'https://example.com/picture.png',
};
const DIGEST: AgentNewsFeedDigestV2 = {
  id: 'digest-1', deliveredAt: ITEM.deliveredAt, total: 1, top: [{ eventId: ITEM.eventId, headline: ITEM.headline }],
};
const DIGEST_WITH_PICTURES: AgentNewsFeedDigestV2 = {
  ...DIGEST,
  total: 3,
  top: [
    { eventId: 1, headline: 'First', imageUrl: 'https://example.com/1.png' },
    { eventId: 2, headline: 'Second' },
    { eventId: 3, headline: 'Third', imageUrl: 'https://example.com/3.png' },
  ],
};
// The test DOM lays nothing out: the body's text takes this many lines of 20 px under the headline's one
const BODY_LINE_COUNT = 12;
const LINE_HEIGHT = 20;

describe('AgentNewsStreamPost', () => {
  let root: HTMLDivElement;
  let portals: HTMLDivElement;

  beforeAll(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value(this: Range) {
        const isHeadline = Boolean(this.startContainer.parentElement?.closest('h3'));
        const count = isHeadline ? 1 : BODY_LINE_COUNT;
        const top = isHeadline ? 0 : LINE_HEIGHT;
        return Array.from({ length: count }, (_, index) => ({
          top: top + index * LINE_HEIGHT, bottom: top + (index + 1) * LINE_HEIGHT,
        }));
      },
    });
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.classList.contains('body') ? LINE_HEIGHT : 0;
      return {
        x: 0, y: top, left: 0, top, right: 400, bottom: top, width: 400, height: 0, toJSON: () => undefined,
      };
    });
  });

  afterAll(() => {
    delete (Range.prototype as Partial<Range>).getClientRects;
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    root = document.createElement('div');
    portals = document.createElement('div');
    portals.id = 'portals';
    document.body.appendChild(root);
    document.body.appendChild(portals);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    portals.remove();
    jest.clearAllMocks();
  });

  it('opens its discussion on a click anywhere but its buttons, telling the time alone under its avatar', async () => {
    const onOpenDiscussion = jest.fn();
    const onOpenPicture = jest.fn();
    renderPost({ entry: { ...ITEM, kind: 'news' }, onOpenDiscussion, onOpenPicture });
    await pause(20);

    const time = root.querySelector('time')!;
    expect(time.getAttribute('datetime')).toBe(ITEM.deliveredAt);
    // The time alone, whatever the day, in the 12 hours English writes it in
    expect(time.textContent).toMatch(/^\d{1,2}:\d{2}\s[AP]M$/);
    expect(root.querySelector('a')).toBeNull();

    const post = root.querySelector('[data-agent-news-event-id="7"]');
    root.querySelector('h3')!.click();
    expect(onOpenDiscussion).toHaveBeenCalledWith({ ...ITEM, kind: 'news' }, post);
    time.click();
    root.querySelector<HTMLButtonElement>('[aria-label="$agent_news_discuss, News headline"]')!.click();
    expect(onOpenDiscussion).toHaveBeenCalledTimes(3);

    // Its other buttons keep their own clicks
    root.querySelector<HTMLButtonElement>('[aria-label="Share"]')!.click();
    root.querySelector<HTMLButtonElement>('[aria-label="$agent_news_sources"]')!.click();
    expect(onOpenDiscussion).toHaveBeenCalledTimes(3);

    // A click that ends selecting the text keeps the post in place
    const selection = window.getSelection()!;
    selection.selectAllChildren(root.querySelector('h3')!);
    try {
      root.querySelector('h3')!.click();
    } finally {
      selection.removeAllRanges();
    }
    expect(onOpenDiscussion).toHaveBeenCalledTimes(3);
    expect(onOpenPicture).not.toHaveBeenCalled();
  });

  it('opens its picture once the picture shows, which fades in as it loads', async () => {
    const onOpenDiscussion = jest.fn();
    const onOpenPicture = jest.fn();
    const entry: AgentNewsFeedEntry = { ...ITEM, imageUrl: 'https://example.com/fading.png', kind: 'news' };
    renderPost({ entry, onOpenDiscussion, onOpenPicture });
    await pause(20);

    // A picture still loading is hidden, which the test DOM does not lay out: a click on its place hits its frame and
    // opens the discussion, and one on the picture itself does nothing
    const picture = root.querySelector<HTMLImageElement>('img')!;
    expect(picture.classList.contains('picture-loading')).toBe(true);
    picture.parentElement!.click();
    picture.click();
    expect(onOpenPicture).not.toHaveBeenCalled();
    expect(onOpenDiscussion).toHaveBeenCalledTimes(1);

    picture.dispatchEvent(new Event('load'));
    await pause(20);
    expect(picture.classList.contains('picture-appearing')).toBe(true);
    expect(picture.classList.contains('picture-loading')).toBe(false);
    // The picture's button is named by its news, which a screen reader tells among the feed's pictures
    expect(picture.getAttribute('aria-label')).toBe('News headline');
    picture.click();
    expect(onOpenPicture).toHaveBeenCalledWith(7);
    expect(onOpenDiscussion).toHaveBeenCalledTimes(1);
    // A picture is a button for the keyboard too
    picture.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    picture.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    picture.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(onOpenPicture).toHaveBeenCalledTimes(3);

    // The same picture in another post shows at once
    renderPost({ entry: { ...entry, eventId: 8 } });
    await pause(20);
    const shownPicture = root.querySelector<HTMLImageElement>('[data-agent-news-event-id="8"] img')!;
    expect(shownPicture.className).not.toMatch(/picture-(loading|appearing)/);
  });

  it('shows at once a picture the browser already has', async () => {
    const complete = jest.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const naturalWidth = jest.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(320);
    try {
      renderPost({ entry: { ...ITEM, imageUrl: 'https://example.com/cached.png', kind: 'news' } });
      await pause(20);
      expect(root.querySelector('img')!.className).not.toMatch(/picture-(loading|appearing)/);
    } finally {
      complete.mockRestore();
      naturalWidth.mockRestore();
    }
  });

  it('ends a post longer than ten lines, its headline\'s counted, with Expand, which alone expands it', async () => {
    const onExpand = jest.fn();
    const onOpenDiscussion = jest.fn();
    renderPost({ entry: { ...ITEM, kind: 'news' }, onExpand, onOpenDiscussion });
    await pause(20);

    // Nine lines of the body under the one of the headline
    const body = root.querySelector<HTMLElement>('.body')!;
    expect(await waitFor(() => body.style.height === `${9 * LINE_HEIGHT}px`, 10, 300)).toBe(true);
    expect(root.textContent).toContain('… Expand');
    body.click();
    expect(onExpand).not.toHaveBeenCalled();
    expect(onOpenDiscussion).toHaveBeenCalledTimes(1);
    Array.from(root.querySelectorAll('button')).find(({ textContent }) => textContent === 'Expand')!.click();
    expect(onExpand).toHaveBeenCalledWith('news-7');
    expect(onOpenDiscussion).toHaveBeenCalledTimes(1);

    renderPost({ entry: { ...ITEM, kind: 'news' }, isExpanded: true, onExpand });
    expect(await waitFor(() => !root.querySelector<HTMLElement>('.body')!.style.height, 10, 300)).toBe(true);
    expect(root.textContent).not.toContain('Expand');
  });

  it('offers the post\'s menu, copying the text of news without a source and sharing its link', async () => {
    renderPost({ entry: { ...ITEM, sources: [], kind: 'news' } });
    await pause(20);

    root.querySelector('h3')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }));
    await pause(20);

    const buttons = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"], button'))
      .filter(({ textContent }) => ['Copy', 'Share', '$agent_news_sources'].includes(textContent!));
    expect(buttons.map(({ textContent }) => textContent)).toEqual(['Copy', 'Share']);
    buttons[0].click();
    expect(copyAgentText).toHaveBeenCalledWith('News headline\n\nComplete news body');
    expect(shareUrl).not.toHaveBeenCalled();
    // Without the feed's language at hand, the link names the one the feed is asked in for the app's
    buttons[1].click();
    expect(shareUrl).toHaveBeenCalledWith('https://my.tt/agent?news=7&lang=en&utm_source=pulse_share');

    renderPost({ entry: { ...ITEM, sources: [], kind: 'news' }, locale: 'ru' });
    await pause(20);
    buttons[1].click();
    expect(shareUrl).toHaveBeenLastCalledWith('https://my.tt/agent?news=7&lang=ru&utm_source=pulse_share');

    // In Russian, the feed is asked in Russian, which the link names without the feed's language at hand
    mockLangCode = 'ru';
    try {
      renderPost({ entry: { ...ITEM, sources: [], kind: 'news' } });
      await pause(20);
      buttons[1].click();
    } finally {
      mockLangCode = 'en';
    }
    expect(shareUrl).toHaveBeenLastCalledWith('https://my.tt/agent?news=7&lang=ru&utm_source=pulse_share');
    expect(shareUrl).toHaveBeenCalledTimes(3);
  });

  it('opens its sources from their button and shares from Share, beside Discuss', async () => {
    renderPost({ entry: { ...ITEM, kind: 'news' }, locale: 'ru' });
    await pause(20);

    const sourcesButton = root.querySelector<HTMLButtonElement>('[aria-label="$agent_news_sources"]')!;
    expect(sourcesButton.textContent).toBe('1');
    sourcesButton.click();
    await pause(20);
    const source = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"], button'))
      .find(({ textContent }) => textContent === 'Source')!;
    source.click();
    expect(openUrl).toHaveBeenCalledWith('https://example.com/news');

    root.querySelector<HTMLButtonElement>('[aria-label="Share"]')!.click();
    expect(shareUrl).toHaveBeenCalledWith('https://my.tt/agent?news=7&lang=ru&utm_source=pulse_share');

    // A digest offers neither
    renderPost({ entry: { ...DIGEST, kind: 'digest' } });
    await pause(20);
    expect(root.querySelector('[aria-label="$agent_news_sources"], [aria-label="Share"]')).toBeNull();
  });

  it.each(['stream', 'post'])('offers only Copy on a digest %s', async (kind) => {
    TeactDOM.render(kind === 'stream' ? renderStreamPost({ entry: { ...DIGEST, kind: 'digest' } }) : (
      <AgentNewsPost
        digest={{ id: DIGEST.id, windowEnd: DIGEST.deliveredAt, total: DIGEST.total, top: DIGEST.top }}
        message={{ id: -1, text: '', isOutgoing: false, timestamp: Date.parse(DIGEST.deliveredAt) }}
        isDisabled={false}
        shouldShowFollowups={false}
      />
    ), root);
    await pause(20);

    root.querySelector('[role="list"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }));
    await pause(20);

    const buttons = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"], button'))
      .filter(({ textContent }) => textContent === 'Copy' || textContent === 'Share');
    expect(buttons.map(({ textContent }) => textContent)).toEqual(['Copy']);
  });

  it.each([
    ['stream', 'feedDigest-digest-1'],
    ['post', 'postDigest-digest-1'],
  ])('leads a digest %s\'s headlines with their pictures, which open the viewer apart from the discussion', async (
    kind, surface,
  ) => {
    const onOpenNews = jest.fn();
    renderDigest(kind, DIGEST_WITH_PICTURES, onOpenNews);
    await pause(20);

    const rows = Array.from(root.querySelectorAll('[role="listitem"]'));
    const pictures = Array.from(root.querySelectorAll<HTMLImageElement>('[role="listitem"] img'));
    pictures.forEach((picture) => picture.dispatchEvent(new Event('load')));
    await pause(20);
    expect(pictures.map((picture) => picture.closest('[role="listitem"]'))).toEqual([rows[0], rows[2]]);
    // The headline without a picture leads with the News mark in its place
    expect(rows[1].querySelector('.news-mark')).not.toBeNull();
    expect(pictures.map((picture) => picture.getAttribute('aria-label'))).toEqual(['First', 'Third']);
    pictures[1].click();
    expect(onOpenNews).not.toHaveBeenCalled();
    const { mediaId, pictures: viewerPictures } = mockOpenMediaViewer.mock.calls[0][0];
    expect(mediaId).toBe(`agent-news-${surface}-3`);
    expect(viewerPictures.ids).toEqual([`agent-news-${surface}-1`, `agent-news-${surface}-3`]);

    root.querySelectorAll<HTMLButtonElement>('[data-agent-news-digest-headline]')[1].click();
    expect(onOpenNews.mock.calls[0][0]).toBe(2);
  });

  it.each(['stream', 'post'])('shimmers a digest %s\'s picture squares until their pictures show', async (kind) => {
    // Pictures no other case has loaded, which would show at once
    renderDigest(kind, {
      ...DIGEST_WITH_PICTURES,
      top: DIGEST_WITH_PICTURES.top.map((headline) => ({
        ...headline, ...(headline.imageUrl && { imageUrl: `${headline.imageUrl}?${kind}` }),
      })),
    });
    await pause(20);

    const getLoadingRows = () => Array.from(root.querySelectorAll('[role="listitem"]'), (row) => (
      Boolean(row.querySelector('.thumbnail-place-loading'))
    ));
    expect(getLoadingRows()).toEqual([true, false, true]);

    const pictures = Array.from(root.querySelectorAll<HTMLImageElement>('[role="listitem"] img'));
    pictures[0].dispatchEvent(new Event('load'));
    pictures[1].dispatchEvent(new Event('error'));
    await pause(20);
    expect(getLoadingRows()).toEqual([false, false, false]);
    // A picture that fails leaves the News mark in its square
    expect(root.querySelectorAll('[role="listitem"]')[2].querySelector('.news-mark')).not.toBeNull();
  });

  it('tells apart the pictures of the same news in two digests of the feed', async () => {
    const digests = ['digest-a', 'digest-b'].map((id, index): AgentNewsFeedDigestV2 => ({
      ...DIGEST, id, top: [{ eventId: 42, headline: `Headline ${index}`, imageUrl: `https://example.com/${id}.png` }],
    }));
    TeactDOM.render(
      <div>
        {digests.map((digest) => renderStreamPost({ entry: { ...digest, kind: 'digest' } }))}
      </div>,
      root,
    );
    await pause(20);

    const pictures = Array.from(root.querySelectorAll<HTMLImageElement>('[role="listitem"] img'));
    pictures.forEach((picture) => picture.dispatchEvent(new Event('load')));
    await pause(20);
    const ids = pictures.map((picture) => picture.dataset.mediaViewerPictureId);
    expect(ids).toEqual(['agent-news-feedDigest-digest-a-42', 'agent-news-feedDigest-digest-b-42']);

    pictures[1].click();
    const { mediaId, pictures: viewerPictures } = mockOpenMediaViewer.mock.calls[0][0];
    expect(mediaId).toBe(ids[1]);
    expect(viewerPictures.ids).toEqual([ids[1]]);
    expect(viewerPictures.byId[mediaId].url).toBe('https://example.com/digest-b.png');
  });

  it.each([
    ['All News', false, 'h3'],
    ['Digests', true, '[role="listitem"]:first-child [data-agent-news-digest-headline]'],
  ])('shows the unread dot of a digest in %s with its first line', async (_view, isInDigestsView, holderSelector) => {
    renderPost({ entry: { ...DIGEST_WITH_PICTURES, kind: 'digest' }, isUnread: true, isInDigestsView });
    await pause(20);

    const dots = root.querySelectorAll('[aria-label="Unread"]');
    expect(dots).toHaveLength(1);
    expect(root.querySelector(holderSelector)!.contains(dots[0])).toBe(true);
  });

  it.each(['stream', 'post'])('leads each headline of a digest %s without pictures with the mark', async (kind) => {
    renderDigest(kind, { ...DIGEST_WITH_PICTURES, top: DIGEST_WITH_PICTURES.top.map(({ imageUrl, ...rest }) => rest) });
    await pause(20);

    expect(root.querySelectorAll('[role="list"] .thumbnail-place .news-mark')).toHaveLength(3);
    expect(root.querySelector('[role="list"] img')).toBeNull();
  });

  it('lifts on a card of its own while its menu tints the rest of the screen on a phone', async () => {
    renderPost({ entry: { ...ITEM, kind: 'news' } });
    await pause(20);

    const post = root.querySelector<HTMLElement>('.post')!;
    post.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }));
    await pause(50);

    expect(document.body.querySelector('.bubble-menu')).not.toBeNull();
    expect(post.classList.contains('post-with-menu')).toBe(true);
  });

  function renderDigest(kind: string, digest: AgentNewsFeedDigestV2, onOpenNews = jest.fn()) {
    TeactDOM.render(kind === 'stream' ? (
      renderStreamPost({ entry: { ...digest, kind: 'digest' }, onOpenDigestNews: onOpenNews })
    ) : (
      <AgentNewsPost
        digest={{ id: digest.id, windowEnd: digest.deliveredAt, total: digest.total, top: digest.top }}
        message={{ id: -1, text: '', isOutgoing: false, timestamp: Date.parse(digest.deliveredAt) }}
        isDisabled={false}
        shouldShowFollowups={false}
        onOpenDigestNews={onOpenNews}
      />
    ), root);
  }

  function renderPost(props: Parameters<typeof renderStreamPost>[0]) {
    TeactDOM.render(renderStreamPost(props), root);
  }
});

function renderStreamPost({
  entry, locale, isUnread = false, isExpanded = false, isInDigestsView = false, onExpand = jest.fn(),
  onOpenDiscussion = jest.fn(), onOpenDigestNews = jest.fn(), onOpenPicture = jest.fn(),
}: {
  entry: AgentNewsFeedEntry;
  locale?: AgentNewsFeedLocaleV2;
  isUnread?: boolean;
  isExpanded?: boolean;
  isInDigestsView?: boolean;
  onExpand?: (key: string) => void;
  onOpenDiscussion?: (entry: AgentNewsFeedEntry, postElement: HTMLElement) => void;
  onOpenDigestNews?: (eventId: number, digestId: string) => void;
  onOpenPicture?: (eventId: number) => void;
}) {
  return (
    <AgentNewsStreamPost
      key={entry.kind === 'news' ? entry.eventId : entry.id}
      entry={entry}
      locale={locale}
      isUnread={isUnread}
      isDiscussionContinued={false}
      isExpanded={isExpanded}
      isInDigestsView={isInDigestsView}
      layoutKey={1}
      onExpand={onExpand}
      onOpenDiscussion={onOpenDiscussion}
      onOpenDigestNews={onOpenDigestNews}
      onOpenPicture={onOpenPicture}
    />
  );
}
