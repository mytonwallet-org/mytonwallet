import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type {
  AgentPublicFollowUpV2, AgentThreadDigestCardV2, AgentThreadNewsCardV2,
} from '../../api/agentV2/protocol/types';
import type { AgentMessage } from '../../global/types';

import AgentNewsPost from './AgentNewsPost';
import AgentNewsPostContent from './AgentNewsPostContent';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string, value?: Record<string, string>) => (
    value ? `${key} ${Object.values(value).join(' ')}` : key
  ), { code: 'en' }),
}));
jest.mock('./AgentNewsPostContent', () => ({
  __esModule: true,
  default: jest.fn(() => undefined),
}));
const mockOpenMediaViewer = jest.fn();
jest.mock('../../global', () => {
  const actual = jest.requireActual<typeof import('../../global')>('../../global');
  return { ...actual, getActions: () => ({ ...actual.getActions(), openMediaViewer: mockOpenMediaViewer }) };
});

const NEWS: AgentThreadNewsCardV2 = {
  eventId: 7,
  headline: 'News headline',
  publishedAt: '2026-10-21T09:00:00.000Z',
};
const FOLLOWUPS: AgentPublicFollowUpV2[] = [
  { id: 'followup-1', kind: 'suggested_prompt', text: 'What does it mean?' },
  { id: 'followup-2', kind: 'suggested_prompt', text: 'Should I act?' },
];
const DIGEST: AgentThreadDigestCardV2 = {
  id: 'digest-1',
  windowEnd: '2026-10-21T18:00:00.000Z',
  total: 7,
  top: [{ eventId: 7, headline: 'News headline' }, { eventId: 8, headline: 'Other headline' }],
};
const PLACEHOLDER_SELECTOR = '[data-agent-followup-placeholder]';
const FOLLOWUP_SELECTOR = '[data-agent-followup-id]';

let pendingAnimationFrames = new Map<number, FrameRequestCallback>();
let nextAnimationFrameId = 0;

describe('AgentNewsPost', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    jest.useFakeTimers();
    pendingAnimationFrames = new Map();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = ++nextAnimationFrameId;
      pendingAnimationFrames.set(id, callback);
      return id;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      pendingAnimationFrames.delete(id);
    });
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await advance(100);
    root.remove();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('shows suggestions that come within 1 s with their own entrance and no placeholders', async () => {
    renderPost();
    await advance(500);
    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();

    renderPost(FOLLOWUPS);
    await advance(100);
    expect(root.querySelectorAll(FOLLOWUP_SELECTOR)).toHaveLength(2);
    await advance(1000);
    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();
  });

  it('shows placeholders once the suggestions have taken 1 s, which the suggestions then replace', async () => {
    renderPost();
    await advance(900);
    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();

    await advance(200);
    expect(root.querySelectorAll(PLACEHOLDER_SELECTOR)).toHaveLength(3);

    renderPost(FOLLOWUPS);
    await advance(100);
    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();
    expect(root.querySelectorAll(FOLLOWUP_SELECTOR)).toHaveLength(2);
  });

  it('shows no placeholders for a chat that failed to load before 1 s', async () => {
    renderPost(undefined, { hasLoadFailed: true });
    await advance(1500);

    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();
  });

  it('counts the 1 s from when the post starts waiting for its suggestions', async () => {
    renderPost(undefined, { shouldShowFollowups: false });
    await advance(1500);

    renderPost();
    await advance(900);
    expect(root.querySelector(PLACEHOLDER_SELECTOR)).toBeNull();

    await advance(200);
    expect(root.querySelectorAll(PLACEHOLDER_SELECTOR)).toHaveLength(3);
  });

  it('shows a digest\'s post: its title by its target, its headlines alone as posts, its suggestions', async () => {
    const onOpenDigestNews = jest.fn();
    // As All News shows the digest
    renderPost(FOLLOWUPS, { digest: DIGEST, onOpenDigestNews });
    await advance(100);

    const postProps = jest.mocked(AgentNewsPostContent).mock.calls.at(-1)![0];
    // The headlines are copied one per line
    expect(postProps.news).toEqual({ headline: '$agent_digest_title', body: '• News headline\n• Other headline' });
    // As in the feed, without a time
    expect(postProps.time).toBeUndefined();
    // A digest has no picture, and News's own avatar
    expect(postProps.pictureId).toBeUndefined();
    expect(postProps.avatar).toBeUndefined();
    // In the page, where the app's click handlers listen
    const content = document.body.appendChild(document.createElement('div'));
    TeactDOM.render(<div>{postProps.content}</div>, content);
    const headlines = content.querySelectorAll<HTMLButtonElement>('[data-agent-news-digest-headline]');
    expect(Array.from(headlines, (headline) => headline.textContent)).toEqual(['News headline', 'Other headline']);
    expect(content.querySelector('h3')!.textContent).toBe('$agent_digest_title');
    expect(content.textContent).not.toContain('$agent_digest_more');
    headlines[1].click();
    expect(onOpenDigestNews).toHaveBeenCalledWith(8);
    TeactDOM.render(undefined, content);
    content.remove();
    expect(root.querySelector('[data-agent-digest-post-id="digest-1"]')).not.toBeNull();
    expect(root.querySelector('[data-agent-news-post-key="digest-digest-1"]')).not.toBeNull();
    expect(root.querySelectorAll(FOLLOWUP_SELECTOR)).toHaveLength(2);
  });

  it('starts the post of a digest opened from the Digests view with its headlines, as its card does', async () => {
    renderPost(FOLLOWUPS, { digest: DIGEST, isFromDigestsView: true });
    await advance(100);

    const content = document.body.appendChild(document.createElement('div'));
    TeactDOM.render(<div>{jest.mocked(AgentNewsPostContent).mock.calls.at(-1)![0].content}</div>, content);
    expect(content.querySelector('h3')).toBeNull();
    expect(content.textContent).toBe('News headlineOther headline');
    TeactDOM.render(undefined, content);
    content.remove();
  });

  it('opens its picture in the viewer, which shares it in the discussion\'s language, apart from the app\'s', () => {
    const avatar = { seed: 'thread-1', emoji: '📈' };
    TeactDOM.render(
      <AgentNewsPost
        news={{ ...NEWS, imageUrl: 'https://pulse.mytonwallet.org/images/7.jpg' }}
        locale="ru"
        avatar={avatar}
        message={{ id: 1, text: NEWS.headline, timestamp: 0, isOutgoing: false, isNewsPost: true }}
        isDisabled={false}
        shouldShowFollowups={false}
      />,
      root,
    );

    // The discussion's avatar heads the post, as on the feed's post
    expect(jest.mocked(AgentNewsPostContent).mock.calls.at(-1)![0].avatar).toBe(avatar);
    jest.mocked(AgentNewsPostContent).mock.calls.at(-1)![0].onOpenPicture!();
    const { pictures } = mockOpenMediaViewer.mock.calls[0][0];
    expect(pictures.byId['agent-news-post-7'].news).toMatchObject({ eventId: 7, locale: 'ru' });
  });

  function renderPost(
    followups?: AgentPublicFollowUpV2[],
    {
      hasLoadFailed = false, shouldShowFollowups = true, digest, isFromDigestsView, onOpenDigestNews,
    }: {
      hasLoadFailed?: boolean;
      shouldShowFollowups?: boolean;
      digest?: AgentThreadDigestCardV2;
      isFromDigestsView?: boolean;
      onOpenDigestNews?: (eventId: number) => void;
    } = {},
  ) {
    const message: AgentMessage = {
      id: 1, text: NEWS.headline, timestamp: 0, isOutgoing: false, isNewsPost: true, followups,
    };
    TeactDOM.render(
      <AgentNewsPost
        {...(digest ? { digest } : { news: NEWS })}
        isFromDigestsView={isFromDigestsView}
        message={message}
        isDisabled={false}
        shouldShowFollowups={shouldShowFollowups}
        hasLoadFailed={hasLoadFailed}
        onOpenDigestNews={onOpenDigestNews}
      />,
      root,
    );
  }
});

// Runs the timers and the animation frames due within `milliseconds`
async function advance(milliseconds: number) {
  for (let elapsed = 0; elapsed < milliseconds; elapsed += 20) {
    await jest.advanceTimersByTimeAsync(20);
    const callbacks = Array.from(pendingAnimationFrames.values());
    pendingAnimationFrames.clear();
    callbacks.forEach((callback) => callback(elapsed));
    await Promise.resolve();
  }
}
