import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { AgentThreadListItemV2 } from '../../api/agentV2/protocol/types';

import { pause } from '../../util/schedulers';

import AgentThreadListItem from './AgentThreadListItem';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
  LangProvider: ({ children }: { children: unknown }) => children,
  useLangForCode: () => Object.assign((key: string) => key, { code: 'en' }),
}));

const IMAGE_URL = 'https://pulse.mytonwallet.org/images/42.jpg';
const DISCUSSION: AgentThreadListItemV2 = {
  thread: {
    id: 'thread-1',
    revision: 1,
    createdAt: '2026-10-27T23:57:00.000Z',
    updatedAt: '2026-10-27T23:57:00.000Z',
    lastActivityAt: '2026-10-27T23:57:00.000Z',
    messageCount: 1,
    title: 'TON rallies',
    news: {
      eventId: 42, headline: 'TON rallies', imageUrl: IMAGE_URL, publishedAt: '2026-10-27T23:50:00.000Z',
    },
  },
  preview: 'TON is up 3%.',
};

describe('a picture before the preview of a chat list row', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it.each([
    ['leads a discussion\'s preview with its news picture while the post is its latest message', DISCUSSION,
      'TON is up 3%.'],
    ['shows no picture in a discussion once a message follows the post', {
      ...DISCUSSION, thread: { ...DISCUSSION.thread, messageCount: 3 }, preview: 'Why did it go up?',
    }, undefined],
    ['shows no picture in a chat that names itself with its preview', {
      ...DISCUSSION, thread: { ...DISCUSSION.thread, title: undefined },
    }, undefined],
    ['shows no picture in a chat about no news', {
      ...DISCUSSION, thread: { ...DISCUSSION.thread, news: undefined },
    }, undefined],
  ])('%s', async (_name, item, previewWithPicture) => {
    TeactDOM.render(
      <AgentThreadListItem
        item={item}
        isUnread={false}
        onSelect={jest.fn()}
        onRename={jest.fn()}
        onTogglePin={jest.fn()}
        onDelete={jest.fn()}
      />,
      root,
    );
    await pause(20);

    const thumbnail = root.querySelector('img') ?? undefined;
    const preview = thumbnail?.parentElement ?? undefined;
    expect(preview?.textContent).toBe(previewWithPicture);
    expect(preview?.firstChild).toBe(thumbnail);
  });
});
