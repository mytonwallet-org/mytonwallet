import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { AgentThreadListItemV2 } from '../../../api/agentV2/protocol/types';

import { callApi } from '../../../api';
import { AGENT_THREAD_LIST_PAGE_SIZE } from '../../agentV2/agentThreadListSections';
import useSearchChats from './useSearchChats';

jest.mock('../../../api', () => ({ callApi: jest.fn() }));

// Teact renders state changes on the next frame, and the effects of that render may change the state for one more
const RENDER_DELAY_MS = 50;
const REQUEST_DELAY_MS = 250;

const OLD_CHAT = makeChat('old', '2026-11-01T10:00:00Z');
const NEW_CHAT = makeChat('new', '2026-11-10T10:00:00Z');
const PINNED_CHAT = makeChat('pinned', '2026-10-01T10:00:00Z', true);
const SECRET_PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const PRIVATE_KEY = 'a1'.repeat(32);

const callApiMock = jest.mocked(callApi);

let chats: ReturnType<typeof useSearchChats>;

function Harness({ query }: { query: string }) {
  chats = useSearchChats(query);
  return undefined;
}

describe('useSearchChats', () => {
  let root: HTMLDivElement;
  let cachedThreads: AgentThreadListItemV2[] | undefined;
  let listThreads: jest.Mock;

  async function render(query: string) {
    TeactDOM.render(<Harness query={query} />, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.appendChild(root);
    cachedThreads = undefined;
    listThreads = jest.fn(() => Promise.resolve(undefined));
    callApiMock.mockReset();
    callApiMock.mockImplementation(((name: string, params?: { query?: string; limit?: number }) => {
      return name === 'getAgentV2CachedThreads' ? Promise.resolve(cachedThreads) : listThreads(params);
    }) as typeof callApi);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    root.remove();
    jest.useRealTimers();
  });

  it('shows the stored chats at once and the fresh ones after, pinned first, then by the last activity', async () => {
    cachedThreads = [OLD_CHAT, PINNED_CHAT];
    listThreads.mockResolvedValue(succeed([OLD_CHAT, NEW_CHAT, PINNED_CHAT]));

    await render('');
    expect(chats.recentChats).toEqual([PINNED_CHAT, OLD_CHAT]);
    expect(listThreads).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(listThreads).toHaveBeenCalledWith({ limit: AGENT_THREAD_LIST_PAGE_SIZE });
    expect(chats.recentChats).toEqual([PINNED_CHAT, NEW_CHAT, OLD_CHAT]);
  });

  it('searches once the query stays for 250 ms and keeps the server order', async () => {
    listThreads.mockResolvedValue(succeed([OLD_CHAT, NEW_CHAT]));
    await render('');
    listThreads.mockClear();

    await render('p');
    await render('po');
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS - 2 * RENDER_DELAY_MS);
    expect(listThreads).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2 * RENDER_DELAY_MS);
    expect(listThreads.mock.calls).toEqual([[{ query: 'po' }]]);
    expect(chats.foundChats).toEqual([OLD_CHAT, NEW_CHAT]);
  });

  it('drops the answer to a query that has changed since', async () => {
    let answerFirst: (result: ReturnType<typeof succeed>) => void = () => undefined;
    listThreads.mockImplementation(({ query }: { query?: string }) => (query === 'port'
      ? new Promise((resolve) => {
        answerFirst = resolve;
      })
      : Promise.resolve(succeed([NEW_CHAT]))));

    await render('port');
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render('portfolio');

    answerFirst(succeed([OLD_CHAT]));
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(chats.foundChats).toBeUndefined();

    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(chats.foundChats).toEqual([NEW_CHAT]);
  });

  it('shows no chats of an earlier query while the search of the new one waits or fails', async () => {
    listThreads.mockResolvedValueOnce(succeed([NEW_CHAT])).mockResolvedValueOnce({ ok: false });

    await render('port');
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(chats.foundChats).toEqual([NEW_CHAT]);

    await render('portfolio');
    expect(chats.foundChats).toBeUndefined();

    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(listThreads).toHaveBeenCalledTimes(2);
    expect(chats.foundChats).toBeUndefined();
  });

  it('waits for a new response when retrying an earlier query', async () => {
    listThreads.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(succeed([NEW_CHAT]));

    await render('port');
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(chats.areFoundChatsLoading).toBe(false);

    await render('portfolio');
    await render('port');
    expect(chats.areFoundChatsLoading).toBe(true);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    expect(chats.areFoundChatsLoading).toBe(false);
    expect(chats.foundChats).toEqual([NEW_CHAT]);
  });

  it('never sends a query with a secret phrase or a private key', async () => {
    listThreads.mockResolvedValue(succeed([NEW_CHAT]));

    await render('port');
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    listThreads.mockClear();

    await render(SECRET_PHRASE);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);

    expect(listThreads).not.toHaveBeenCalled();
    expect(chats.foundChats).toBeUndefined();

    // A phrase typed word by word, or a pasted one with its last word removed
    await render(SECRET_PHRASE.split(' ').slice(0, 6).join(' '));
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render(SECRET_PHRASE.split(' ').slice(0, 11).join(' '));
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render(`https://example.com/?q=${SECRET_PHRASE.replaceAll(' ', '%2C')}`);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render(`https://example.com/?q=${SECRET_PHRASE.replaceAll(' ', '%0A')}`);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render(PRIVATE_KEY);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);
    await render(`0x${PRIVATE_KEY}`);
    await jest.advanceTimersByTimeAsync(REQUEST_DELAY_MS);

    expect(listThreads).not.toHaveBeenCalled();
  });
});

function succeed(threads: AgentThreadListItemV2[]) {
  return { ok: true, value: { protocolVersion: 4, threads } };
}

function makeChat(id: string, lastActivityAt: string, isPinned?: true) {
  return { thread: { id, lastActivityAt, isPinned } } as AgentThreadListItemV2;
}
