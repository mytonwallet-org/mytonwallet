import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { pause } from '../../util/schedulers';

import AgentNewsPostContent from './AgentNewsPostContent';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));

describe('AgentNewsPostContent', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('heads a news item with a small avatar, the News name and the time at its end', async () => {
    TeactDOM.render(
      <AgentNewsPostContent
        news={{ eventId: 7, headline: 'Headline', body: 'Body' }}
        time="14:17"
        timeDateTime="2026-12-07T10:17:00.000Z"
        menuTimestamp={0}
      />,
      root,
    );
    await pause(20);

    const header = root.querySelector('time')!.parentElement!;
    expect(Array.from(header.children, (child) => child.textContent)).toEqual(['📰', 'News', '14:17']);
    expect(header.nextElementSibling!.textContent).toBe('Headline');
  });

  it('leaves the header to a digest\'s box', async () => {
    TeactDOM.render(
      <AgentNewsPostContent
        news={{ headline: 'Digest' }}
        content={<div data-digest-box />}
        menuTimestamp={0}
      />,
      root,
    );
    await pause(20);

    expect(root.querySelector('time')).toBeNull();
    expect(root.querySelector('[data-agent-news-post-content]')!.firstElementChild!.hasAttribute('data-digest-box'))
      .toBe(true);
  });
});
