import '../../global/actions/ui/initial';
import '../../global/actions/ui/misc';
import '../../global/actions/ui/search';

import type { FC, RefObject } from '../../lib/teact/teact';
import React, { memo, useEffect, useState } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import {
  addActionHandler, getActions, getGlobal, getPromiseActions, setGlobal,
} from '../../global';

import type { AgentThreadListItemV2 } from '../../api/agentV2/protocol/types';
import type { AgentV2RunResult, AgentV2StarterHints } from '../../api/agentV2/types';
import type { AgentHint } from '../../global/types';
import type { AgentV2ChatTarget, UseAgentV2MessagesResult } from '../agent/hooks/useAgentV2Messages';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';
import type { AgentNewsFeedView } from './agentNewsFeedView';

import { DEFAULT_STAKING_STATE, SUPPORT_USERNAME } from '../../config';
import { switchAccountAndClearGlobal } from '../../global/reducers/wallet';
import {
  announceAgentV2ThreadDeletion,
  getAgentV2LocalState,
  getRecentAgentChat,
  holdAgentV2BackgroundQueue,
  isAgentV2QueueHeld,
  keepRecentAgentChat,
} from '../../util/agent/agentV2LocalState';
import * as agentV2Updates from '../../util/agentV2Updates';
import Deferred from '../../util/Deferred';
import { openUrl } from '../../util/openUrl';
import { pause, rafPromise, waitFor } from '../../util/schedulers';
import { captureControlledSwipe } from '../../util/swipeController';
import * as windowEnvironment from '../../util/windowEnvironment';
import { callApi } from '../../api';
import { getSnapEffectLayer } from '../agent/helpers/snapEffect';
import { startOpeningSuggestionMorph } from './agentOpeningQuestion';
import useAgentSuggestions from './useAgentSuggestions';

import { PORTRAIT_SCREEN_QUERY } from '../../hooks/useDeviceScreen';
import { useRequestedHomeToolbarLook } from '../../hooks/useHomeToolbarLook';
import useLang from '../../hooks/useLang';
import useAgentLayoutSwitch from '../agent/hooks/useAgentLayoutSwitch';
import useAgentV2Dictation from '../agent/hooks/useAgentV2Dictation';
import useAgentV2Messages from '../agent/hooks/useAgentV2Messages';

import * as AgentConversationShellModule from '../agent/AgentConversationShell';
import AgentHints from '../agent/AgentHints';
import AgentInputBar from '../agent/AgentInputBar';
import AgentSupportRequestModal from '../agent/AgentSupportRequestModal';
import AgentNewsFeed from './AgentNewsFeed';
import AgentThreadList from './AgentThreadList';
import AgentThreadListItem from './AgentThreadListItem';
import AgentV2Chats from './AgentV2Chats';
import AgentV2Classic from './AgentV2Classic';
import { AgentV2ConsentSheet } from './AgentV2Conversation';
import DeleteAgentChatModal from './DeleteAgentChatModal';

const TIMESTAMP = '2026-10-21T12:00:00.000Z';
const SWAP_HINT: AgentHint = {
  id: 'action.swap', langCode: 'en', title: 'Swap tokens', subtitle: '', prompt: 'Swap tokens',
};
const SWAP_STARTER_HINTS: AgentV2StarterHints = {
  catalogVersion: 'agent-starter-hints-v2', items: [{ id: 'action.swap', group: 'action' }],
};
const SWAP_HINT_ENTRY_POINT = {
  kind: 'emptyState', surface: 'agentTab', hintId: 'action.swap', catalogVersion: 'agent-starter-hints-v2',
} as const;

// Back on News after this long away, the feed opens as a new visit
const NEWS_NEW_VISIT_AWAY_MS = 15 * 60 * 1000;

const mockScheduleRefresh = jest.fn();
const mockSetThreadPinned = jest.fn();
const mockRemoveThread = jest.fn();
const mockShowError = jest.fn();
const mockShowDialog = jest.fn();
const mockMarkDiscussion = jest.fn();
const mockMarkDigestDiscussion = jest.fn();
const mockRefreshNews = jest.fn();
// Whether each render's feed counted its news on screen as read
const mockNewsFeedVisibility: boolean[] = [];
// What each render asked News's feed for
const mockNewsFeedRequests: { view: AgentNewsFeedView; visit?: object; isActive: boolean }[] = [];
let mockThreadListItems: AgentThreadListItemV2[] | undefined = [];
const mockThreadListUpdates = new Set<NoneToVoidFunction>();
let mockIsCacheShown = false;
let mockHasLoadFailed = false;
let mockIsThreadListEnabled: boolean | undefined;
let mockIsRetrying = false;
const mockRetry = jest.fn();
let mockFeedItems: AgentNewsFeedEntry[] = [];
let mockFeedLocale: string | undefined = 'en';

function runAtOnce(action: NoneToVoidFunction) {
  action();
}

jest.mock('../../api', () => {
  const callApi = jest.fn();
  // The SDK's refusals reach the caller, as the transport's failures do through `callApi`
  return { callApi, callApiWithThrow: jest.fn((...args: unknown[]) => callApi(...args)) };
});
jest.mock('../agent/hooks/useAgentSupportReplyTime', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../enclave', () => ({ enclave: { reset: jest.fn() } }));
jest.mock('../../util/swipeController', () => ({
  ...jest.requireActual('../../util/swipeController'),
  captureControlledSwipe: jest.fn(() => () => undefined),
}));
jest.mock('../../util/openUrl', () => ({ openUrl: jest.fn(() => Promise.resolve()) }));
jest.mock('../../util/agent/clearLegacyAgentStorage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../util/notificationSound', () => ({ initializeSounds: jest.fn() }));
jest.mock('../../hooks/useLang', () => ({
  ...jest.requireActual('../../hooks/useLang'),
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
jest.mock('../../hooks/useHistoryBack', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../agent/hooks/useAgentLayoutSwitch', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../agent/hooks/useAgentV2Dictation', () => {
  const actual = jest.requireActual('../agent/hooks/useAgentV2Dictation');
  return { ...actual, __esModule: true, default: jest.fn(actual.default) };
});
jest.mock('./useAgentV2ThreadList', () => {
  const { useEffect, useState } = jest.requireActual<typeof import('../../lib/teact/teact')>('../../lib/teact/teact');
  return {
    ...jest.requireActual('./useAgentV2ThreadList'),
    __esModule: true,
    default: ({ isEnabled }: { isEnabled: boolean }) => {
      mockIsThreadListEnabled = isEnabled;
      // The chats render again as a load ends
      const [, setRevision] = useState(0);
      useEffect(() => {
        const update = () => setRevision((revision) => revision + 1);
        mockThreadListUpdates.add(update);
        return () => {
          mockThreadListUpdates.delete(update);
        };
      }, []);
      return {
        items: mockThreadListItems,
        isCacheShown: mockIsCacheShown,
        hasLoadFailed: mockHasLoadFailed,
        isRetrying: mockIsRetrying,
        retry: mockRetry,
        activityLangKeys: {},
        hasMore: false,
        releaseLoadedChat: jest.fn(),
        syncLoadedChat: jest.fn(),
        setThreadPinned: mockSetThreadPinned,
        removeThread: mockRemoveThread,
        scheduleRefresh: mockScheduleRefresh,
      };
    },
  };
});
jest.mock('./useAgentNewsFeed', () => ({
  __esModule: true,
  default: ({ view, visit, isActive, isFeedVisible }: {
    view: AgentNewsFeedView; visit?: object; isActive: boolean; isFeedVisible: boolean;
  }) => {
    mockNewsFeedVisibility.push(isFeedVisible);
    mockNewsFeedRequests.push({ view, visit, isActive });
    return {
      items: view === 'digests' ? mockFeedItems.filter((entry) => entry.kind === 'digest') : mockFeedItems,
      allItems: mockFeedItems, locale: mockFeedLocale,
      refresh: mockRefreshNews, removeDiscussion: jest.fn(),
      markDiscussion: mockMarkDiscussion, markDigestDiscussion: mockMarkDigestDiscussion,
    };
  },
}));
jest.mock('./useAgentSuggestions', () => ({
  ...jest.requireActual('./useAgentSuggestions'), __esModule: true, default: jest.fn(),
}));
jest.mock('./useAgentThreadListMotion', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('./agentOpeningQuestion', () => ({
  ...jest.requireActual('./agentOpeningQuestion'), startOpeningSuggestionMorph: jest.fn(),
}));
jest.mock('../agent/AgentInputBar', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../agent/AgentHints', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./AgentV2Classic', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./AgentNewsFeed', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./AgentThreadListItem', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./AgentV2Conversation', () => ({ AgentV2ConsentSheet: jest.fn(() => undefined) }));
jest.mock('./RenameAgentChatModal', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./DeleteAgentChatModal', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../agent/AgentSupportRequestModal', () => ({
  __esModule: true,
  default: jest.fn(jest.requireActual('../agent/AgentSupportRequestModal').default),
}));

const InputBarMock = jest.mocked(AgentInputBar);
const ChatMock = jest.mocked(AgentV2Classic);
const ConsentSheetMock = jest.mocked(AgentV2ConsentSheet);
const SupportSheetMock = jest.mocked(AgentSupportRequestModal);
const FeedMock = jest.mocked(AgentNewsFeed);
const callApiMock = jest.mocked(callApi);
const INPUT_BAR_IMPLEMENTATION = InputBarMock.getMockImplementation()!;
const HINTS_IMPLEMENTATION = jest.mocked(AgentHints).getMockImplementation()!;
const THREAD_LIST_ITEM_IMPLEMENTATION = jest.mocked(AgentThreadListItem).getMockImplementation()!;
const FEED_IMPLEMENTATION = FeedMock.getMockImplementation()!;

addActionHandler('resetApiSettings', () => {});
addActionHandler('showError', (_global, _actions, payload) => {
  mockShowError(payload);
});
addActionHandler('showDialog', (_global, _actions, payload) => {
  mockShowDialog(payload);
});

describe('Agent chat state across mounts', () => {
  let root: HTMLDivElement;
  let getBoundingClientRectMock: jest.SpyInstance | undefined;
  const originalCss = window.CSS;

  beforeAll(() => {
    Object.defineProperty(window, 'CSS', { value: { escape: (value: string) => value }, configurable: true });
  });

  afterAll(() => {
    Object.defineProperty(window, 'CSS', { value: originalCss, configurable: true });
  });

  beforeEach(() => {
    mockThreadListItems = [];
    mockIsCacheShown = false;
    mockHasLoadFailed = false;
    mockIsRetrying = false;
    mockFeedItems = [];
    mockNewsFeedVisibility.length = 0;
    mockNewsFeedRequests.length = 0;
    mockFeedLocale = 'en';
    getActions().afterSignOut({ shouldReset: true });
    callApiMock.mockResolvedValue(true);
    ChatMock.mockImplementation(() => undefined);
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    await unmount();
    root.remove();
    getActions().clearAgentOpenRequest();
    getActions().afterSignOut({ shouldReset: true });
    getBoundingClientRectMock?.mockRestore();
    getBoundingClientRectMock = undefined;
    InputBarMock.mockImplementation(INPUT_BAR_IMPLEMENTATION);
    jest.mocked(AgentHints).mockImplementation(HINTS_IMPLEMENTATION);
    jest.mocked(AgentThreadListItem).mockImplementation(THREAD_LIST_ITEM_IMPLEMENTATION);
    FeedMock.mockImplementation(FEED_IMPLEMENTATION);
    jest.mocked(useAgentLayoutSwitch).mockReset();
    mockMarkDiscussion.mockReset();
    mockMarkDigestDiscussion.mockReset();
    jest.clearAllMocks();
  });

  async function mountChats(isNewsTab = false) {
    const inputRenderCount = InputBarMock.mock.calls.length;
    const chatRenderCount = ChatMock.mock.calls.length;
    const feedRenderCount = FeedMock.mock.calls.length;
    TeactDOM.render(<AgentV2Chats isActive isNewsTab={isNewsTab} />, root);
    expect(await waitFor(() => (
      InputBarMock.mock.calls.length > inputRenderCount
      || ChatMock.mock.calls.length > chatRenderCount
      || FeedMock.mock.calls.length > feedRenderCount
    ), 10, 300)).toBe(true);
  }

  async function mountNews() {
    await mountChats(true);
  }

  async function unmount() {
    TeactDOM.render(undefined, root);
    await rafPromise();
  }

  async function remountChats() {
    await unmount();
    await mountChats();
  }

  async function remountNews() {
    await unmount();
    await mountNews();
  }

  describe('reselecting the Agent tab', () => {
    function mountWithReselect() {
      const reselectRef: RefObject<NoneToVoidFunction | undefined> = { current: undefined };
      TeactDOM.render(<AgentV2Chats isActive reselectRef={reselectRef} />, root);
      return () => reselectRef.current!();
    }

    function findList() {
      return root.querySelector<HTMLDivElement>('[aria-label="Chats"] .custom-scroll');
    }

    function mockScrollable(element: HTMLDivElement) {
      Object.defineProperties(element, {
        clientHeight: { value: 400 },
        scrollHeight: { value: 2000 },
        scrollTo: { value: ({ top = 0 }: ScrollToOptions) => {
          element.scrollTop = Math.max(0, Math.min(top, element.scrollHeight - element.clientHeight));
        } },
      });
    }

    it('keeps the chat list at the top after its rows load in the new layout', async () => {
      getAgentV2LocalState().switchedLayoutOnMount = { isComposing: false, isInputFocused: false, scrollTop: 240 };
      mockThreadListItems = undefined;
      jest.mocked(AgentThreadListItem).mockImplementation(() => <div data-loaded-chat />);

      const reselect = mountWithReselect();
      expect(await waitFor(() => Boolean(findList()), 10, 300)).toBe(true);
      const list = findList()!;
      mockScrollable(list);
      reselect();
      await rafPromise();

      mockThreadListItems = [buildListItem('restored-chat')];
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => Boolean(list.querySelector('[data-loaded-chat]')), 10, 300)).toBe(true);
      await rafPromise();
      await rafPromise();
      expect(list.scrollTop).toBe(0);
    });

    it('returns from New Chat to the start of the list without losing the draft', async () => {
      const { default: InputBar } = jest.requireActual<typeof import('../agent/AgentInputBar')>(
        '../agent/AgentInputBar',
      );
      InputBarMock.mockImplementation((props) => <InputBar {...props} />);
      mockThreadListItems = [buildListItem('existing-chat')];

      const reselect = mountWithReselect();
      expect(await waitFor(() => Boolean(root.querySelector('textarea')), 10, 300)).toBe(true);
      await rafPromise();
      await rafPromise();
      const input = root.querySelector('textarea')!;
      const list = findList()!;
      mockScrollable(list);
      list.scrollTop = 240;
      input.click();
      input.value = 'An unsent question';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(await waitFor(() => list.inert, 10, 300)).toBe(true);

      reselect();

      expect(await waitFor(() => !list.inert && list.scrollTop === 0, 10, 300)).toBe(true);
      expect(input.value).toBe('An unsent question');
    });

    it('returns from a chat to the chat list', async () => {
      const item = buildListItem('reselect-chat');
      mockThreadListItems = [item];

      const reselect = mountWithReselect();
      expect(await waitFor(() => jest.mocked(AgentThreadListItem).mock.calls.length > 0, 10, 300)).toBe(true);
      jest.mocked(AgentThreadListItem).mock.lastCall![0].onSelect(item.thread.id);
      expect(await waitFor(() => ChatMock.mock.lastCall?.[0].isActive === true, 10, 300)).toBe(true);

      reselect();

      expect(await waitFor(() => ChatMock.mock.lastCall?.[0].isActive === false, 10, 300)).toBe(true);
      expect(findList()!.closest('[inert]')).toBeNull();
    });

    it('returns to the chat list from a chat just sent from New Chat', async () => {
      const { default: InputBar } = jest.requireActual<typeof import('../agent/AgentInputBar')>(
        '../agent/AgentInputBar',
      );
      InputBarMock.mockImplementation((props) => <InputBar {...props} />);
      mockThreadListItems = [buildListItem('existing-chat')];

      const reselect = mountWithReselect();
      expect(await waitFor(() => Boolean(root.querySelector('textarea')), 10, 300)).toBe(true);
      await rafPromise();
      await rafPromise();
      const input = root.querySelector('textarea')!;
      const list = findList()!;
      input.click();
      input.value = 'A new question';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(await waitFor(() => list.inert, 10, 300)).toBe(true);
      InputBarMock.mock.lastCall![0].onSend();
      expect(await waitFor(() => ChatMock.mock.lastCall?.[0].isActive === true, 10, 300)).toBe(true);

      reselect();

      expect(await waitFor(() => ChatMock.mock.lastCall?.[0].isActive === false && !list.inert, 10, 300)).toBe(true);
    });
  });

  it('shows News\'s feed at its root, in the view last picked, and the chat list in the Agent alone', async () => {
    await mountNews();
    expect(FeedMock.mock.calls.at(-1)![0].view).toBe('all');
    expect(InputBarMock).not.toHaveBeenCalled();

    FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
    expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'digests', 10, 300)).toBe(true);
    await unmount();
    await mountNews();
    expect(FeedMock.mock.calls.at(-1)![0].view).toBe('digests');

    await unmount();
    const feedRenderCount = FeedMock.mock.calls.length;
    await mountChats();
    expect(FeedMock.mock.calls.length).toBe(feedRenderCount);
  });

  it('keeps the Agent\'s background on the Agent or News, whichever shows, as the other stays mounted', async () => {
    const hasAgentBackground = () => document.documentElement.classList.contains('is-agent-active');
    const renderBoth = (isNewsActive: boolean) => TeactDOM.render(
      <div>
        <AgentV2Chats isActive={!isNewsActive} />
        <AgentV2Chats isActive={isNewsActive} isNewsTab />
      </div>,
      root,
    );
    await mountChats();
    expect(hasAgentBackground()).toBe(true);

    renderBoth(true);
    await rafPromise();
    expect(hasAgentBackground()).toBe(true);

    renderBoth(false);
    await rafPromise();
    expect(hasAgentBackground()).toBe(true);

    await unmount();
    expect(hasAgentBackground()).toBe(false);
  });

  it('starts reading the news as News shows, not again as the layouts switch, and never in the Agent', async () => {
    await mountNews();
    await pause(20);
    expect(getNewsVisitCount()).toBe(1);

    // The visit goes on in the other layout
    jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
    await remountNews();
    await pause(20);
    expect(getNewsVisitCount()).toBe(1);

    // And after a short look away, as when another tab of the landscape layout takes News's place
    await remountNews();
    await pause(20);
    expect(getNewsVisitCount()).toBe(1);

    await unmount();
    await mountAfterLongAway(mountNews);
    expect(getNewsVisitCount()).toBe(2);

    await unmount();
    mockNewsFeedVisibility.length = 0;
    await mountChats();
    await pause(20);
    expect(mockNewsFeedVisibility.length).toBeGreaterThan(0);
    expect(mockNewsFeedVisibility.every((isVisible) => !isVisible)).toBe(true);
    expect(getNewsVisitCount()).toBe(2);
  });

  it('starts a new visit to News after a long while away, though layouts switched just as News went', async () => {
    await mountNews();
    await pause(20);
    expect(getNewsVisitCount()).toBe(1);

    TeactDOM.render(<AgentV2Chats isActive={false} isNewsTab />, root);
    await pause(20);
    jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
    await unmount();
    callApiMock.mockClear();
    await mountAfterLongAway(mountNews);
    expect(getNewsVisitCount()).toBe(2);
    // The consent known then isn't carried over either, so the new mount asks for it
    expect(callApiMock.mock.calls.some(([method]) => method === 'getAgentV2Consent')).toBe(true);
  });

  it('keeps News\'s visit over a short look at another tab, and starts all news over after a long one', async () => {
    await mountNews();
    await pause(20);
    FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
    FeedMock.mock.calls.at(-1)![0].onExpand('news-1');
    expect(await waitFor(() => {
      const props = FeedMock.mock.calls.at(-1)?.[0];
      return props?.view === 'digests' && props.expandedKeys.has('news-1');
    }, 10, 300)).toBe(true);
    getAgentV2LocalState().newsFeedAnchorOnMount.digests = { key: 'news-1', offset: -40 };

    renderNews(false);
    await pause(20);
    renderNews(true);
    await pause(20);
    expect(getNewsVisitCount()).toBe(1);
    expect(FeedMock.mock.calls.at(-1)![0].view).toBe('digests');
    expect(FeedMock.mock.calls.at(-1)![0].expandedKeys.has('news-1')).toBe(true);
    expect(getAgentV2LocalState().newsFeedAnchorOnMount.digests).toEqual({ key: 'news-1', offset: -40 });

    renderNews(false);
    await pause(20);
    await mountAfterLongAway(() => renderNews(true));
    expect(getNewsVisitCount()).toBe(2);
    expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'all', 10, 300)).toBe(true);
    expect(FeedMock.mock.calls.at(-1)![0].expandedKeys.size).toBe(0);
    expect(getAgentV2LocalState().newsFeedAnchorOnMount).toEqual({});
  });

  it('opens a new visit to News on all news from its first render, reading neither the digests nor the visit left',
    async () => {
      await mountNews();
      await pause(20);
      FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'digests', 10, 300)).toBe(true);
      renderNews(false);
      await pause(20);
      const feedRenderCount = FeedMock.mock.calls.length;
      const requestCount = mockNewsFeedRequests.length;

      await mountAfterLongAway(() => renderNews(true));
      expect(getNewsVisitCount()).toBe(2);
      const activeRequests = mockNewsFeedRequests.slice(requestCount).filter(({ isActive }) => isActive);
      expect(activeRequests.length).toBeGreaterThan(0);
      expect(activeRequests.every(({ view, visit }) => view === 'all' && visit === activeRequests[0].visit)).toBe(true);
      expect(FeedMock.mock.calls.length).toBeGreaterThan(feedRenderCount);
      expect(FeedMock.mock.calls.slice(feedRenderCount).every(([props]) => props.view === 'all')).toBe(true);
    });

  it('starts the feed over on a new visit to News from all news, and keeps it over a short look away', async () => {
    let feedMounts = 0;
    FeedMock.mockImplementation((() => {
      useEffect(() => {
        feedMounts++;
      }, []);
      return undefined;
    }) as never);
    await mountNews();
    await pause(20);
    expect(feedMounts).toBe(1);

    renderNews(false);
    await pause(20);
    renderNews(true);
    await pause(20);
    expect(feedMounts).toBe(1);

    renderNews(false);
    await pause(20);
    await mountAfterLongAway(() => renderNews(true));
    expect(feedMounts).toBe(2);
    expect(FeedMock.mock.calls.at(-1)![0].view).toBe('all');
  });

  it('keeps the visit to News that the user left for a discussion over the feed, however long away', async () => {
    await mountNews();
    await pause(20);
    FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
      eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
    });
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);

    renderNews(false);
    await pause(20);
    await mountAfterLongAway(() => renderNews(true));
    expect(getNewsVisitCount()).toBe(1);
  });

  it('keeps News\'s visit as the other layout\'s News mounts before the one it takes over from goes', async () => {
    // The layouts have screens of their own, which the app changes one after the other
    const landscapeRoot = document.createElement('div');
    document.body.appendChild(landscapeRoot);
    try {
      TeactDOM.render(<AgentV2Chats isActive isNewsTab />, landscapeRoot);
      await pause(20);
      jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
      renderNews(true);
      await pause(20);
      TeactDOM.render(undefined, landscapeRoot);
      await pause(20);
    } finally {
      landscapeRoot.remove();
    }
    expect(getAgentV2LocalState().screens.news.newsVisit?.leftAt).toBeUndefined();

    // A later leave from a discussion over the feed keeps the visit, however long away
    FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
      eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
    });
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    renderNews(false);
    await pause(20);
    await mountAfterLongAway(() => renderNews(true));
    expect(getNewsVisitCount()).toBe(1);
  });

  it('reads the feed\'s first page again as the user comes back to it from a discussion', async () => {
    await mountNews();
    await pause(20);
    mockRefreshNews.mockClear();
    FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
      eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
    });
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    await pause(20);
    expect(mockRefreshNews).not.toHaveBeenCalled();

    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => mockRefreshNews.mock.calls.length === 1, 10, 300)).toBe(true);
  });

  it('keeps the posts expanded on News as its feed switches views and layouts', async () => {
    await mountNews();
    await pause(20);
    // Two posts expanded before the feed renders again
    FeedMock.mock.calls.at(-1)![0].onExpand('news-1');
    FeedMock.mock.calls.at(-1)![0].onExpand('news-2');
    FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
    expect(await waitFor(() => {
      const props = FeedMock.mock.calls.at(-1)?.[0];
      return props?.view === 'digests' && props.expandedKeys.has('news-1') && props.expandedKeys.has('news-2');
    }, 10, 300)).toBe(true);

    jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
    await remountNews();
    expect([...FeedMock.mock.calls.at(-1)![0].expandedKeys]).toEqual(['news-1', 'news-2']);
  });

  it('reads News\'s feed again as the app comes back, and starts a new visit after a long while away', async () => {
    let isHidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden });
    const setHidden = (value: boolean) => {
      isHidden = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };

    let feedMounts = 0;
    FeedMock.mockImplementation((() => {
      useEffect(() => {
        feedMounts++;
      }, []);
      return undefined;
    }) as never);

    try {
      await mountNews();
      await pause(20);
      mockRefreshNews.mockClear();
      FeedMock.mock.calls.at(-1)![0].onExpand('news-1');
      // After a short look away the visit goes on, and the feed reads its first page again, as on iOS and Android
      setHidden(true);
      setHidden(false);
      await pause(20);
      expect(getNewsVisitCount()).toBe(1);
      expect(mockRefreshNews).toHaveBeenCalledTimes(1);
      expect(FeedMock.mock.calls.at(-1)![0].expandedKeys.has('news-1')).toBe(true);
      expect(feedMounts).toBe(1);

      // A new visit starts all news over, at the newest posts, with the posts folded
      setHidden(true);
      await mountAfterLongAway(() => setHidden(false));
      expect(getNewsVisitCount()).toBe(2);
      expect(mockRefreshNews).toHaveBeenCalledTimes(2);
      expect(FeedMock.mock.calls.at(-1)![0].expandedKeys.size).toBe(0);
      expect(await waitFor(() => feedMounts === 2, 10, 300)).toBe(true);

      // The digests are read again after a short look away
      FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'digests', 10, 300)).toBe(true);
      setHidden(true);
      setHidden(false);
      await pause(20);
      expect(mockRefreshNews).toHaveBeenCalledTimes(3);

      // From the digests, the switch to all news reads them, and the digests are not read again
      setHidden(true);
      await mountAfterLongAway(() => setHidden(false));
      expect(getNewsVisitCount()).toBe(3);
      expect(mockRefreshNews).toHaveBeenCalledTimes(3);
      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'all', 10, 300)).toBe(true);

      // With a discussion over the feed, the app going away leaves the visit as it is, and reads nothing as it comes back
      FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
        eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
      });
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      await pause(20);
      setHidden(true);
      expect(getAgentV2LocalState().screens.news.newsVisit?.leftAt).toBeUndefined();
      await mountAfterLongAway(() => setHidden(false));
      expect(mockRefreshNews).toHaveBeenCalledTimes(3);
      expect(getNewsVisitCount()).toBe(3);
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
  });

  it('reads nothing as the app comes back to News before the consent is known', async () => {
    let isHidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden });
    callApiMock.mockImplementation(((method: string) => (
      method === 'getAgentV2Consent' ? new Promise(() => {}) : Promise.resolve(true)
    )) as never);

    try {
      renderNews(true);
      await pause(20);
      mockRefreshNews.mockClear();
      isHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      isHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      await pause(20);
      expect(mockRefreshNews).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
  });

  /** The visits to News its feed was asked for */
  function getNewsVisitCount() {
    return new Set(mockNewsFeedRequests.map(({ visit }) => visit).filter(Boolean)).size;
  }

  function renderNews(isActive: boolean) {
    TeactDOM.render(<AgentV2Chats isActive={isActive} isNewsTab />, root);
  }

  /** Runs `show` once the time since News was left has passed a new visit's */
  async function mountAfterLongAway(show: () => Promise<void> | void) {
    const now = Date.now();
    const dateNowMock = jest.spyOn(Date, 'now').mockReturnValue(now + NEWS_NEW_VISIT_AWAY_MS);
    try {
      await show();
      await pause(20);
    } finally {
      dateNowMock.mockRestore();
    }
  }

  describe('suggestions under the list', () => {
    const marketStarterHints: AgentV2StarterHints = {
      catalogVersion: 'agent-starter-hints-v2', items: [{ id: 'market.today', group: 'market' }],
    };

    afterEach(() => {
      jest.mocked(useAgentSuggestions).mockReset();
    });

    function getStarterHintsCalls() {
      return callApiMock.mock.calls.filter(([method]) => method === 'getAgentV2StarterHints');
    }

    function getShownHintIds() {
      return jest.mocked(AgentHints).mock.calls.at(-1)![0].hints?.map(({ id }) => id);
    }

    it('picks them each time they show, keeps the pick while they stay and sends a tapped one', async () => {
      jest.mocked(useAgentSuggestions).mockImplementation(
        jest.requireActual<{ default: typeof useAgentSuggestions }>('./useAgentSuggestions').default,
      );
      const picks = [SWAP_STARTER_HINTS, marketStarterHints];
      callApiMock.mockImplementation(((method: string) => Promise.resolve(method === 'getAgentV2StarterHints'
        ? picks[getStarterHintsCalls().length - 1]
        : true)) as never);
      await mountChats();
      expect(await waitFor(() => getShownHintIds()?.[0] === 'action.swap', 10, 300)).toBe(true);
      expect(getStarterHintsCalls()).toEqual([['getAgentV2StarterHints', undefined, expect.any(Object), false]]);

      // Typing and a reload of the chats render the list again with the same pick
      InputBarMock.mock.calls.at(-1)![0].onInput('Wh');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Wh', 10, 300)).toBe(true);
      mockThreadListUpdates.forEach((update) => update());
      await pause(20);
      expect(getShownHintIds()).toEqual(['action.swap']);
      expect(getStarterHintsCalls()).toHaveLength(1);

      jest.mocked(AgentHints).mock.calls.at(-1)![0].onHintClick(SWAP_HINT, document.createElement('button'));
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
        initialMessage: 'Swap tokens', initialHintEntryPoint: SWAP_HINT_ENTRY_POINT,
      });

      // Back at the list they show again with a pick of their own
      ChatMock.mock.calls.at(-1)![0].onBack!();
      expect(await waitFor(() => getShownHintIds()?.[0] === 'market.today', 10, 300)).toBe(true);
      expect(getStarterHintsCalls()).toHaveLength(2);
    });

    it('mounts a chat opened again afresh, for it to pick its hints anew', async () => {
      const mountedChatKeys: number[] = [];
      ChatMock.mockImplementation(function Chat({ chatKey }) {
        // Runs once for each mount
        useState(() => mountedChatKeys.push(chatKey!));
        return undefined;
      });
      jest.mocked(useAgentSuggestions).mockReturnValue({ starterHints: SWAP_STARTER_HINTS, hints: [SWAP_HINT] });
      await mountChats();
      jest.mocked(AgentHints).mock.calls.at(-1)![0].onHintClick(SWAP_HINT, document.createElement('button'));
      expect(await waitFor(() => mountedChatKeys.length === 1, 10, 300)).toBe(true);

      ChatMock.mock.calls.at(-1)![0].onBack!();
      jest.mocked(AgentHints).mock.calls.at(-1)![0].onHintClick(SWAP_HINT, document.createElement('button'));
      expect(await waitFor(() => mountedChatKeys.length === 2, 10, 300)).toBe(true);
      expect(mountedChatKeys[1]).not.toBe(mountedChatKeys[0]);
      expect(ChatMock.mock.calls.at(-1)![0].chatKey).toBe(mountedChatKeys[1]);
    });

    it('shows none when the pick fails to load, and keeps Contact Support', async () => {
      const global = getGlobal();
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: true } });
      jest.mocked(useAgentSuggestions).mockImplementation(
        jest.requireActual<{ default: typeof useAgentSuggestions }>('./useAgentSuggestions').default,
      );
      callApiMock.mockImplementation(((method: string) => Promise.resolve(
        method === 'getAgentV2StarterHints' ? undefined : true,
      )) as never);
      await mountChats();
      expect(await waitFor(() => getStarterHintsCalls().length > 0, 10, 300)).toBe(true);
      await pause(20);
      const hints = jest.mocked(AgentHints).mock.calls.at(-1)![0];
      expect(hints.isOpen).toBe(true);
      // An empty pick rather than none, which would keep Contact Support waiting for the hints
      expect(hints.hints).toEqual([]);
      expect(hints.onSupportClick).toBeDefined();
    });

    it.each([
      [['agentChatListHint'], true],
      [['settings', 'agentChatListHeadset'], false],
    ] as const)('offers Contact Support among the suggestions where the config lists it: %s', async (
      agentSupportEntryPoints, isOffered,
    ) => {
      const global = getGlobal();
      setGlobal({
        ...global,
        restrictions: { ...global.restrictions, agentSupportEntryPoints: [...agentSupportEntryPoints] },
      });
      jest.mocked(useAgentSuggestions).mockReturnValue({ hints: [] });
      callApiMock.mockImplementation(((method: string) => Promise.resolve(
        method === 'getAgentV2SupportHandoffStatus' ? 'available' : true,
      )) as never);
      try {
        await mountChats();
        await pause(20);

        expect(Boolean(jest.mocked(AgentHints).mock.calls.at(-1)![0].onSupportClick)).toBe(isOffered);
      } finally {
        setGlobal(global);
      }
    });

    it.each([undefined, false])('hides Contact Support and its empty hints block when the flag is %s', async (
      isAgentSupportEnabled,
    ) => {
      const global = getGlobal();
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled } });
      // A loaded pick without suggestions, as Contact Support waits for the pick
      jest.mocked(useAgentSuggestions).mockReturnValue({ hints: [] });
      jest.mocked(AgentHints).mockImplementation(
        jest.requireActual<{ default: typeof AgentHints }>('../agent/AgentHints').default,
      );
      await mountChats();
      await pause(50);

      expect(jest.mocked(AgentHints).mock.calls.at(-1)![0].isOpen).toBe(true);
      expect(root.querySelector('[data-agent-support-hint]')).toBeNull();
      expect(root.querySelector('[data-agent-hints]')).toBeNull();

      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: true } });
      expect(await waitFor(() => Boolean(root.querySelector('[data-agent-support-hint]')), 10, 300)).toBe(true);
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled } });
      expect(await waitFor(() => !root.querySelector('[data-agent-support-hint]'), 10, 300)).toBe(true);
      expect(root.querySelector('[data-agent-hints]')).toBeNull();
    });

    it.each([
      ['empty', 0n, 0n, 'empty'],
      ['funded', 1_000_000_000n, 0n, 'funded'],
      ['staked only', 0n, 1_000_000_000n, 'funded'],
      ['not loaded', undefined, 0n, undefined],
    ] as const)('picks them under the list for a wallet whose balance is %s', async (
      _, amount, stakedAmount, walletState,
    ) => {
      const global = getGlobal();
      setGlobal({
        ...global,
        currentAccountId: 'account-1',
        byAccountId: {
          ...global.byAccountId,
          'account-1': amount === undefined ? {} : {
            balances: { byTokenId: { 'ton:native': amount } },
            staking: { stateById: { liquid: { ...DEFAULT_STAKING_STATE, balance: stakedAmount } } },
          },
        },
      });
      jest.mocked(useAgentSuggestions).mockImplementation(
        jest.requireActual<{ default: typeof useAgentSuggestions }>('./useAgentSuggestions').default,
      );
      callApiMock.mockImplementation(((method: string) => Promise.resolve(
        method === 'getAgentV2StarterHints' ? SWAP_STARTER_HINTS : true,
      )) as never);
      await mountChats();
      expect(await waitFor(() => getShownHintIds()?.[0] === 'action.swap', 10, 300)).toBe(true);
      expect(getStarterHintsCalls()).toEqual([
        ['getAgentV2StarterHints', walletState, expect.any(Object), false],
      ]);
    });
  });

  describe('Contact Support under the list', () => {
    let portals: HTMLDivElement;

    beforeEach(() => {
      const global = getGlobal();
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: true } });
      portals = document.createElement('div');
      portals.id = 'portals';
      document.body.appendChild(portals);
    });

    afterEach(() => {
      portals.remove();
      setGlobal({ ...getGlobal(), currentAccountId: undefined });
    });

    function setWallet() {
      setGlobal({ ...getGlobal(), currentAccountId: 'account-1' });
    }

    function getHints() {
      return jest.mocked(AgentHints).mock.calls.at(-1)![0];
    }

    function findSheetButton(text: string) {
      return [...portals.querySelectorAll('button')].find(({ textContent }) => textContent === text);
    }

    async function openSheet(button = document.createElement('button')) {
      getHints().onSupportClick!(button);
      expect(await waitFor(() => Boolean(findSheetButton('Cancel')), 10, 300)).toBe(true);
      return portals.querySelector('p')!.textContent;
    }

    it('ends the suggestions, last and after however many there are', async () => {
      const { default: RealAgentHints } = jest.requireActual<{ default: typeof AgentHints }>('../agent/AgentHints');
      const hints = Array.from({ length: 4 }, (_, index) => ({ ...SWAP_HINT, id: `hint-${index}` }));
      const onSupportClick = jest.fn();
      TeactDOM.render(
        <RealAgentHints
          isOpen
          hints={hints}
          isSupportDisabled
          onHintClick={jest.fn()}
          onSupportClick={onSupportClick}
        />,
        root,
      );
      await pause(20);

      const buttons = [...root.querySelectorAll('button')];
      expect(buttons).toHaveLength(5);
      expect(buttons.at(-1)!.textContent).toBe('$agent_support_contact');
      expect(buttons.at(-1)!.querySelector('svg')).not.toBeNull();
      expect(buttons.at(-1)!.disabled).toBe(true);
    });

    it('is disabled until the chats load, asks, and opens a new chat that calls support on Call', async () => {
      setWallet();
      mockThreadListItems = undefined as unknown as AgentThreadListItemV2[];
      await mountChats();
      expect(getHints().onSupportClick).toBeDefined();
      expect(getHints().isSupportDisabled).toBe(true);

      mockThreadListItems = [buildListItem('plain')];
      await remountChats();
      expect(getHints().isSupportDisabled).toBe(false);

      expect(await openSheet()).toBe('$agent_support_confirm_separate_chat_text Learn more');
      findSheetButton('Cancel')!.click();
      expect(await waitFor(() => !findSheetButton('Cancel'), 10, 500)).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();

      const supportHint = root.appendChild(document.createElement('button'));
      await openSheet(supportHint);
      findSheetButton('$agent_support_confirm_action')!.click();
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({ target: { kind: 'new' }, shouldRequestSupport: true });
      // The request grows out of Contact Support into the new chat's first bubble
      expect(startOpeningSuggestionMorph).toHaveBeenCalledWith(supportHint, '$agent_support_contact_message');
    });

    it('keeps the support sheet closed when the backend flag turns off and on again', async () => {
      mockThreadListItems = [buildListItem('plain')];
      await mountChats();
      await openSheet();

      let global = getGlobal();
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: false } });
      expect(await waitFor(() => !findSheetButton('Cancel'), 10, 1000)).toBe(true);

      global = getGlobal();
      setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: true } });
      expect(await waitFor(() => Boolean(getHints().onSupportClick), 10, 300)).toBe(true);
      await rafPromise();
      expect(SupportSheetMock.mock.calls.at(-1)![0].isOpen).toBe(false);
      expect(portals.querySelector('[role="dialog"]')).toBeNull();
    });

    it('closes the support sheet and calls no one once the config takes its own entry point away', async () => {
      mockThreadListItems = [buildListItem('plain')];
      await mountChats();
      await openSheet();

      const global = getGlobal();
      setGlobal({
        ...global,
        restrictions: { ...global.restrictions, agentSupportEntryPoints: ['settings', 'agentChatListHeadset'] },
      });
      try {
        expect(await waitFor(() => !getHints().onSupportClick, 10, 1000)).toBe(true);
        // Call, while the sheet still shows as it closes
        findSheetButton('$agent_support_confirm_action')?.click();
        expect(await waitFor(() => !findSheetButton('Cancel'), 10, 1000)).toBe(true);
        await pause(50);
        expect(ChatMock).not.toHaveBeenCalled();
      } finally {
        setGlobal(global);
      }
    });

    it('opens the chat support already has', async () => {
      setWallet();
      const supportItem = buildListItem('support');
      supportItem.thread.support = { state: 'waiting' };
      mockThreadListItems = [buildListItem('plain'), supportItem];
      await mountChats();

      await openSheet();
      findSheetButton('$agent_support_confirm_action')!.click();
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: 'support' });
      expect(ChatMock.mock.calls.at(-1)![0].shouldRequestSupport).toBeUndefined();
      expect(startOpeningSuggestionMorph).not.toHaveBeenCalled();
    });

    it.each(['disabled', undefined] as const)(
      'checks MyAgent before handling a Settings support request to a populated chat list: %s',
      async (outcome) => {
        const runtimeGeneration = jest.spyOn(agentV2Updates, 'getLatestAgentV2RuntimeGeneration').mockReturnValue(1);
        let respond!: (status: typeof outcome) => void;
        const status = new Promise<typeof outcome>((resolve) => {
          respond = resolve;
        });
        callApiMock.mockImplementation(((method: string) => (
          method === 'getAgentV2SupportHandoffStatus' ? status : Promise.resolve(true)
        )) as never);
        mockThreadListItems = [buildListItem('plain')];
        setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
        try {
          await mountChats();
          expect(await waitFor(() => mockIsThreadListEnabled === true, 10, 300)).toBe(true);
          expect(callApiMock).toHaveBeenCalledWith('getAgentV2SupportHandoffStatus');
          expect(getGlobal().agentOpenRequest).toEqual({ isSupportRequest: true });
          expect(ChatMock).not.toHaveBeenCalled();

          respond(outcome);
          expect(await waitFor(() => getGlobal().agentOpenRequest === undefined, 10, 300)).toBe(true);
          expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(false);
          expect(mockShowError).toHaveBeenCalledTimes(outcome === undefined ? 1 : 0);
          // A server that hands no chats to support leaves the request to Telegram support
          if (outcome === 'disabled') {
            expect(openUrl).toHaveBeenCalledWith(`https://t.me/${SUPPORT_USERNAME}`, { isExternal: true });
          } else {
            expect(openUrl).not.toHaveBeenCalled();
          }
        } finally {
          runtimeGeneration.mockRestore();
        }
      },
    );

    it('offers Telegram support as a link when the server turns support off after the tap stops counting', async () => {
      const runtimeGeneration = jest.spyOn(agentV2Updates, 'getLatestAgentV2RuntimeGeneration').mockReturnValue(1);
      Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
      callApiMock.mockImplementation(((method: string) => (
        method === 'getAgentV2SupportHandoffStatus' ? Promise.resolve('disabled') : Promise.resolve(true)
      )) as never);
      mockThreadListItems = [buildListItem('plain')];
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      try {
        await mountChats();

        expect(await waitFor(() => mockShowDialog.mock.calls.length > 0, 10, 300)).toBe(true);
        expect(openUrl).not.toHaveBeenCalled();
        const link = document.createElement('div');
        TeactDOM.render(mockShowDialog.mock.calls[0][0].message, link);
        expect(link.querySelector('a')!.getAttribute('href')).toBe(`https://t.me/${SUPPORT_USERNAME}`);
      } finally {
        Reflect.deleteProperty(navigator, 'userActivation');
        runtimeGeneration.mockRestore();
      }
    });

    it('opens existing support from the chat header through the chat-list selection', async () => {
      const plain = buildListItem('plain');
      const support = buildListItem('support');
      support.thread.support = { state: 'waiting' };
      mockThreadListItems = [plain, support];
      const { default: Classic } = jest.requireActual<typeof import('./AgentV2Classic')>('./AgentV2Classic');
      const shellSpy = jest.spyOn(AgentConversationShellModule, 'default').mockImplementation(({ actions }) => (
        <button type="button" data-call-support onClick={() => actions.onRequestSupport?.('header')}>
          Call support
        </button>
      ));
      ChatMock.mockImplementation((props) => props.isActive ? <Classic {...props} /> : undefined);
      callApiMock.mockImplementation(((method: string, threadId?: string) => {
        if (method === 'getAgentV2SupportHandoffStatus') return Promise.resolve('available');
        if (method === 'getAgentV2Consent') return Promise.resolve(true);
        if (method === 'listAgentV2Threads') {
          return Promise.resolve({ ok: true, value: { protocolVersion: 4, threads: mockThreadListItems } });
        }
        if (method === 'getAgentV2Messages') {
          return Promise.resolve({ ok: true, value: {
            thread: mockThreadListItems!.find(({ thread }) => thread.id === threadId)!.thread,
            messages: [],
          } });
        }
        return Promise.resolve(undefined);
      }) as never);

      try {
        await mountChats();
        jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(plain.thread.id);
        expect(await waitFor(() => Boolean(root.querySelector('[data-call-support]')), 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: plain.thread.id });
        root.querySelector<HTMLButtonElement>('[data-call-support]')!.click();
        expect(await waitFor(() => findSheetButton('$agent_support_confirm_action')?.disabled === false, 10, 300))
          .toBe(true);
        findSheetButton('$agent_support_confirm_action')!.click();
        expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'listAgentV2Threads'), 10, 300))
          .toBe(true);

        expect(await waitFor(() => (
          ChatMock.mock.calls.at(-1)?.[0].initialThread?.id === support.thread.id
        ), 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: support.thread.id });
        expect(callApiMock).not.toHaveBeenCalledWith('startAgentV2Run', expect.anything());
      } finally {
        await unmount();
        shellSpy.mockRestore();
      }
    });

    it.each([false, true])('reports a failed Settings support request without replaying it: cached=%s', async (
      isCacheShown,
    ) => {
      setWallet();
      mockIsCacheShown = isCacheShown;
      mockThreadListItems = isCacheShown ? [buildListItem('cached')] : undefined;
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      await mountChats();
      await pause(50);

      mockHasLoadFailed = true;
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => mockShowError.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(mockShowError).toHaveBeenCalledWith({ error: 'An error occurred' });
      expect(mockRetry).not.toHaveBeenCalled();
      expect(getGlobal().agentOpenRequest).toBeUndefined();

      mockHasLoadFailed = false;
      mockIsCacheShown = false;
      mockThreadListItems = [buildListItem('loaded')];
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => getHints().isSupportDisabled === false, 10, 300)).toBe(true);
      await pause(50);
      expect(ChatMock).not.toHaveBeenCalled();
    });

    it.each([false, true])('drops a Settings support request when the account switches: cached=%s', async (
      isCacheShown,
    ) => {
      setWallet();
      mockIsCacheShown = isCacheShown;
      mockThreadListItems = isCacheShown ? [buildListItem('cached')] : undefined;
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      await mountChats();
      await pause(50);
      expect(getGlobal().agentOpenRequest).toEqual({ isSupportRequest: true });

      setGlobal(switchAccountAndClearGlobal(getGlobal(), 'account-2'));
      mockIsCacheShown = false;
      mockThreadListItems = [buildListItem('loaded')];
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => getHints().isSupportDisabled === false, 10, 300)).toBe(true);
      await pause(50);
      expect(ChatMock).not.toHaveBeenCalled();
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('keeps a Settings support request whose consent is read before the SDK is ready', async () => {
      setWallet();
      const runtimeGeneration = jest.spyOn(agentV2Updates, 'getLatestAgentV2RuntimeGeneration')
        .mockReturnValue(undefined);
      callApiMock.mockImplementation(((method: string) => Promise.resolve(
        method === 'getAgentV2Consent' ? undefined : true,
      )) as never);
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      TeactDOM.render(<AgentV2Chats isActive />, root);

      expect(await waitFor(() => mockShowError.mock.calls.length > 0, 10, 300)).toBe(false);
      expect(getGlobal().agentOpenRequest).toEqual({ isSupportRequest: true });
      runtimeGeneration.mockRestore();
    });

    it('reports a Settings support request whose consent fails to load', async () => {
      setWallet();
      const runtimeGeneration = jest.spyOn(agentV2Updates, 'getLatestAgentV2RuntimeGeneration')
        .mockReturnValue(1);
      callApiMock.mockImplementation(((method: string) => Promise.resolve(
        method === 'getAgentV2Consent' ? undefined : true,
      )) as never);
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      TeactDOM.render(<AgentV2Chats isActive />, root);

      expect(await waitFor(() => mockShowError.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(mockShowError).toHaveBeenCalledWith({ error: 'An error occurred' });
      expect(getGlobal().agentOpenRequest).toBeUndefined();
      runtimeGeneration.mockRestore();
    });

    it('loads the chats again for a Settings support request after an earlier failure', async () => {
      setWallet();
      mockThreadListItems = undefined;
      mockHasLoadFailed = true;
      mockRetry.mockImplementationOnce(() => {
        mockIsRetrying = true;
        mockThreadListUpdates.forEach((update) => update());
      });
      await mountChats();
      setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
      expect(await waitFor(() => mockRetry.mock.calls.length > 0, 10, 300)).toBe(true);
      await pause(50);
      expect(mockShowError).not.toHaveBeenCalled();
      expect(getGlobal().agentOpenRequest).toEqual({ isSupportRequest: true });

      mockIsRetrying = false;
      mockHasLoadFailed = false;
      mockThreadListItems = [buildListItem('loaded')];
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({ target: { kind: 'new' }, shouldRequestSupport: true });
      expect(mockRetry).toHaveBeenCalledTimes(1);
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('waits for the fresh chats behind cached ones and opens the one an operator has', async () => {
      setWallet();
      mockIsCacheShown = true;
      mockThreadListItems = [buildListItem('plain')];
      await mountChats();

      await openSheet();
      findSheetButton('$agent_support_confirm_action')!.click();
      await pause(50);
      expect(ChatMock).not.toHaveBeenCalled();

      const operatorItem = buildListItem('operator');
      operatorItem.thread.support = { state: 'operator' };
      mockIsCacheShown = false;
      mockThreadListItems = [buildListItem('plain'), operatorItem];
      mockThreadListUpdates.forEach((update) => update());
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: 'operator' });
      expect(ChatMock.mock.calls.at(-1)![0].shouldRequestSupport).toBeUndefined();
    });

    it('tells that the operator gets no addresses without a wallet', async () => {
      mockThreadListItems = [buildListItem('plain')];
      await mountChats();

      expect(await openSheet()).toBe('$agent_support_confirm_separate_chat_text_no_wallet Learn more');
    });

    it('offers nothing to send while the consent is being read', async () => {
      setWallet();
      callApiMock.mockImplementation(((method: string) => (
        method === 'getAgentV2Consent' ? new Promise(() => undefined) : Promise.resolve(true)
      )) as never);
      TeactDOM.render(<AgentV2Chats isActive />, root);
      expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'getAgentV2Consent'), 10, 300))
        .toBe(true);
      await pause(50);

      expect(jest.mocked(AgentHints).mock.calls.every(([props]) => props.isSupportDisabled !== false)).toBe(true);
      const sheet = SupportSheetMock.mock.calls.at(-1)![0];
      expect(sheet.canConfirm).toBe(false);
      sheet.onConfirm();
      await pause(50);
      expect(ConsentSheetMock.mock.calls.every(([props]) => !props.isOpen)).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();
    });

    it('folds the search field into a circle while the consent is being read', async () => {
      setWallet();
      callApiMock.mockImplementation(((method: string) => (
        method === 'getAgentV2Consent' ? new Promise(() => undefined) : Promise.resolve(true)
      )) as never);
      let look: string | undefined;
      function LookProbe() {
        look = useRequestedHomeToolbarLook();
        return undefined;
      }
      const probeRoot = document.createElement('div');
      document.body.append(probeRoot);
      TeactDOM.render(<LookProbe />, probeRoot);
      TeactDOM.render(<AgentV2Chats isActive />, root);
      expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'getAgentV2Consent'), 10, 300))
        .toBe(true);
      await pause(50);

      expect(look).toBe('circle');

      TeactDOM.render(undefined, probeRoot);
      probeRoot.remove();
    });

    describe('before consent', () => {
      beforeEach(() => {
        callApiMock.mockImplementation(((method: string) => Promise.resolve(method !== 'getAgentV2Consent')) as never);
      });

      async function call() {
        expect(getHints().isSupportDisabled).toBe(false);
        expect(await openSheet()).toBe('$agent_support_confirm_separate_chat_text_no_wallet Learn more');
        findSheetButton('$agent_support_confirm_action')!.click();
      }

      it('loads and shows the chats, and opens one with its history', async () => {
        mockThreadListItems = [buildListItem('plain')];
        await mountChats();

        expect(await waitFor(() => (
          jest.mocked(AgentThreadListItem).mock.calls.at(-1)?.[0].item.thread.id === 'plain'
        ), 10, 300)).toBe(true);
        expect(mockIsThreadListEnabled).toBe(true);
        jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect('plain');
        expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
          target: { kind: 'thread', threadId: 'plain' }, hasConsent: false,
        });
        await pause(50);
        expect(ConsentSheetMock.mock.calls.every(([props]) => !props.isOpen)).toBe(true);
      });

      it('tells that the operator gets no addresses, and calls one without asking for consent', async () => {
        setWallet();
        await mountChats();

        await call();
        expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({ target: { kind: 'new' }, shouldRequestSupport: true });
        expect(ConsentSheetMock.mock.calls.every(([props]) => !props.isOpen)).toBe(true);
      });

      it('calls the operator from Settings without asking for consent', async () => {
        setWallet();
        mockThreadListItems = [buildListItem('plain')];
        setGlobal({ ...getGlobal(), agentOpenRequest: { isSupportRequest: true } });
        await mountChats();

        expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({ target: { kind: 'new' }, shouldRequestSupport: true });
        expect(ConsentSheetMock.mock.calls.every(([props]) => !props.isOpen)).toBe(true);
      });

      it('waits for the fresh chats behind cached ones and opens the one an operator has', async () => {
        setWallet();
        mockIsCacheShown = true;
        mockThreadListItems = [buildListItem('plain')];
        await mountChats();

        await call();
        await pause(50);
        expect(ChatMock).not.toHaveBeenCalled();

        const operatorItem = buildListItem('operator');
        operatorItem.thread.support = { state: 'operator' };
        mockIsCacheShown = false;
        mockThreadListItems = [buildListItem('plain'), operatorItem];
        mockThreadListUpdates.forEach((update) => update());
        expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: 'operator' });
        expect(ChatMock.mock.calls.at(-1)![0].shouldRequestSupport).toBeUndefined();
        expect(ConsentSheetMock.mock.calls.every(([props]) => !props.isOpen)).toBe(true);
      });
    });
  });

  it('shows starter suggestions in an empty list without focusing the input', async () => {
    const props = {
      isActive: true, isAgentActive: true, hasMore: false, activityLangKeys: {},
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry: jest.fn(),
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => jest.mocked(AgentHints).mock.calls.at(-1)?.[0].isOpen === false, 10, 300)).toBe(true);
    expect(jest.mocked(AgentHints).mock.calls.at(-1)![0].isOpen).toBe(false);
    TeactDOM.render(<AgentThreadList {...props} items={[]} />, root);
    expect(await waitFor(() => jest.mocked(AgentHints).mock.calls.at(-1)?.[0].isOpen === true, 10, 300)).toBe(true);
    expect(jest.mocked(AgentHints).mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(root.textContent).not.toContain('Ask a question to start a new chat.');
  });

  it('shows the failure with Retry in place of the suggestions when the chats failed to load', async () => {
    const onRetry = jest.fn();
    const props = {
      isActive: true, isAgentActive: true, hasMore: false, activityLangKeys: {},
      hasLoadFailed: true,
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry,
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => Boolean(root.querySelector('[role="alert"]')), 10, 300)).toBe(true);

    expect(jest.mocked(AgentHints).mock.calls.at(-1)![0].isOpen).toBe(false);
    const failure = root.querySelector('[role="alert"]')!;
    expect(failure.textContent).toContain('$agent_chats_unavailable');
    failure.querySelector('button')!.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // An empty list that failed to refresh says so too, rather than offering suggestions
    TeactDOM.render(<AgentThreadList {...props} items={[]} />, root);
    expect(await waitFor(() => jest.mocked(AgentHints).mock.calls.at(-1)?.[0].isOpen === false, 10, 300)).toBe(true);
    expect(jest.mocked(AgentHints).mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();

    // Chats that load replace the failure
    TeactDOM.render(<AgentThreadList {...props} hasLoadFailed={false} items={[buildListItem('loaded')]} />, root);
    expect(await waitFor(() => (
      jest.mocked(AgentThreadListItem).mock.calls.at(-1)?.[0].item.thread.id === 'loaded'
    ), 10, 300)).toBe(true);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].item.thread.id).toBe('loaded');
  });

  it.each(['first', 'next'])('ends cached rows with Retry when the %s page fails', async (page) => {
    const onRetry = jest.fn();
    const props = {
      isActive: true, isAgentActive: true, items: [buildListItem('shown')], hasMore: true, activityLangKeys: {},
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry,
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    TeactDOM.render(
      <AgentThreadList {...props} hasLoadFailed={page === 'first'} hasPageLoadFailed={page === 'next'} />, root,
    );
    expect(await waitFor(() => Boolean(root.querySelector('[aria-label="Chats"] p')), 10, 300)).toBe(true);

    expect(root.querySelector('[role="alert"]')).toBeNull();
    const line = root.querySelector('[aria-label="Chats"] p')!;
    expect(line.textContent).toContain('$agent_chats_unavailable');
    line.querySelector('button')!.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => !root.querySelector('[aria-label="Chats"] p'), 10, 300)).toBe(true);
    expect(root.querySelector('[aria-label="Chats"] p')).toBeNull();
  });

  it.each(['stay', 'switch', 'unmount'] as const)('deletes an opening chat after it closes: %s', async (mode) => {
    await mountChats();
    InputBarMock.mock.calls.at(-1)![0].onInput('First question');
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'First question', 10, 300))
      .toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onSend();
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    const chatProps = ChatMock.mock.calls.at(-1)![0];
    const pendingThreadId = new Deferred<string | undefined>();
    const cancelPendingRequests = jest.fn(() => pendingThreadId.promise);
    chatProps.onDelete!(undefined, cancelPendingRequests);
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
    expect(confirmation.isOpen).toBe(true);
    confirmation.onConfirm();
    expect(cancelPendingRequests).toHaveBeenCalledTimes(1);
    if (mode === 'unmount') {
      await unmount();
      ChatMock.mockClear();
      await mountChats();
      expect(ChatMock).not.toHaveBeenCalled();
      await unmount();
    } else {
      confirmation.onCloseAnimationEnd();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(false);
    }
    expect(jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].isOpen).toBe(false);
    callApiMock.mockResolvedValue({ ok: true });
    expect(callApiMock).not.toHaveBeenCalledWith('deleteAgentV2Thread', expect.anything());
    if (mode === 'switch') {
      InputBarMock.mock.calls.at(-1)![0].onInput('Second question');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Second question', 10, 300))
        .toBe(true);
      InputBarMock.mock.calls.at(-1)![0].onSend();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'Second question', 10, 300))
        .toBe(true);
    }
    chatProps.onThreadResolved!(chatProps.chatKey!, 'new-thread');
    expect(callApiMock).not.toHaveBeenCalledWith('deleteAgentV2Thread', expect.anything());
    pendingThreadId.resolve('new-thread');
    expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'deleteAgentV2Thread'), 10, 300))
      .toBe(true);
    expect(callApiMock).toHaveBeenCalledWith('deleteAgentV2Thread', 'new-thread');
    if (mode === 'unmount') {
      await rafPromise();
      expect(ChatMock).not.toHaveBeenCalled();
      return;
    }
    expect(await waitFor(() => mockRemoveThread.mock.calls.length > 0, 10, 300)).toBe(true);
    await rafPromise();
    const currentChat = ChatMock.mock.calls.at(-1)![0];
    expect(currentChat.isActive).toBe(mode === 'switch');
    if (mode === 'switch') {
      expect(currentChat.chatKey).not.toBe(chatProps.chatKey);
      expect(currentChat.target).toEqual({ kind: 'new' });
      expect(currentChat.initialMessage).toBe('Second question');
    }
  });

  it('closes an opening chat whose creation failed or never started without a delete request or error', async () => {
    await mountChats();
    InputBarMock.mock.calls.at(-1)![0].onInput('Question');
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Question', 10, 300)).toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onSend();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    const chatProps = ChatMock.mock.calls.at(-1)![0];
    chatProps.onDelete!(undefined, () => Promise.resolve(undefined));
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
    confirmation.onConfirm();
    confirmation.onCloseAnimationEnd();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);

    expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(false);
    expect(jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(callApiMock).not.toHaveBeenCalledWith('deleteAgentV2Thread', expect.anything());
    expect(mockShowError).not.toHaveBeenCalled();
    await remountChats();
    expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(false);
  });

  it.each(['success', 'failure', 'rejection'] as const)(
    'hides a deleted row before returning from its chat after the confirmation closes: %s', async (outcome) => {
      const thread = {
        id: 'delete-thread', revision: 1, messageCount: 2,
        createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
      };
      mockThreadListItems = [{ thread }];
      jest.mocked(AgentThreadListItem).mockImplementation(({ item }) => <div data-agent-row-key={item.thread.id} />);
      await mountChats();
      jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(thread.id);
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      const chatProps = ChatMock.mock.calls.at(-1)![0];
      const cancelPendingRequests = jest.fn(() => Promise.resolve(thread.id));
      chatProps.onDelete!(thread, cancelPendingRequests);
      expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
        .toBe(true);
      const deletion = new Deferred<{ ok: true } | undefined>();
      callApiMock.mockImplementationOnce(() => {
        expect(cancelPendingRequests).toHaveBeenCalledTimes(1);
        return deletion.promise as never;
      });

      const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
      const rowSelector = `[data-agent-row-key="${thread.id}"]`;
      expect(root.querySelector(rowSelector)).not.toBeNull();
      confirmation.onConfirm(thread);
      expect(cancelPendingRequests).toHaveBeenCalledTimes(1);
      expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === false, 10, 300))
        .toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(true);

      if (outcome === 'success') {
        mockRemoveThread.mockImplementationOnce(() => {
          mockThreadListItems = [];
        });
        deletion.resolve({ ok: true });
        expect(await waitFor(() => mockRemoveThread.mock.calls.length === 1, 10, 300)).toBe(true);
        expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(true);
      } else if (outcome === 'failure') {
        deletion.resolve(undefined);
        await rafPromise();
        expect(mockShowError).not.toHaveBeenCalled();
      }

      confirmation.onCloseAnimationEnd();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);
      if (outcome !== 'failure') expect(root.querySelector(rowSelector)).toBeNull();

      if (outcome === 'rejection') deletion.reject(new Error('Offline'));

      expect(callApiMock.mock.calls.filter(([method]) => method === 'deleteAgentV2Thread')).toHaveLength(1);
      if (outcome === 'success') {
        expect(mockRemoveThread).toHaveBeenCalledWith(thread.id);
        expect(mockShowError).not.toHaveBeenCalled();
      } else {
        expect(await waitFor(() => Boolean(root.querySelector(rowSelector)), 10, 300)).toBe(true);
        expect(mockRemoveThread).not.toHaveBeenCalled();
        expect(await waitFor(() => mockShowError.mock.calls.length === 1, 10, 300)).toBe(true);
        expect(mockShowError).toHaveBeenCalledWith({ error: 'An error occurred' });
      }
      await rafPromise();
      expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(false);
    },
  );

  it.each([false, true])('clears the open chat and its session only on full sign-out (%s)', async (shouldReset) => {
    await mountChats();
    InputBarMock.mock.calls.at(-1)![0].onInput('First question');
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'First question', 10, 300))
      .toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onSend();
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const chatProps = ChatMock.mock.calls.at(-1)![0];
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.key === chatProps.chatKey
    ), 10, 300)).toBe(true);
    const session = { draft: 'Private draft', scrollAnchor: { indexFromEnd: 1, offset: 25 } };
    chatProps.session!.save(session);

    // Both layouts know the consent while they hand the screen over
    jest.mocked(useAgentLayoutSwitch).mock.calls[0][0]();
    getActions().afterSignOut(shouldReset ? { shouldReset: true } : undefined);
    await unmount();
    chatProps.session!.save(session);
    ChatMock.mockClear();
    callApiMock.mockClear();
    // Without a reset the open chat comes back and replaces the input bar
    if (shouldReset) InputBarMock.mockClear();
    await mountChats();

    if (shouldReset) {
      expect(ChatMock).not.toHaveBeenCalled();
      expect(callApiMock).toHaveBeenCalledWith('getAgentV2Consent');
      InputBarMock.mock.calls.at(-1)![0].onInput('Next question');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Next question', 10, 300))
        .toBe(true);
      InputBarMock.mock.calls.at(-1)![0].onSend();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'Next question', 10, 300))
        .toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].session!.initial).toBeUndefined();
    } else {
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].session!.initial).toEqual(session);
    }
  });

  it.each([false, true])('clears the list draft only on full sign-out (%s)', async (shouldReset) => {
    const props = {
      isActive: true, isAgentActive: true, items: [], hasMore: false, activityLangKeys: {},
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry: jest.fn(),
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => InputBarMock.mock.calls.length > 0, 10, 300)).toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onInput('Private list draft');
    expect(await waitFor(() => getAgentV2LocalState().draftOnMount === 'Private list draft', 10, 300)).toBe(true);
    await unmount();
    await getPromiseActions().afterSignOut(shouldReset ? { shouldReset: true } : undefined);
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => (
      InputBarMock.mock.calls.at(-1)?.[0].inputValue === (shouldReset ? '' : 'Private list draft')
    ), 10, 300)).toBe(true);

    expect(InputBarMock.mock.calls.at(-1)![0].inputValue).toBe(shouldReset ? '' : 'Private list draft');
  });

  it('keeps the list draft typed as the layouts switch while the save of an earlier draft is still due', async () => {
    const props = {
      isActive: true, isAgentActive: true, items: [], hasMore: false, activityLangKeys: {},
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry: jest.fn(),
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    let switchLayout: NoneToVoidFunction | undefined;
    // The app mounts the other layout's list in the same pass that runs the effects of the last render
    function LayoutHost() {
      const [isPortrait, setIsPortrait] = useState(false);
      switchLayout = () => setIsPortrait(true);
      return (
        <div>
          {!isPortrait && <AgentThreadList {...props} />}
          {isPortrait && <AgentThreadList {...props} />}
        </div>
      );
    }
    let hasTypedAgain = false;
    InputBarMock.mockImplementation(({ inputValue, onInput }) => {
      if (inputValue !== 'First' || hasTypedAgain) return <div />;
      hasTypedAgain = true;
      // Right after the render of the first input, before its effects run
      void Promise.resolve().then(() => {
        onInput('First + latest');
        jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
        switchLayout!();
      });
      return <div />;
    });
    TeactDOM.render(<LayoutHost />, root);
    expect(await waitFor(() => InputBarMock.mock.calls.length > 0, 10, 300)).toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onInput('First');

    expect(await waitFor(() => hasTypedAgain, 10, 300)).toBe(true);
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'First + latest', 10, 300))
      .toBe(true);
    expect(InputBarMock.mock.calls.at(-1)![0].inputValue).toBe('First + latest');
  });

  it('keeps the whole transcript being written into the list draft as the layouts switch', async () => {
    jest.mocked(useAgentLayoutSwitch).mockImplementation(
      jest.requireActual('../agent/hooks/useAgentLayoutSwitch').default,
    );
    const props = {
      isActive: true, isAgentActive: true, items: [], hasMore: false, activityLangKeys: {},
      onSelect: jest.fn(), onStartChat: jest.fn(),
      onRequestConsent: runAtOnce, onLoadMore: jest.fn(), onRetry: jest.fn(),
      onRename: jest.fn(), onTogglePin: jest.fn(), onDelete: jest.fn(),
    };
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => InputBarMock.mock.calls.length > 0, 10, 300)).toBe(true);
    await rafPromise();

    jest.mocked(useAgentV2Dictation).mock.lastCall![0].onTranscript('one two three');
    switchLayout();
    expect(getAgentV2LocalState().draftOnMount).toBe('one two three');

    await unmount();
    TeactDOM.render(<AgentThreadList {...props} />, root);
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'one two three', 10, 300))
      .toBe(true);
  });

  it.each(['news', 'digest', 'thread'] as const)('keeps a %s chat on its thread across layouts', async (kind) => {
    const thread = {
      id: 'switched-thread', revision: 1, messageCount: 2,
      createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    if (kind !== 'thread') {
      // Before consent a news discussion opens from the feed and resolves its thread there
      callApiMock.mockImplementation((...args) => Promise.resolve(args[0] !== 'getAgentV2Consent') as never);
      await mountNews();
      if (kind === 'news') {
        FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
          eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [],
        });
      } else {
        FeedMock.mock.calls.at(-1)![0].onViewChange('digests');
        expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === 'digests', 10, 300)).toBe(true);
        FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
      }
    } else {
      mockThreadListItems = [{ thread }];
      await mountChats();
      jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(thread.id);
    }
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const chatProps = ChatMock.mock.calls.at(-1)![0];
    chatProps.onThreadResolved!(chatProps.chatKey!, thread.id);
    const screen = kind === 'thread' ? 'agent' : 'news';
    expect(await waitFor(() => (
      getAgentV2LocalState().screens[screen].openChatOnMount?.threadId === thread.id
    ), 10, 300)).toBe(true);

    jest.mocked(useAgentLayoutSwitch).mock.calls.at(-1)![0]();
    await unmount();
    ChatMock.mockClear();
    await mountChats(kind !== 'thread');

    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const remountedProps = ChatMock.mock.calls.at(-1)![0];
    expect(remountedProps.chatKey).toBe(chatProps.chatKey);
    // A news discussion loads before consent, as it did before the switch, and shares in the language it opened in. A
    // digest discussion keeps the look of the feed's view it opened from.
    expect(remountedProps.target).toEqual(
      kind !== 'thread'
        ? {
          kind: 'thread',
          threadId: thread.id,
          isNews: true,
          ...(kind === 'news' && { newsLocale: 'en' }),
          ...(kind === 'digest' && { isFromDigestsView: true }),
        }
        : { kind: 'thread', threadId: thread.id },
    );
    expect(remountedProps.hasConsent).toBe(kind === 'thread');
  });

  it('opens a digest headline by event id in the feed locale before its page loads, then focuses it', async () => {
    mockFeedLocale = 'ru';
    callApiMock.mockResolvedValue(false);
    FeedMock.mockImplementation(() => (
      <div data-agent-news-digest-id="digest-1"><button type="button" data-agent-news-digest-headline="7" /></div>
    ));
    await mountNews();
    FeedMock.mock.calls.at(-1)![0].onOpenNewsDiscussion(7, 'digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
      target: { kind: 'news', news: { eventId: 7, locale: 'ru' } }, hasConsent: false,
    });
    expect(ChatMock.mock.calls.at(-1)![0].target).not.toHaveProperty('shouldDeferCreation');

    (document.activeElement as HTMLElement | null)?.blur();
    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(
      () => document.activeElement?.getAttribute('data-agent-news-digest-headline') === '7', 10, 300,
    )).toBe(true);
  });

  it.each(['all', 'digests'] as const)('opens headline threads with previews in the %s view', async (view) => {
    // The thread keeps the feed's language, apart from the app's, which its shared links name
    mockFeedLocale = 'ru';
    const newsItem = {
      eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [],
      discussion: { threadId: 'news-thread' },
    };
    mockFeedItems = [
      { ...newsItem, kind: 'news' },
      { kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] },
    ];
    mockThreadListItems = [{ thread: {
      ...buildListItem('news-thread').thread, messageCount: 1,
      news: { eventId: newsItem.eventId, headline: newsItem.headline, publishedAt: newsItem.deliveredAt },
    } }];
    await mountNews();
    // The visit starts on all news, and the view picked on it goes on
    FeedMock.mock.calls.at(-1)![0].onViewChange(view);
    expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].view === view, 10, 300)).toBe(true);
    expect(FeedMock.mock.calls.at(-1)![0].items?.map((entry) => entry.kind))
      .toEqual(view === 'digests' ? ['digest'] : ['news', 'digest']);
    FeedMock.mock.calls.at(-1)![0].onOpenNewsDiscussion(7, 'digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    const expectedTarget = {
      kind: 'thread', threadId: 'news-thread', isNews: true, newsLocale: 'ru',
      preview: {
        eventId: 7, headline: 'News', body: 'Body', sources: [], excerpt: 'Body', publishedAt: TIMESTAMP,
      },
    };
    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual(expectedTarget);

    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'digest', 10, 300)).toBe(true);
    // The digest's post takes the look of the view its discussion opened from
    const digestTarget = ChatMock.mock.calls.at(-1)![0].target;
    expect(digestTarget?.kind === 'digest' && digestTarget.isFromDigestsView).toBe(view === 'digests' || undefined);
    ChatMock.mock.calls.at(-1)![0].onOpenDigestNews!(7, 'digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'thread', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual(expectedTarget);
  });

  it.each(['news', 'digest'].flatMap((kind) => [
    { kind, threadId: undefined, isListed: false },
    { kind, threadId: 'news-thread', isListed: true },
    { kind, threadId: 'news-thread', isListed: false },
  ]))('defers only a feed item without a discussion: %o', async ({ kind, threadId, isListed }) => {
    const discussionNaming = { title: 'Discuss TON news', icon: '💎', followups: ['What does this mean?'] };
    const discussionFollowups = ['What changed in the TON network?'];
    const discussion = threadId ? { discussion: { threadId } } : undefined;
    const item = {
      eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [], discussionNaming, ...discussion,
    };
    if (kind === 'digest') {
      mockFeedItems = [{
        kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1,
        top: [{ eventId: 7, headline: 'News' }], discussionFollowups, ...discussion,
      }];
    }
    if (threadId && isListed) mockThreadListItems = [buildListItem(threadId)];
    await mountNews();
    if (kind === 'digest') FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    else FeedMock.mock.calls.at(-1)![0].onOpenDiscussion(item);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    await rafPromise();

    const chatProps = ChatMock.mock.calls.at(-1)![0];
    expect(chatProps.target).toMatchObject(threadId && isListed
      ? { kind: 'thread', threadId, isNews: true }
      : kind === 'digest'
        ? { kind: 'digest', digest: { id: 'digest-1' } }
        : { kind: 'news', news: { eventId: 7, locale: 'en' } });
    if (threadId) {
      expect(chatProps.target).not.toHaveProperty('shouldDeferCreation');
      return;
    }
    expect(chatProps.target).toMatchObject(kind === 'digest'
      ? { shouldDeferCreation: true, discussionFollowups }
      : { shouldDeferCreation: true, discussionNaming });
    if (kind === 'digest') expect(chatProps.target).not.toHaveProperty('discussionNaming');
    chatProps.onBack!();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);
    await rafPromise();
    chatProps.onThreadResolved!(chatProps.chatKey!, 'created-news-thread', chatProps.target);
    const markMock = kind === 'digest' ? mockMarkDigestDiscussion : mockMarkDiscussion;
    expect(await waitFor(() => markMock.mock.calls.length === 1, 10, 300)).toBe(true);
    expect(markMock).toHaveBeenCalledWith(kind === 'digest' ? 'digest-1' : 7, { threadId: 'created-news-thread' });
    chatProps.onAnswerChange!('created-news-thread', '$agent_activity_analyzing');
    expect(await waitFor(() => (
      FeedMock.mock.calls.at(-1)![0].continuedThreadIds!.has('created-news-thread')
    ), 10, 300)).toBe(true);
  });

  it.each(['news', 'digest'] as const)('shows the first question of a %s discussion reopened before its thread', async (
    kind,
  ) => {
    const item = { eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [] };
    mockFeedItems = kind === 'digest'
      ? [{ kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] }]
      : [{ kind: 'news', ...item }];
    const thread = {
      ...buildListItem('created-thread').thread,
      ...(kind === 'digest'
        ? { digest: { id: 'digest-1', windowEnd: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] } }
        : { news: { eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [] } }),
    };
    const creation = new Deferred<void>();
    const run = new Deferred<AgentV2RunResult>();
    callApiMock.mockImplementation(((method: string) => {
      switch (method) {
        case 'getAgentV2Consent': return Promise.resolve(true);
        case 'createAgentV2Thread':
          return creation.promise.then(() => ({ ok: true, value: { protocolVersion: 4, thread, created: true } }));
        case 'getAgentV2Messages': return Promise.resolve({ ok: true, value: { thread, messages: [] } });
        case 'updateAgentV2HostContext':
          return Promise.resolve({ ok: true, value: { authorityChanged: false, generation: 1 } });
        case 'startAgentV2Run': return run.promise;
        default: return Promise.resolve(undefined);
      }
    }) as never);
    let messages: UseAgentV2MessagesResult | undefined;
    ChatMock.mockImplementation(({ isActive, target }) => (isActive ? <ChatHarness target={target} /> : undefined));
    function ChatHarness({ target }: { target?: AgentV2ChatTarget }) {
      messages = useAgentV2Messages({ isActive: true, target, lang: useLang() });
      return undefined;
    }
    function openDiscussion() {
      if (kind === 'digest') FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
      else FeedMock.mock.calls.at(-1)![0].onOpenDiscussion(item);
    }
    function getCreationCount() {
      return callApiMock.mock.calls.filter(([method]) => method === 'createAgentV2Thread').length;
    }

    await mountNews();
    openDiscussion();
    expect(await waitFor(() => messages?.isSendDisabled === false, 10, 300)).toBe(true);
    const firstTarget = ChatMock.mock.calls.at(-1)![0].target;
    expect(firstTarget).toMatchObject({ shouldDeferCreation: true });
    messages!.sendMessage('Question before the thread');
    expect(await waitFor(() => messages?.hasPendingQuestion === true && getCreationCount() === 1, 10, 300))
      .toBe(true);

    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);
    await rafPromise();
    messages = undefined;
    openDiscussion();
    expect(await waitFor(() => messages?.isConsentKnown === true, 10, 300)).toBe(true);
    await pause(50);
    expect(ChatMock.mock.calls.at(-1)![0].target).not.toBe(firstTarget);
    expect(messages!.messages.filter(({ isOutgoing }) => isOutgoing)).toEqual([
      expect.objectContaining({ text: 'Question before the thread' }),
    ]);
    expect(messages!.isSendDisabled).toBe(true);
    expect(getCreationCount()).toBe(1);

    creation.resolve();
    expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'startAgentV2Run'), 10, 300))
      .toBe(true);
    await pause(50);
    const sends = callApiMock.mock.calls.filter(([method]) => method === 'startAgentV2Run');
    expect(sends).toHaveLength(1);
    expect(sends[0][1]).toMatchObject({
      threadId: 'created-thread', input: { kind: 'append', text: 'Question before the thread' },
    });
    expect(getCreationCount()).toBe(1);
    run.resolve({ clientRunId: 'opening-run', state: 'completed' });
  });

  it.each(['news', 'digest'] as const)('sends the question of a %s discussion reopened as its thread comes', async (
    kind,
  ) => {
    const item = { eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [] };
    mockFeedItems = kind === 'digest'
      ? [{ kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] }]
      : [{ kind: 'news', ...item }];
    // The feed marks the discussion as its thread is created
    function markDiscussion(threadId: string) {
      mockFeedItems = mockFeedItems.map((entry) => ({ ...entry, discussion: { threadId } }));
      mockThreadListUpdates.forEach((update) => update());
    }
    mockMarkDiscussion.mockImplementation((_, { threadId }) => markDiscussion(threadId));
    mockMarkDigestDiscussion.mockImplementation((_, { threadId }) => markDiscussion(threadId));
    const thread = {
      ...buildListItem('created-thread').thread,
      ...(kind === 'digest'
        ? { digest: { id: 'digest-1', windowEnd: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] } }
        : { news: { eventId: 7, deliveredAt: TIMESTAMP, headline: 'News', body: 'Body', sources: [] } }),
    };
    const creation = new Deferred<void>();
    const senderHistory = new Deferred<void>();
    const run = new Deferred<AgentV2RunResult>();
    let historyReads = 0;
    callApiMock.mockImplementation(((method: string) => {
      switch (method) {
        case 'getAgentV2Consent': return Promise.resolve(true);
        case 'createAgentV2Thread':
          return creation.promise.then(() => ({ ok: true, value: { protocolVersion: 4, thread, created: true } }));
        case 'getAgentV2Messages': {
          const history = { ok: true, value: { thread, messages: [] } };
          return ++historyReads === 1 ? senderHistory.promise.then(() => history) : Promise.resolve(history);
        }
        case 'updateAgentV2HostContext':
          return Promise.resolve({ ok: true, value: { authorityChanged: false, generation: 1 } });
        case 'startAgentV2Run': return run.promise;
        default: return Promise.resolve(undefined);
      }
    }) as never);
    let messages: UseAgentV2MessagesResult | undefined;
    ChatMock.mockImplementation(({ isActive, target, chatKey, onThreadResolved }) => (isActive ? (
      <ChatHarness target={target} onThreadResolved={(threadId) => onThreadResolved?.(chatKey!, threadId, target)} />
    ) : undefined));
    function ChatHarness({ target, onThreadResolved }: {
      target?: AgentV2ChatTarget; onThreadResolved: (threadId: string) => void;
    }) {
      messages = useAgentV2Messages({ isActive: true, target, lang: useLang(), onThreadResolved });
      return undefined;
    }
    function openDiscussion() {
      const entry = mockFeedItems[0];
      if (entry.kind === 'digest') FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion(entry.id);
      else FeedMock.mock.calls.at(-1)![0].onOpenDiscussion(entry);
    }
    function getCreationCount() {
      return callApiMock.mock.calls.filter(([method]) => method === 'createAgentV2Thread').length;
    }

    await mountNews();
    openDiscussion();
    expect(await waitFor(() => messages?.isSendDisabled === false, 10, 300)).toBe(true);
    messages!.sendMessage('Question before the history');
    expect(await waitFor(() => messages?.hasPendingQuestion === true && getCreationCount() === 1, 10, 300))
      .toBe(true);
    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === false, 10, 300)).toBe(true);
    await rafPromise();

    messages = undefined;
    creation.resolve();
    expect(await waitFor(() => historyReads === 1 && Boolean(mockFeedItems[0].discussion), 10, 300)).toBe(true);
    await rafPromise();
    openDiscussion();
    expect(await waitFor(() => messages?.isConsentKnown === true, 10, 300)).toBe(true);
    await pause(50);
    expect(ChatMock.mock.calls.at(-1)![0].target).not.toHaveProperty('shouldDeferCreation');
    expect(messages!.messages.filter(({ isOutgoing }) => isOutgoing)).toEqual([
      expect.objectContaining({ text: 'Question before the history' }),
    ]);
    expect(getCreationCount()).toBe(1);
    expect(callApiMock).not.toHaveBeenCalledWith('startAgentV2Run', expect.anything());

    senderHistory.resolve();
    expect(await waitFor(() => callApiMock.mock.calls.some(([method]) => method === 'startAgentV2Run'), 10, 300))
      .toBe(true);
    await pause(50);
    const sends = callApiMock.mock.calls.filter(([method]) => method === 'startAgentV2Run');
    expect(sends).toHaveLength(1);
    expect(sends[0][1]).toMatchObject({
      threadId: 'created-thread', input: { kind: 'append', text: 'Question before the history' },
    });
    expect(getCreationCount()).toBe(1);
    run.resolve({ clientRunId: 'opening-run', state: 'completed' });
  });

  it.each([
    { threadId: undefined, isListed: false, isContinued: false },
    { threadId: 'digest-thread', isListed: true, isContinued: false },
    { threadId: 'digest-thread', isListed: false, isContinued: false },
    { threadId: 'digest-thread', isListed: true, isContinued: true },
  ])('opens a digest by id or its existing discussion: %o', async ({ threadId, isListed, isContinued }) => {
    const digestPreview = {
      id: 'digest-1', windowEnd: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }],
    };
    mockFeedItems = [{
      kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1,
      top: [{ eventId: 7, headline: 'News' }], ...(threadId && { discussion: { threadId } }),
    }];
    if (threadId && isListed) {
      mockThreadListItems = [{ thread: {
        id: threadId, revision: 1, messageCount: isContinued ? 3 : 1, digest: digestPreview,
        createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
      } }];
    }
    callApiMock.mockResolvedValue(isListed);
    await mountNews();
    FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
      target: threadId && isListed
        ? { kind: 'thread', threadId, isNews: true } : { kind: 'digest', digest: { id: 'digest-1' } },
      hasConsent: isListed,
    });
    expect(ChatMock.mock.calls.at(-1)![0].target).toHaveProperty(
      'digestPreview', isContinued ? undefined : digestPreview,
    );
  });

  it('opens one chat for repeated taps on a digest\'s Discuss and headlines while its chat opens', async () => {
    mockFeedItems = [{
      kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }],
    }];
    callApiMock.mockResolvedValue(false);
    await mountNews();
    const feedProps = FeedMock.mock.calls.at(-1)![0];

    feedProps.onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const { chatKey } = ChatMock.mock.calls.at(-1)![0];
    feedProps.onOpenDigestDiscussion('digest-1');
    feedProps.onOpenNewsDiscussion(7, 'digest-1');
    await rafPromise();
    await rafPromise();

    expect(new Set(ChatMock.mock.calls.map(([props]) => props.chatKey))).toEqual(new Set([chatKey]));
    // The chat shows the digest's post from the feed's copy of it until its thread comes
    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({
      kind: 'digest',
      digest: { id: 'digest-1' },
      digestPreview: {
        id: 'digest-1', windowEnd: '2026-10-21T12:00:00.000Z', total: 1, top: [{ eventId: 7, headline: 'News' }],
      },
      shouldDeferCreation: true,
    });
  });

  it('opens a headline from the digest preview before its thread resolves', async () => {
    const creation = new Deferred<undefined>();
    const { AgentV2Classic: Classic } = jest.requireActual<typeof import('./AgentV2Classic')>('./AgentV2Classic');
    const shellSpy = jest.spyOn(AgentConversationShellModule, 'default').mockImplementation(({ conversation }) => (
      <div>
        {conversation.messages.map((message) => conversation.renderMessage(message, {
          shouldAnimateTextStreaming: false,
          isJustAdded: false,
          onEditMessage: jest.fn(),
          onTextRevealProgress: jest.fn(),
          onRequestLiveTail: jest.fn(),
        }))}
      </div>
    ));
    ChatMock.mockImplementation((props) => props.isActive ? <Classic {...props} animationLevel={0} /> : undefined);
    callApiMock.mockImplementation(((method: string) => {
      if (method === 'createAgentV2Thread') return creation.promise;
      return Promise.resolve(method === 'getAgentV2Consent' ? true : undefined);
    }) as never);
    mockFeedItems = [{
      kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }],
    }];
    try {
      await mountNews();
      FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
      expect(await waitFor(() => Boolean(root.querySelector('[data-agent-news-digest-headline="7"]')), 10, 300))
        .toBe(true);
      await pause(50);
      expect(callApiMock).not.toHaveBeenCalledWith('createAgentV2Thread', expect.anything());
      expect(getAgentV2LocalState().screens.agent.openChatOnMount?.threadId).toBeUndefined();

      root.querySelector<HTMLButtonElement>('[data-agent-news-digest-headline="7"]')!.click();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)![0].target?.kind === 'news', 10, 300)).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].target).toMatchObject({
        kind: 'news', news: { eventId: 7, locale: 'en' },
      });
    } finally {
      await unmount();
      shellSpy.mockRestore();
    }
  });

  it.each(['back', 'remount', 'delete and remount'] as const)('returns to the digest discussion: %s', async (mode) => {
    mockFeedLocale = 'ru';
    mockFeedItems = [{
      kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }],
    }];
    callApiMock.mockResolvedValue(false);
    ChatMock.mockImplementation(({ target }) => (
      target?.kind === 'digest' ? <button type="button" data-agent-news-digest-headline="7" /> : undefined
    ));
    await mountNews();
    FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const digestChat = ChatMock.mock.calls.at(-1)![0];

    digestChat.onOpenDigestNews!(7, 'digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)![0].target?.kind === 'news', 10, 300)).toBe(true);
    const newsChat = ChatMock.mock.calls.at(-1)![0];
    expect(newsChat.target).toMatchObject({ kind: 'news', news: { eventId: 7, locale: 'ru' } });
    // The digest's discussion stays under it
    expect(ChatMock.mock.calls.slice(-2).some(([props]) => props.chatKey === digestChat.chatKey)).toBe(true);

    if (mode !== 'back') {
      expect(await waitFor(() => (
        getAgentV2LocalState().screens.news.openChatOnMount?.key === newsChat.chatKey
        && getAgentV2LocalState().screens.news.openParentChatOnMount?.key === digestChat.chatKey
      ), 10, 300)).toBe(true);
      if (mode === 'delete and remount') {
        newsChat.onDelete!(undefined, () => Promise.resolve(undefined));
        expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
          .toBe(true);
        jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].onConfirm();
      }
      await unmount();
      ChatMock.mockClear();
      await mountNews();
      if (mode === 'delete and remount') {
        const activeDigest = ChatMock.mock.calls.filter(([props]) => props.isActive).at(-1)?.[0];
        expect(activeDigest?.chatKey).toBe(digestChat.chatKey);
        expect(getAgentV2LocalState().screens.news.openParentChatOnMount).toBeUndefined();
        activeDigest!.onBack!();
        expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
        return;
      }
      expect(await waitFor(() => (
        ChatMock.mock.calls.some(([props]) => props.isActive && props.chatKey === newsChat.chatKey)
      ), 10, 300)).toBe(true);
      expect(getAgentV2LocalState().screens.news.openParentChatOnMount?.key).toBe(digestChat.chatKey);
    }
    (document.activeElement as HTMLElement | null)?.blur();
    const activeNewsChat = ChatMock.mock.calls.filter(([props]) => props.isActive).at(-1)![0];
    activeNewsChat.onBack!();
    expect(await waitFor(
      () => document.activeElement?.getAttribute('data-agent-news-digest-headline') === '7', 10, 300,
    )).toBe(true);
    const lastChats = ChatMock.mock.calls.slice(-2).map(([props]) => props);
    expect(lastChats.find(({ chatKey }) => chatKey === digestChat.chatKey)!.isActive).toBe(true);
    expect(lastChats.find(({ chatKey }) => chatKey === newsChat.chatKey)?.isActive).not.toBe(true);
    expect(FeedMock.mock.calls.at(-1)![0].isActive).toBe(false);
    lastChats.find(({ chatKey }) => chatKey === digestChat.chatKey)!.onOpenDigestNews!(7, 'digest-1');
    expect(await waitFor(() => (
      ChatMock.mock.calls.some(([props]) => props.isActive && props.chatKey! > newsChat.chatKey!)
    ), 10, 300)).toBe(true);
  });

  it('opens a headline of the digest\'s post in the app\'s language before the feed has loaded', async () => {
    mockFeedLocale = undefined;
    mockFeedItems = [{
      kind: 'digest', id: 'digest-1', deliveredAt: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }],
    }];
    callApiMock.mockResolvedValue(false);
    await mountNews();
    FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);

    ChatMock.mock.calls.at(-1)![0].onOpenDigestNews!(7, 'digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)![0].target?.kind === 'news', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toMatchObject({ kind: 'news', news: { eventId: 7, locale: 'en' } });
  });

  it('opens the discussion a news link asks for as News shows, in place of a discussion, over the feed', async () => {
    mockFeedLocale = undefined;
    setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId: 7 } });
    await mountChats();
    // The Agent leaves the request to News
    await pause(50);
    expect(getGlobal().agentNewsDiscussionRequest).toEqual({ eventId: 7 });
    await unmount();
    await mountNews();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'news', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toMatchObject({ kind: 'news', news: { eventId: 7, locale: 'en' } });
    expect(getGlobal().agentNewsDiscussionRequest).toBeUndefined();
    const linkedChat = ChatMock.mock.calls.at(-1)![0];
    expect(linkedChat.session?.scrollToStartRequest).toBe(1);
    setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId: 7 } });
    expect(await waitFor(() => (
      ChatMock.mock.calls.at(-1)?.[0].session?.scrollToStartRequest === 2
    ), 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].chatKey).toBe(linkedChat.chatKey);

    setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId: 8 } });
    expect(await waitFor(() => {
      const target = ChatMock.mock.calls.at(-1)![0].target;
      return target?.kind === 'news' && target.news.eventId === 8;
    }, 10, 300)).toBe(true);
    expect(getGlobal().agentNewsDiscussionRequest).toBeUndefined();

    // The feed shows its news in its own language, apart from the app's, and a link opens a discussion over it in that
    // language
    mockFeedLocale = 'ru';
    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    expect(FeedMock.mock.calls.at(-1)![0].locale).toBe('ru');
    const feedRenderCount = FeedMock.mock.calls.length;
    setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId: 9 } });
    expect(await waitFor(() => {
      const target = ChatMock.mock.calls.at(-1)![0].target;
      return target?.kind === 'news' && target.news.eventId === 9;
    }, 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toMatchObject({ news: { eventId: 9, locale: 'ru' } });
    // The feed stays under the discussion
    expect(FeedMock.mock.calls.slice(feedRenderCount).some(([props]) => !props.isActive)).toBe(true);
  });

  it('clears an open discussion over the feed on full sign-out', async () => {
    await mountNews();
    FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    expect(await waitFor(() => Boolean(getAgentV2LocalState().screens.news.openChatOnMount), 10, 300)).toBe(true);
    getActions().afterSignOut({ shouldReset: true });
    await unmount();
    ChatMock.mockClear();
    await mountNews();
    await pause(50);
    expect(ChatMock).not.toHaveBeenCalled();
  });

  it('gives the focus back to the post of the news whose discussion the user leaves', async () => {
    FeedMock.mockImplementation(() => (
      <div data-agent-news-event-id="7"><button type="button" data-agent-news-discuss /></div>
    ));
    await mountNews();

    FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
      eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
    });
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur();
    ChatMock.mock.calls.at(-1)![0].onBack!();
    expect(await waitFor(() => Boolean(document.activeElement?.hasAttribute('data-agent-news-discuss')), 10, 300))
      .toBe(true);
  });

  it('refreshes the list after a failed pin is rolled back', async () => {
    const thread = {
      id: 'pin-thread', revision: 1, messageCount: 2,
      createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    mockThreadListItems = [{ thread }];
    await mountChats();
    const pendingUpdate = new Deferred<undefined>();
    callApiMock.mockReturnValueOnce(pendingUpdate.promise);
    jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onTogglePin(thread);
    expect(mockSetThreadPinned).toHaveBeenCalledWith(thread.id, true);
    expect(mockScheduleRefresh).not.toHaveBeenCalled();

    pendingUpdate.resolve(undefined);
    expect(await waitFor(() => mockScheduleRefresh.mock.calls.length === 1, 10, 100)).toBe(true);
    expect(mockSetThreadPinned).toHaveBeenLastCalledWith(thread.id, false);
    expect(mockSetThreadPinned.mock.invocationCallOrder.at(-1)!)
      .toBeLessThan(mockScheduleRefresh.mock.invocationCallOrder[0]);
  });

  describe('a chat deleted on the other screen', () => {
    const NEWS_ITEM = {
      eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
    };
    const thread = {
      ...buildListItem('news-thread').thread,
      news: { eventId: NEWS_ITEM.eventId, headline: NEWS_ITEM.headline, publishedAt: TIMESTAMP },
    };
    let otherRoot: HTMLDivElement;

    beforeEach(() => {
      mockThreadListItems = [{ thread }];
      jest.mocked(AgentThreadListItem).mockImplementation(({ item }) => <div data-agent-row-key={item.thread.id} />);
      mockDeletionAnswer(Promise.resolve({ ok: true }));
      otherRoot = document.createElement('div');
      document.body.appendChild(otherRoot);
    });

    afterEach(() => {
      TeactDOM.render(undefined, otherRoot);
      otherRoot.remove();
    });

    function renderOther(isActive: boolean, isNewsTab: boolean) {
      TeactDOM.render(<AgentV2Chats isActive={isActive} isNewsTab={isNewsTab} />, otherRoot);
    }

    function mockDeletionAnswer(answer: Promise<{ ok: true } | undefined>) {
      callApiMock.mockImplementation(((method: string) => (
        method === 'deleteAgentV2Thread' ? answer : Promise.resolve(true)
      )) as never);
    }

    async function signOut() {
      const signedOutState = getAgentV2LocalState();
      getActions().afterSignOut({ shouldReset: true });
      expect(await waitFor(() => getAgentV2LocalState() !== signedOutState, 10, 300)).toBe(true);
    }

    // Opens the news's discussion on News mounted in the other root: resolved to its thread, still resolving it by its
    // news as News's list lacks it, or one that creates its thread with its first question
    async function openNewsDiscussion(isResolved: boolean, isDeferred = false) {
      if (!isResolved && !isDeferred) mockThreadListItems = [];
      renderOther(true, true);
      expect(await waitFor(() => FeedMock.mock.calls.length > 0, 10, 300)).toBe(true);
      FeedMock.mock.calls.at(-1)![0].onOpenDiscussion(
        isDeferred ? NEWS_ITEM : { ...NEWS_ITEM, discussion: { threadId: thread.id } },
      );
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      mockThreadListItems = [{ thread }];
      const newsChat = ChatMock.mock.calls.at(-1)![0];
      if (isResolved && newsChat.target?.kind !== 'thread') newsChat.onThreadResolved!(newsChat.chatKey!, thread.id);
      expect(await waitFor(() => {
        const saved = getAgentV2LocalState().screens.news.openChatOnMount;
        return isResolved ? saved?.threadId === thread.id : saved?.target.kind === 'news';
      }, 10, 300)).toBe(true);
    }

    async function deleteInAgentList() {
      // News, when mounted, drops the chat's row from its list too
      const removalCount = otherRoot.hasChildNodes() ? 2 : 1;
      await confirmDeletionInAgentList();
      expect(await waitFor(() => mockRemoveThread.mock.calls.length === removalCount, 10, 300)).toBe(true);
      expect(mockRemoveThread.mock.calls).toEqual(Array.from({ length: removalCount }, () => [thread.id]));
      await unmount();
    }

    async function confirmDeletionInAgentList() {
      await mountChats();
      const ItemMock = jest.mocked(AgentThreadListItem);
      expect(await waitFor(() => ItemMock.mock.calls.length > 0, 10, 300)).toBe(true);
      ItemMock.mock.calls.at(-1)![0].onDelete(thread);
      expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
        .toBe(true);
      jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].onConfirm(thread);
    }

    async function expectNewsFeed() {
      ChatMock.mockClear();
      FeedMock.mockClear();
      renderOther(true, true);
      // News shows its feed, with the news, and the deleted discussion nowhere
      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      await pause(20);
      expect(ChatMock.mock.calls.some(([props]) => props.isActive)).toBe(false);
      expect(getAgentV2LocalState().screens.news.openChatOnMount).toBeUndefined();
    }

    it.each([
      ['remounted', true], ['mounted', true], ['remounted', false], ['mounted', false],
    ] as const)('returns News to its feed as its discussion is deleted in the Agent\'s list: %s, resolved=%s', async (
      mode, isResolved,
    ) => {
      await openNewsDiscussion(isResolved);
      // The user goes to the Agent through the bottom bar, the discussion still open on News
      if (mode === 'remounted') TeactDOM.render(undefined, otherRoot);
      else renderOther(false, true);
      await pause(20);

      await deleteInAgentList();
      if (mode === 'mounted') {
        // The hidden screen drops the discussion at once, as it can't play the motion to it
        await pause(20);
        expect(otherRoot.querySelector('[data-agent-chat-key]')).toBeNull();
      }
      await expectNewsFeed();
    });

    it.each([
      ['remounted', true], ['mounted', true], ['remounted', false], ['mounted', false],
    ] as const)('counts News as left on its feed as its discussion is deleted: %s, after a long while=%s', async (
      mode, isLongAway,
    ) => {
      await openNewsDiscussion(true);
      const visit = getAgentV2LocalState().screens.news.newsVisit;
      expect(visit).toBeDefined();
      if (mode === 'remounted') TeactDOM.render(undefined, otherRoot);
      else renderOther(false, true);
      await pause(20);
      await deleteInAgentList();

      if (isLongAway) await mountAfterLongAway(() => renderOther(true, true));
      else renderOther(true, true);
      await pause(20);
      // The feed comes back as a new visit after a long while away, as it would have had the user left it
      expect(getAgentV2LocalState().screens.news.newsVisit === visit).toBe(!isLongAway);
    });

    it('counts News as left on its feed as its discussion, left open, finds its thread gone', async () => {
      await openNewsDiscussion(true);
      const visit = getAgentV2LocalState().screens.news.newsVisit;
      renderOther(false, true);
      await pause(20);
      // The hidden discussion loads again as the app comes back, and its thread was deleted on another device
      ChatMock.mock.calls.at(-1)![0].onThreadNotFound!();
      await pause(20);

      await mountAfterLongAway(() => renderOther(true, true));
      expect(FeedMock.mock.calls.at(-1)![0].isActive).toBe(true);
      expect(getAgentV2LocalState().screens.news.newsVisit).not.toBe(visit);
    });

    it('keeps News on its feed as a swipe back from a discussion deleted in the Agent is cancelled', async () => {
      const touchEnv = jest.replaceProperty(windowEnvironment, 'IS_TOUCH_ENV', true);
      try {
        await openNewsDiscussion(true);
        const SwipeMock = jest.mocked(captureControlledSwipe);
        expect(await waitFor(() => SwipeMock.mock.calls.length > 0, 10, 300)).toBe(true);
        const swipe = SwipeMock.mock.calls.at(-1)![1];
        swipe.onSwipeRightStart!();
        expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);

        // The deletion lands while the user's finger still holds the discussion half way back
        await deleteInAgentList();
        const chatRenderCount = ChatMock.mock.calls.length;
        const feedRenderCount = FeedMock.mock.calls.length;
        swipe.onCancel();
        // The discussion comes back for the stack to settle the swipe, and leaves for the feed right after
        expect(await waitFor(() => (
          ChatMock.mock.calls.slice(chatRenderCount).some(([props]) => props.isActive)
        ), 10, 300)).toBe(true);
        expect(await waitFor(() => (
          FeedMock.mock.calls.length > feedRenderCount && FeedMock.mock.calls.at(-1)![0].isActive
        ), 10, 300)).toBe(true);
        await pause(20);
        expect(FeedMock.mock.calls.at(-1)![0].isActive).toBe(true);
        expect(getAgentV2LocalState().screens.news.openChatOnMount).toBeUndefined();
      } finally {
        touchEnv.restore();
      }
    });

    it.each([true, false])('returns News to its feed as its discussion is deleted while it mounts: resolved=%s', async (
      isResolved,
    ) => {
      await openNewsDiscussion(isResolved);
      TeactDOM.render(undefined, otherRoot);
      await pause(20);
      ChatMock.mockClear();
      FeedMock.mockClear();
      renderOther(true, true);
      // The deletion lands after News took its saved discussion and before it listens
      announceAgentV2ThreadDeletion({ id: thread.id, newsEventId: NEWS_ITEM.eventId }, 'agent');

      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      await pause(20);
      expect(ChatMock.mock.calls.at(-1)?.[0].isActive).toBeFalsy();
      expect(getAgentV2LocalState().screens.news.openChatOnMount).toBeUndefined();
    });

    it('returns News to its feed as a headline\'s discussion and its digest\'s are deleted in one frame', async () => {
      mockFeedItems = [{
        kind: 'digest',
        id: 'digest-1',
        deliveredAt: TIMESTAMP,
        total: 1,
        top: [{ eventId: NEWS_ITEM.eventId, headline: NEWS_ITEM.headline }],
      }];
      await mountNews();
      FeedMock.mock.calls.at(-1)![0].onOpenDigestDiscussion('digest-1');
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      const digestChat = ChatMock.mock.calls.at(-1)![0];
      digestChat.onThreadResolved!(digestChat.chatKey!, 'digest-thread');
      expect(await waitFor(() => (
        getAgentV2LocalState().screens.news.openChatOnMount?.threadId === 'digest-thread'
      ), 10, 300)).toBe(true);
      digestChat.onOpenDigestNews!(NEWS_ITEM.eventId, 'digest-1');
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'news', 10, 300)).toBe(true);
      const newsChat = ChatMock.mock.calls.at(-1)![0];
      newsChat.onThreadResolved!(newsChat.chatKey!, thread.id);
      expect(await waitFor(() => (
        getAgentV2LocalState().screens.news.openChatOnMount?.threadId === thread.id
        && getAgentV2LocalState().screens.news.openParentChatOnMount?.threadId === 'digest-thread'
      ), 10, 300)).toBe(true);

      announceAgentV2ThreadDeletion({ id: thread.id, newsEventId: NEWS_ITEM.eventId }, 'agent');
      announceAgentV2ThreadDeletion({ id: 'digest-thread', digestId: 'digest-1' }, 'agent');

      expect(await waitFor(() => FeedMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      await pause(20);
      expect(ChatMock.mock.calls.at(-1)?.[0].isActive).toBeFalsy();
      expect(getAgentV2LocalState().screens.news.openChatOnMount).toBeUndefined();
    });

    it.each([9, NEWS_ITEM.eventId])(
      'opens the discussion of news %s a link asks for as News mounts while its open discussion is deleted', async (
        eventId,
      ) => {
        await openNewsDiscussion(true);
        TeactDOM.render(undefined, otherRoot);
        await pause(20);
        ChatMock.mockClear();
        setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId } });
        renderOther(true, true);
        announceAgentV2ThreadDeletion({ id: thread.id, newsEventId: NEWS_ITEM.eventId }, 'agent');

        expect(await waitFor(() => {
          const props = ChatMock.mock.calls.at(-1)?.[0];
          return Boolean(props?.isActive && props.target?.kind === 'news' && props.target.news.eventId === eventId);
        }, 10, 300)).toBe(true);
        await pause(20);
        expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({ isActive: true, target: { news: { eventId } } });
        expect(getGlobal().agentNewsDiscussionRequest).toBeUndefined();
      },
    );

    it('keeps a discussion of the news that creates its thread with its first question', async () => {
      await openNewsDiscussion(false, true);
      renderOther(false, true);
      await pause(20);
      await deleteInAgentList();

      renderOther(true, true);
      await pause(20);
      expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(true);
      expect(getAgentV2LocalState().screens.news.openChatOnMount?.target).toMatchObject({ kind: 'news' });
    });

    it('returns News to its feed as a discussion is deleted whose first question went as News unmounted', async () => {
      await openNewsDiscussion(false, true);
      // The question creates the thread after News unmounts, so the discussion never learns it
      const target = ChatMock.mock.calls.at(-1)![0].target as Extract<AgentV2ChatTarget, { kind: 'news' }>;
      target.threadResolution = {
        promise: new Promise(() => undefined), localState: getAgentV2LocalState(), getOpeningQuestion: () => undefined,
      } as never;
      TeactDOM.render(undefined, otherRoot);
      await pause(20);

      await deleteInAgentList();
      await expectNewsFeed();
    });

    it('keeps a discussion of the news opened again after its discussion was deleted', async () => {
      await deleteInAgentList();
      // A link opens the news's discussion by its news, as the feed has not loaded it
      mockThreadListItems = [];
      setGlobal({ ...getGlobal(), agentNewsDiscussionRequest: { eventId: NEWS_ITEM.eventId } });
      renderOther(true, true);
      expect(await waitFor(() => (
        getAgentV2LocalState().screens.news.openChatOnMount?.target.kind === 'news'
      ), 10, 300)).toBe(true);
      expect(getAgentV2LocalState().screens.news.openChatOnMount?.target).not.toHaveProperty('shouldDeferCreation');
      TeactDOM.render(undefined, otherRoot);
      await pause(20);
      ChatMock.mockClear();
      renderOther(true, true);

      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      await pause(20);
      expect(ChatMock.mock.calls.at(-1)![0].isActive).toBe(true);
      expect(getAgentV2LocalState().screens.news.openChatOnMount?.target).toMatchObject({ kind: 'news' });
    });

    it('leaves the chats of the wallets signed in next alone as a deletion answers after a sign-out', async () => {
      const deletion = new Deferred<{ ok: true }>();
      mockDeletionAnswer(deletion.promise);
      await confirmDeletionInAgentList();
      await pause(20);
      await signOut();
      // The wallets signed in next have the news's discussion open on News
      const nextChat = {
        key: 1, target: { kind: 'news', news: { eventId: NEWS_ITEM.eventId, locale: 'en' } },
      } as const;
      getAgentV2LocalState().screens.news.openChatOnMount = nextChat;

      deletion.resolve({ ok: true });
      await pause(20);
      expect(getAgentV2LocalState().screens.news.openChatOnMount).toBe(nextChat);
      expect(getAgentV2LocalState().deletedThreadIds.has(thread.id)).toBe(false);
    });

    it('keeps the next session\'s deletion of the chat and shows no error as one before sign-out fails', async () => {
      const deletion = new Deferred<undefined>();
      mockDeletionAnswer(deletion.promise);
      await confirmDeletionInAgentList();
      await pause(20);
      await signOut();
      await unmount();
      // The wallets signed in next start deleting the same thread
      holdAgentV2BackgroundQueue(thread.id);

      deletion.resolve(undefined);
      await pause(20);
      expect(isAgentV2QueueHeld(thread.id)).toBe(true);
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('leaves the next session alone as a chat deleted before a sign-out gets its thread afterwards', async () => {
      mockDeletionAnswer(Promise.resolve(undefined));
      const resolvedThreadId = new Deferred<string | undefined>();
      await mountChats();
      InputBarMock.mock.calls.at(-1)![0].onInput('Question');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Question', 10, 300)).toBe(true);
      InputBarMock.mock.calls.at(-1)![0].onSend();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
      // The chat's thread is still being created
      ChatMock.mock.calls.at(-1)![0].onDelete!(undefined, () => resolvedThreadId.promise);
      expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
        .toBe(true);
      jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].onConfirm();
      await pause(20);
      await signOut();
      await unmount();

      resolvedThreadId.resolve(thread.id);
      await pause(20);
      expect(callApiMock).not.toHaveBeenCalledWith('deleteAgentV2Thread', thread.id);
      expect(isAgentV2QueueHeld(thread.id)).toBe(false);
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('forgets the history kept of a chat deleted as the Agent unmounts before the deletion answers', async () => {
      const deletion = new Deferred<{ ok: true }>();
      mockDeletionAnswer(deletion.promise);
      keepRecentAgentChat({
        thread, messages: [], sourceIdByMessageId: {}, stoppedAnswers: {},
      } as unknown as Parameters<typeof keepRecentAgentChat>[0]);
      await confirmDeletionInAgentList();
      await pause(20);
      // Switching layouts unmounts this screen before the deletion request completes
      await unmount();

      deletion.resolve({ ok: true });
      await pause(20);
      expect(getRecentAgentChat(thread.id)).toBeUndefined();
    });

    it.each([
      ['deleted', 'remounted'], ['deleted', 'mounted'], ['not found', 'remounted'], ['not found', 'mounted'],
    ] as const)(
      'returns the Agent to its list as its open chat is %s on News: %s', async (way, mode) => {
        renderOther(true, false);
        const ItemMock = jest.mocked(AgentThreadListItem);
        expect(await waitFor(() => ItemMock.mock.calls.length > 0, 10, 300)).toBe(true);
        ItemMock.mock.calls.at(-1)![0].onSelect(thread.id);
        expect(await waitFor(() => (
          getAgentV2LocalState().screens.agent.openChatOnMount?.threadId === thread.id
        ), 10, 300)).toBe(true);
        if (mode === 'remounted') TeactDOM.render(undefined, otherRoot);
        else renderOther(false, false);
        await pause(20);

        ChatMock.mockClear();
        await mountNews();
        expect(await waitFor(() => FeedMock.mock.calls.length > 0, 10, 300)).toBe(true);
        FeedMock.mock.calls.at(-1)![0].onOpenDiscussion(NEWS_ITEM);
        expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
        const newsChat = ChatMock.mock.calls.at(-1)![0];
        newsChat.onThreadResolved!(newsChat.chatKey!, thread.id);
        expect(await waitFor(() => (
          getAgentV2LocalState().screens.news.openChatOnMount?.threadId === thread.id
        ), 10, 300)).toBe(true);
        if (way === 'deleted') {
          newsChat.onDelete!(undefined, () => Promise.resolve(undefined));
          expect(await waitFor(() => (
            jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true
          ), 10, 300)).toBe(true);
          jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].onConfirm();
        } else {
          // The thread is gone from the server, as when another device deleted it
          ChatMock.mock.calls.at(-1)![0].onThreadNotFound!();
        }
        expect(await waitFor(() => mockRemoveThread.mock.calls.length >= (mode === 'mounted' ? 2 : 1), 10, 300))
          .toBe(true);
        await unmount();
        // The Agent's list, left mounted, drops the chat's row too
        expect(mockRemoveThread.mock.calls).toEqual(mode === 'mounted' ? [[thread.id], [thread.id]] : [[thread.id]]);

        ChatMock.mockClear();
        ItemMock.mockClear();
        renderOther(true, false);
        // The Agent shows its list, and the deleted chat nowhere
        expect(await waitFor(() => ItemMock.mock.calls.length > 0, 10, 300)).toBe(true);
        await pause(20);
        expect(ChatMock.mock.calls.some(([props]) => props.isActive)).toBe(false);
        expect(getAgentV2LocalState().screens.agent.openChatOnMount).toBeUndefined();
      },
    );
  });

  it('turns a deleted chat\'s row to dust while it is deleted, and shows it again if the deletion fails', async () => {
    const thread = {
      id: 'delete-thread', revision: 1, messageCount: 2,
      createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    mockThreadListItems = [{ thread }];
    const ItemMock = jest.mocked(AgentThreadListItem);
    ItemMock.mockImplementation(({ item }) => <div data-agent-row-key={item.thread.id} />);
    getBoundingClientRectMock = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600, toJSON: () => undefined,
    });
    await mountChats();
    ItemMock.mock.calls.at(-1)![0].onDelete(thread);
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    const deletion = new Deferred<undefined>();
    callApiMock.mockReturnValueOnce(deletion.promise);
    const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
    confirmation.onConfirm(thread);
    expect(await waitFor(() => ItemMock.mock.calls.at(-1)![0].isDissolved === true, 10, 300)).toBe(true);

    deletion.resolve(undefined);
    expect(await waitFor(() => ItemMock.mock.calls.at(-1)![0].isDissolved === false, 10, 300)).toBe(true);
    expect(mockRemoveThread).not.toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
    confirmation.onCloseAnimationEnd();
    expect(await waitFor(() => mockShowError.mock.calls.length === 1, 10, 300)).toBe(true);
  });

  it.each([
    ['list', false], ['list', true], ['open chat', false], ['open chat', true],
  ] as const)('holds a queued chat deleted from %s until server responds: success=%s', async (source, isSuccess) => {
    const thread = buildListItem('delete-thread').thread;
    mockThreadListItems = [{ thread }];
    const deletion = new Deferred<{ ok: true } | undefined>();
    const firstRun = new Deferred<AgentV2RunResult>();
    const secondRun = new Deferred<AgentV2RunResult>();
    const thirdRun = new Deferred<AgentV2RunResult>();
    const runs = [firstRun.promise, secondRun.promise, thirdRun.promise];
    callApiMock.mockImplementation(((method: string) => {
      switch (method) {
        case 'deleteAgentV2Thread': return deletion.promise;
        case 'getAgentV2Consent': return Promise.resolve(true);
        case 'getAgentV2Messages': return Promise.resolve({ ok: true, value: { thread, messages: [] } });
        case 'updateAgentV2HostContext':
          return Promise.resolve({ ok: true, value: { authorityChanged: false, generation: 1 } });
        case 'startAgentV2Run': return runs.shift();
        default: return Promise.resolve(undefined);
      }
    }) as never);
    let messages: UseAgentV2MessagesResult | undefined;
    ChatMock.mockImplementation(({ isActive, target }) => isActive ? <ChatHarness target={target} /> : undefined);
    function ChatHarness({ target }: { target?: AgentV2ChatTarget }) {
      messages = useAgentV2Messages({ isActive: true, target, lang: useLang() });
      return undefined;
    }
    function getStartedTexts() {
      return callApiMock.mock.calls.filter(([method]) => method === 'startAgentV2Run')
        .map(([, command]) => (command as { input: { text: string } }).input.text);
    }

    await mountChats();
    jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(thread.id);
    expect(await waitFor(() => messages?.isInitialLoadComplete === true, 10, 300)).toBe(true);
    messages!.sendMessage('Question');
    messages!.sendMessage('Next question');
    messages!.sendMessage('Last question');
    expect(await waitFor(() => messages?.queuedMessageCount === 2 && getStartedTexts().length === 1, 10, 300))
      .toBe(true);
    if (source === 'list') {
      ChatMock.mock.calls.at(-1)![0].onBack!();
      expect(await waitFor(() => getAgentV2LocalState().backgroundQueues.has(thread.id), 10, 100)).toBe(true);
      jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onDelete(thread);
    } else {
      ChatMock.mock.calls.at(-1)![0].onDelete!(thread, messages!.cancelPendingRequests);
    }
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
    confirmation.onConfirm(thread);
    confirmation.onCloseAnimationEnd();
    expect(await waitFor(() => getAgentV2LocalState().backgroundQueues.has(thread.id), 10, 100)).toBe(true);

    firstRun.resolve({ clientRunId: 'first-run', state: 'completed' });
    await pause(60);
    expect(getStartedTexts()).toEqual(['Question']);
    expect(getAgentV2LocalState().backgroundQueues.has(thread.id)).toBe(true);

    deletion.resolve(isSuccess ? { ok: true } : undefined);
    if (isSuccess) {
      expect(await waitFor(() => mockRemoveThread.mock.calls.length === 1, 10, 1000)).toBe(true);
      await pause(60);
      expect(getStartedTexts()).toEqual(['Question']);
      expect(getAgentV2LocalState().backgroundQueues.has(thread.id)).toBe(false);
    } else {
      expect(await waitFor(() => mockShowError.mock.calls.length === 1 && getStartedTexts().length === 2, 10, 300))
        .toBe(true);
      expect(getStartedTexts()).toEqual(['Question', 'Next question']);
      secondRun.resolve({ clientRunId: 'second-run', state: 'completed' });
      expect(await waitFor(() => getStartedTexts().length === 3, 10, 300)).toBe(true);
      expect(getStartedTexts()).toEqual(['Question', 'Next question', 'Last question']);
      thirdRun.resolve({ clientRunId: 'third-run', state: 'completed' });
    }
  });

  it('turns the title of a section a deleted chat leaves empty to dust with the chat', async () => {
    const threadBase = {
      revision: 1, messageCount: 2, createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    const pinned = { ...threadBase, id: 'pinned-thread', isPinned: true as const };
    const first = { ...threadBase, id: 'first-thread' };
    const second = { ...threadBase, id: 'second-thread' };
    mockThreadListItems = [{ thread: pinned }, { thread: first }, { thread: second }];
    const ItemMock = jest.mocked(AgentThreadListItem);
    ItemMock.mockImplementation(({ item }) => <div data-agent-row-key={item.thread.id} />);
    getBoundingClientRectMock = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600, toJSON: () => undefined,
    });
    await mountChats();
    const [pinnedTitle, dayTitle] = Array.from(root.querySelectorAll('[data-agent-row-key^="section-"]'))
      .map(({ textContent }) => textContent!);
    const layer = getSnapEffectLayer();
    callApiMock.mockReturnValue(new Deferred<undefined>().promise);

    // The day keeps its other chat, so its title stays
    ItemMock.mock.calls.at(-1)![0].onDelete(first);
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    const confirmation = jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0];
    confirmation.onConfirm(first);
    expect(await waitFor(() => layer.childElementCount === 1, 10, 300)).toBe(true);
    expect(layer.textContent).not.toContain(dayTitle);
    confirmation.onCloseAnimationEnd();

    ItemMock.mock.calls.at(-1)![0].onDelete(pinned);
    expect(await waitFor(() => jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)?.[0].isOpen === true, 10, 300))
      .toBe(true);
    jest.mocked(DeleteAgentChatModal).mock.calls.at(-1)![0].onConfirm(pinned);
    expect(await waitFor(() => layer.textContent!.includes(pinnedTitle), 10, 300)).toBe(true);
    expect(layer.textContent).not.toContain(dayTitle);
  });

  it('opens a chat the list marks as unread where its unseen messages start, there again after a remount', async () => {
    const thread = {
      id: 'unread-thread', revision: 1, messageCount: 6,
      createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    localStorage.setItem('mytonwallet-agent-thread-read-state', JSON.stringify({
      records: { [thread.id]: { seenMessageCount: 4, isBaselineNeeded: false, isMarkedUnread: false } },
      order: [thread.id],
    }));
    mockThreadListItems = [{ thread }];
    await mountChats();
    jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(thread.id);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].unreadStart === 4, 10, 300)).toBe(true);

    const chatProps = ChatMock.mock.calls.at(-1)![0];
    expect(chatProps.unreadStart).toBe(4);
    chatProps.onUnreadStartResolved!(chatProps.chatKey!, 3);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].unreadStart === 3, 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].unreadStart).toBe(3);
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.unreadStart === 3
    ), 10, 300)).toBe(true);

    await remountChats();
    expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
      target: { kind: 'thread', threadId: thread.id }, unreadStart: 3,
    });
  });

  it.each(['answer', 'operator'])('resolves a cached row unread position after fresh history: %s', async (kind) => {
    const thread = {
      id: 'cached-unread', revision: 1, messageCount: 4,
      createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    };
    localStorage.setItem('mytonwallet-agent-thread-read-state', JSON.stringify({
      records: { [thread.id]: { seenMessageCount: 4, isBaselineNeeded: false, isMarkedUnread: false } },
      order: [thread.id],
    }));
    mockThreadListItems = [{ thread }];
    mockIsCacheShown = true;
    await mountChats();
    jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect(thread.id);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isUnreadStateUnknown === true, 10, 300)).toBe(true);
    await rafPromise();
    await rafPromise();
    expect(ChatMock.mock.calls.at(-1)![0].unreadStart).toBeUndefined();
    expect(getAgentV2LocalState().shownThreadCounts.has(thread.id)).toBe(false);
    expect(getAgentV2LocalState().threadReadState?.records[thread.id].isBaselineNeeded).toBe(false);

    await remountChats();
    expect(ChatMock.mock.calls.at(-1)![0].isUnreadStateUnknown).toBe(true);
    const fresh = {
      ...thread, revision: 2, messageCount: kind === 'answer' ? 6 : 4,
      ...(kind === 'operator' && { support: { state: 'operator' as const, lastOperatorMessageAt: TIMESTAMP } }),
    };
    ChatMock.mock.calls.at(-1)![0].onThreadLoaded!(fresh);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isUnreadStateUnknown === false, 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].unreadStart).toBe(kind === 'answer' ? 4 : 'latestAnswer');
    expect(await waitFor(() => getAgentV2LocalState().shownThreadCounts.has(thread.id), 10, 300)).toBe(true);
  });

  it('keeps the chat memoized when only its parent state changes', async () => {
    const renderChat = jest.fn(() => undefined);
    const MemoChat = memo(renderChat as FC);
    ChatMock.mockImplementation((props) => <MemoChat {...props} />);
    await mountChats();
    InputBarMock.mock.calls.at(-1)![0].onInput('Question');
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Question', 10, 300)).toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onSend();
    expect(await waitFor(() => renderChat.mock.calls.length > 0, 10, 100)).toBe(true);
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.key === ChatMock.mock.calls.at(-1)?.[0].chatKey
    ), 10, 300)).toBe(true);
    const renderCount = renderChat.mock.calls.length;
    const parentRenderCount = ChatMock.mock.calls.length;

    ChatMock.mock.calls.at(-1)![0].onAnswerChange!('new-thread', '$agent_activity_writing');
    expect(await waitFor(() => ChatMock.mock.calls.length > parentRenderCount, 10, 100)).toBe(true);
    expect(renderChat).toHaveBeenCalledTimes(renderCount);
  });

  it('keeps a thread resolved by another chat out of the chat on screen', async () => {
    await mountChats();
    InputBarMock.mock.calls.at(-1)![0].onInput('Question');
    expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'Question', 10, 300)).toBe(true);
    InputBarMock.mock.calls.at(-1)![0].onSend();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].isActive === true, 10, 300)).toBe(true);
    const { chatKey, onThreadResolved } = ChatMock.mock.calls.at(-1)![0];
    onThreadResolved!(chatKey! - 1, 'other-thread');
    await rafPromise();
    await rafPromise();
    await remountChats();

    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'new' });
  });

  it.each([false, true])('keeps the opening question across remounts until accepted: support=%s', async (
    shouldRequestSupport,
  ) => {
    if (shouldRequestSupport) {
      getAgentV2LocalState().screens.agent.openChatOnMount = {
        key: 1, target: { kind: 'new' }, shouldRequestSupport: true,
      };
    }
    await mountChats();
    if (!shouldRequestSupport) {
      InputBarMock.mock.calls.at(-1)![0].onInput('What is TON?');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'What is TON?', 10, 300))
        .toBe(true);
      InputBarMock.mock.calls.at(-1)![0].onSend();
    }
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    const chatProps = ChatMock.mock.calls.at(-1)![0];
    chatProps.onThreadResolved!(chatProps.chatKey!, 'new-thread');
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.threadId === 'new-thread'
    ), 10, 300)).toBe(true);
    ChatMock.mockClear();
    await remountChats();

    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'thread', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0]).toMatchObject({
      target: { kind: 'thread', threadId: 'new-thread' },
      ...(shouldRequestSupport ? { shouldRequestSupport: true } : { initialMessage: 'What is TON?' }),
    });

    const sendMessage = jest.fn();
    ChatMock.mockImplementation(function Chat({ initialMessage, shouldRequestSupport, onInitialMessageSent, chatKey }) {
      useEffect(() => {
        if (!initialMessage && !shouldRequestSupport) return;
        sendMessage(shouldRequestSupport ? '$agent_support_contact_message' : initialMessage);
        onInitialMessageSent?.(chatKey!);
      }, [chatKey, initialMessage, onInitialMessageSent, shouldRequestSupport]);
      return undefined;
    });
    await remountChats();
    expect(await waitFor(() => sendMessage.mock.calls.length === 1, 10, 100)).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith(shouldRequestSupport ? '$agent_support_contact_message' : 'What is TON?');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(getAgentV2LocalState().screens.agent.openChatOnMount?.shouldRequestSupport).toBeUndefined();
    ChatMock.mockClear();
    await remountChats();
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === undefined, 10, 300)).toBe(true);
    await rafPromise();
    expect(ChatMock.mock.calls.at(-1)![0].initialMessage).toBeUndefined();
    expect(ChatMock.mock.calls.at(-1)![0].shouldRequestSupport).toBeUndefined();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('opens a chat requested from outside the Agent once, and not again as the chats mount again', async () => {
    getActions().openAgent({ message: 'What is TON?' });
    await mountChats();
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'What is TON?', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'new' });
    expect(getGlobal().agentOpenRequest).toBeUndefined();
    const { chatKey } = ChatMock.mock.calls.at(-1)![0];

    await remountChats();
    await rafPromise();
    await rafPromise();
    expect(new Set(ChatMock.mock.calls.map(([props]) => props.chatKey))).toEqual(new Set([chatKey]));

    getActions().openAgent({ threadId: 'thread-1' });
    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'thread', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].target).toEqual({ kind: 'thread', threadId: 'thread-1' });
    expect(getGlobal().agentOpenRequest).toBeUndefined();
  });

  it.each([
    { request: { threadId: 'thread-1' }, target: { kind: 'thread', threadId: 'thread-1' } },
    { request: { isSupportRequest: true }, target: { kind: 'new' } },
  ] as const)('opens a chat requested from outside the Agent over the list, so Back leaves a digest: %o', async ({
    request, target,
  }) => {
    const global = getGlobal();
    setGlobal({ ...global, restrictions: { ...global.restrictions, isAgentSupportEnabled: true } });
    mockThreadListItems = [{
      thread: {
        ...buildListItem('digest-thread').thread,
        digest: { id: 'digest-1', windowEnd: TIMESTAMP, total: 1, top: [{ eventId: 7, headline: 'News' }] },
      },
    }];
    await mountChats();
    jest.mocked(AgentThreadListItem).mock.calls.at(-1)![0].onSelect('digest-thread');
    expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
    ChatMock.mock.calls.at(-1)![0].onOpenDigestNews!(7, 'digest-1');
    expect(await waitFor(() => (
      Boolean(getAgentV2LocalState().screens.agent.openParentChatOnMount)
    ), 10, 300)).toBe(true);
    const headlineChatKey = getAgentV2LocalState().screens.agent.openChatOnMount!.key;

    getActions().openAgent(request);
    // The chats it covers render once more as they leave
    expect(await waitFor(() => (
      ChatMock.mock.calls.some(([props]) => (
        props.isActive && props.target?.kind === target.kind && props.chatKey! > headlineChatKey
      ))
    ), 10, 300)).toBe(true);
    const requestedChat = ChatMock.mock.calls.filter(([props]) => props.isActive).at(-1)![0];
    expect(requestedChat.target).toEqual(target);
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.key === requestedChat.chatKey
    ), 10, 300)).toBe(true);

    requestedChat.onBack!();
    expect(await waitFor(() => (
      getAgentV2LocalState().screens.agent.openChatOnMount?.key !== requestedChat.chatKey
    ), 10, 300)).toBe(true);
    expect(getAgentV2LocalState().screens.agent.openChatOnMount).toBeUndefined();
    expect(getAgentV2LocalState().screens.agent.openParentChatOnMount).toBeUndefined();
  });

  it('starts a suggestion requested from outside the Agent with its hint entry point, as the list does', async () => {
    getActions().openAgent({ message: 'Swap tokens', hintEntryPoint: SWAP_HINT_ENTRY_POINT });
    await mountChats();

    expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'Swap tokens', 10, 300)).toBe(true);
    expect(ChatMock.mock.calls.at(-1)![0].initialHintEntryPoint).toEqual(SWAP_HINT_ENTRY_POINT);
  });

  it('drops a chat requested before the Agent closes or another section opens', async () => {
    getActions().openAgent({ message: 'What is TON?' });
    await getPromiseActions().closeAgent();
    expect(getGlobal().agentOpenRequest).toBeUndefined();
    getActions().openAgent({ message: 'What is TON?' });
    await getPromiseActions().openExplore();
    expect(getGlobal().agentOpenRequest).toBeUndefined();

    getActions().openAgent();
    await mountChats();
    await rafPromise();
    await rafPromise();

    expect(ChatMock).not.toHaveBeenCalled();
  });

  describe('before the Agent is allowed', () => {
    beforeEach(() => {
      // Every call succeeds, and the consent reads as not given
      callApiMock.mockImplementation(((method: string) => Promise.resolve(method !== 'getAgentV2Consent')) as never);
    });

    function getSheet() {
      return ConsentSheetMock.mock.calls.at(-1)![0];
    }

    function getInputBar() {
      return InputBarMock.mock.calls.at(-1)![0];
    }

    function getOpenedQuestions() {
      const questions = new Map<number, string | undefined>();
      ChatMock.mock.calls.forEach(([props]) => questions.set(props.chatKey!, props.initialMessage));
      return [...questions.values()];
    }

    it('asks in a sheet at the first question, keeps the draft when closed and sends it once on Allow', async () => {
      await mountChats();
      // The list shows at once, nothing sent and no sheet
      expect(getSheet().isOpen).toBe(false);
      expect(getInputBar().isDictationHeld).toBe(true);

      getInputBar().onInput('What is TON?');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'What is TON?', 10, 300))
        .toBe(true);
      getInputBar().onSend();
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();

      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(false);
      expect(getInputBar().inputValue).toBe('What is TON?');
      expect(ChatMock).not.toHaveBeenCalled();
      expect(callApiMock).not.toHaveBeenCalledWith('acceptAgentV2Consent');

      // The next send asks again
      getInputBar().onSend();
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(true);

      // A consent that fails to be stored keeps the sheet, the draft and the question, and Allow can be tried again
      const answerApi = callApiMock.getMockImplementation() as (...args: unknown[]) => unknown;
      callApiMock.mockImplementation(((method: string, ...args: unknown[]) => (
        method === 'acceptAgentV2Consent' ? Promise.resolve(undefined) : answerApi(method, ...args)
      )) as never);
      getSheet().onAllow();
      expect(await waitFor(() => mockShowError.mock.calls.length > 0, 10, 300)).toBe(true);
      await rafPromise();
      expect(getSheet().isOpen).toBe(true);
      expect(getInputBar().inputValue).toBe('What is TON?');
      expect(getInputBar().isDictationHeld).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();
      callApiMock.mockImplementation(answerApi as never);

      getSheet().onAllow();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'What is TON?', 10, 300))
        .toBe(true);
      expect(callApiMock).toHaveBeenCalledWith('acceptAgentV2Consent');
      expect(getSheet().isOpen).toBe(false);
      expect(getOpenedQuestions()).toEqual(['What is TON?']);

      // The consent stays: a later question opens its chat without the sheet
      ChatMock.mock.calls.at(-1)![0].onBack!();
      expect(await waitFor(() => (
        getInputBar().inputValue === '' && getInputBar().isDictationHeld === false
      ), 10, 300)).toBe(true);
      expect(getInputBar().inputValue).toBe('');
      expect(getInputBar().isDictationHeld).toBe(false);
      getInputBar().onInput('And staking?');
      expect(await waitFor(() => InputBarMock.mock.calls.at(-1)?.[0].inputValue === 'And staking?', 10, 300))
        .toBe(true);
      getInputBar().onSend();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'And staking?', 10, 300))
        .toBe(true);
      expect(getSheet().isOpen).toBe(false);
      expect(getOpenedQuestions()).toEqual(['What is TON?', 'And staking?']);
    });

    it('asks before a hint and before a recording, and drops either when the sheet closes', async () => {
      jest.mocked(useAgentSuggestions).mockReturnValue({ starterHints: SWAP_STARTER_HINTS, hints: [SWAP_HINT] });
      await mountChats();
      jest.mocked(AgentHints).mock.calls.at(-1)![0].onHintClick(SWAP_HINT, document.createElement('button'));
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(true);
      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();

      getInputBar().onHeldDictation!();
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(true);
      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);

      jest.mocked(AgentHints).mock.calls.at(-1)![0].onHintClick(SWAP_HINT, document.createElement('button'));
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      getSheet().onAllow();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'Swap tokens', 10, 300))
        .toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].initialHintEntryPoint).toEqual(SWAP_HINT_ENTRY_POINT);
      expect(getOpenedQuestions()).toEqual(['Swap tokens']);
    });

    it('asks before a question requested from outside the Agent and sends it once on Allow', async () => {
      getActions().openAgent({ message: 'What is TON?' });
      await mountChats();
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(ChatMock).not.toHaveBeenCalled();

      getSheet().onAllow();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].initialMessage === 'What is TON?', 10, 300))
        .toBe(true);
      await rafPromise();
      expect(getOpenedQuestions()).toEqual(['What is TON?']);
    });

    it('returns to the search a question came from when the sheet closes without consent', async () => {
      const suspendedAt = Date.now();
      setGlobal({
        ...getGlobal(),
        search: {
          isOpen: false, query: 'What is TON?', suspendedAt, resultScreen: 'agentChat', section: 'agent',
        },
      });
      getActions().openAgent({ message: 'What is TON?' });
      await mountChats();
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);

      getSheet().onClose();

      expect(await waitFor(() => Boolean(getGlobal().search?.isOpen), 10, 300)).toBe(true);
      expect(getGlobal().search?.query).toBe('What is TON?');
      expect(ChatMock).not.toHaveBeenCalled();
    });

    it('declines a request the consent sheet still asks for when the Agent goes', async () => {
      await mountNews();
      FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
        eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
      });
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'news', 10, 300)).toBe(true);
      const send = jest.fn();
      const decline = jest.fn();
      ChatMock.mock.calls.at(-1)![0].onRequestConsent!(send, undefined, decline);
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);

      TeactDOM.render(undefined, root);
      expect(decline).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
    });

    it('opens News and a discussion, which asks before it sends, goes on once allowed and hears a close', async () => {
      await mountNews();
      expect(FeedMock).toHaveBeenCalled();

      FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
        eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
      });
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].target?.kind === 'news', 10, 300)).toBe(true);
      const discussion = ChatMock.mock.calls.at(-1)![0];
      expect(discussion.target).toMatchObject({ kind: 'news', news: { eventId: 7 } });
      expect(discussion.hasConsent).toBe(false);
      expect(getSheet().isOpen).toBe(false);

      const send = jest.fn();
      const decline = jest.fn();
      discussion.onRequestConsent!(send, undefined, decline);
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(getSheet().isOpen).toBe(true);
      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);
      expect(send).not.toHaveBeenCalled();
      expect(decline).toHaveBeenCalledTimes(1);

      discussion.onRequestConsent!(send, undefined, decline);
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      getSheet().onAllow();
      expect(await waitFor(() => ChatMock.mock.calls.at(-1)?.[0].hasConsent === true, 10, 300)).toBe(true);
      expect(callApiMock).toHaveBeenCalledWith('acceptAgentV2Consent');
      expect(send).toHaveBeenCalledTimes(1);
      expect(decline).toHaveBeenCalledTimes(1);
      expect(ChatMock.mock.calls.at(-1)![0].hasConsent).toBe(true);
      expect(ChatMock.mock.calls.at(-1)![0].chatKey).toBe(discussion.chatKey);
    });

    it('hides the keyboard for the sheet and gives the field its focus back only after a send from it', async () => {
      await mountNews();
      FeedMock.mock.calls.at(-1)![0].onOpenDiscussion({
        eventId: 7, deliveredAt: '2026-10-21T09:00:00.000Z', headline: 'News', body: 'Body', sources: [],
      });
      expect(await waitFor(() => ChatMock.mock.calls.length > 0, 10, 300)).toBe(true);
      const discussion = ChatMock.mock.calls.at(-1)![0];
      const field = document.createElement('textarea');
      document.body.appendChild(field);

      // A send from the field: the field gives up the focus, and gets it back as the sheet closes
      field.focus();
      discussion.onRequestConsent!(jest.fn(), field);
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(document.activeElement).not.toBe(field);
      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);
      expect(document.activeElement).toBe(field);

      // A suggestion or the microphone: the keyboard goes too, but does not come back
      discussion.onRequestConsent!(jest.fn());
      expect(await waitFor(() => getSheet().isOpen, 10, 300)).toBe(true);
      expect(document.activeElement).not.toBe(field);
      getSheet().onClose();
      expect(await waitFor(() => !getSheet().isOpen, 10, 300)).toBe(true);
      expect(document.activeElement).not.toBe(field);
      field.remove();
    });
  });
});

// Calls the listeners of the layouts' media query, as the app switches between them
function switchLayout() {
  jest.mocked(window.matchMedia).mock.results.forEach(({ type, value }) => {
    if (type !== 'return' || value.media !== PORTRAIT_SCREEN_QUERY) return;

    const removedListeners = jest.mocked(value.removeEventListener).mock.calls.map(([, listener]) => listener);
    jest.mocked(value.addEventListener).mock.calls.forEach(([eventType, listener]) => {
      if (eventType === 'change' && !removedListeners.includes(listener)) {
        (listener as EventListener)(new Event('change'));
      }
    });
  });
}

function buildListItem(id: string): AgentThreadListItemV2 {
  return {
    thread: {
      id, revision: 1, messageCount: 2, createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    },
  };
}
