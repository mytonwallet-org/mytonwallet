import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { AgentThreadListItemV2, AgentThreadSummaryV2 } from '../../api/agentV2/protocol/types';

import { pause } from '../../util/schedulers';

import AgentThreadListItem from './AgentThreadListItem';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
  LangProvider: ({ children }: { children: unknown }) => children,
  useLangForCode: () => Object.assign((key: string) => key, { code: 'en' }),
}));
jest.mock('./AgentThreadList.module.scss', () => new Proxy({}, {
  get: (target, key) => (key === '__esModule' ? false : key),
}));

const TIMESTAMP = '2026-11-13T21:00:00.000Z';
const ITEM: AgentThreadListItemV2 = {
  thread: {
    id: 'thread-1',
    revision: 1,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    lastActivityAt: TIMESTAMP,
    messageCount: 2,
    title: 'Swap TON to USDT',
    icon: '💱',
  },
  preview: 'Where is my transfer?',
};

describe('a chat with support in the chat list', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  async function renderRow(support?: AgentThreadSummaryV2['support'], thread?: Partial<AgentThreadSummaryV2>) {
    const item = { ...ITEM, thread: { ...ITEM.thread, ...thread, support } };
    TeactDOM.render(
      <AgentThreadListItem
        item={item}
        support={support}
        isUnread={false}
        onSelect={jest.fn()}
        onRename={jest.fn()}
        onTogglePin={jest.fn()}
        onDelete={jest.fn()}
      />,
      root,
    );
    await pause(20);
  }

  function getRow() {
    return root.querySelector<HTMLElement>('[data-agent-v2-thread-id]')!;
  }

  it.each(['waiting', 'operator', 'closed'] as const)(
    'goes by the support chat\'s name with the headset and no label: %s',
    async (state) => {
      await renderRow({ state });

      expect(getRow().getAttribute('aria-label')!.startsWith('$agent_support_chat_title, Where is my transfer?, '))
        .toBe(true);
      expect(getRow().textContent).not.toContain('$agent_support_label');
      expect(getRow().textContent).not.toContain('💱');
      expect(root.querySelector('svg path')).not.toBeNull();
    },
  );

  it('keeps a name the user gave the chat', async () => {
    await renderRow({ state: 'operator' }, { title: 'My refund', hasCustomTitle: true });

    expect(getRow().getAttribute('aria-label')!.startsWith('My refund, $agent_support_label, ')).toBe(true);
  });

  it('shows the online marker only while an operator is in the chat', async () => {
    const getDot = () => root.querySelector('.onlineDot');

    await renderRow({ state: 'waiting' });
    expect(getDot()).toBeNull();

    await renderRow({ state: 'operator' });
    expect(getDot()).not.toBeNull();

    await renderRow({ state: 'closed' });
    await pause(250);
    expect(getDot()).toBeNull();
  });

  it('keeps the chat\'s emoji and name without support', async () => {
    await renderRow();

    expect(getRow().getAttribute('aria-label')!.startsWith('Swap TON to USDT, ')).toBe(true);
    expect(getRow().textContent).toContain('💱');
    expect(root.querySelector('.onlineDot')).toBeNull();
  });
});
