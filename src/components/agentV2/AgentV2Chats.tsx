import type { RefObject } from '../../lib/teact/teact';
import React, {
  memo, requestAfterRender, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { addExtraClass, removeExtraClass } from '../../lib/teact/teact-dom';
import { getActions, getGlobal, withGlobal } from '../../global';

import type {
  AgentNewsFeedItemV2,
  AgentNewsFeedLocaleV2,
  AgentThreadSummaryV2,
} from '../../api/agentV2/protocol/types';
import type { AgentV2StarterHintEntryPoint } from '../../api/agentV2/types';
import type { AgentOpenRequest, GlobalState } from '../../global/types';
import type { AgentV2Screen, AgentV2ThreadDeletion, ChatSelection } from '../../util/agent/agentV2LocalState';
import type { AgentConversationSessionStore } from '../agent/AgentConversationShell';
import type { AgentV2ChatTarget } from '../agent/hooks/useAgentV2Messages';
import type { AgentNewsFeedView } from './agentNewsFeedView';
import type { AgentListSupportEntryPoint } from './AgentThreadList';

import { ANIMATION_LEVEL_MIN, IS_EXTENSION, SUPPORT_USERNAME } from '../../config';
import { requestMeasure } from '../../lib/fasterdom/fasterdom';
import { getIsAgentV2SupportEntryVisible } from '../../global/agentV2/uiCapabilities';
import { selectIsAgentSupportEntryPointEnabled } from '../../global/selectors';
import { getAgentNewsFeedLocale } from '../../util/agent/agentNewsFeedLocale';
import {
  announceAgentV2ThreadDeletion,
  closeAgentV2DeletedChats,
  dropAgentV2BackgroundQueue,
  forgetAgentV2ThreadDeletion,
  forgetRecentAgentChat,
  getAgentV2LocalState,
  getAgentV2ThreadDeletionCount,
  getAgentV2ThreadDeletionsSince,
  getIsAgentV2ChatOfThread,
  holdAgentV2BackgroundQueue,
  subscribeToAgentV2ThreadDeletion,
} from '../../util/agent/agentV2LocalState';
import captureKeyboardListeners from '../../util/captureKeyboardListeners';
import Deferred from '../../util/Deferred';
import { openUrl } from '../../util/openUrl';
import { pause } from '../../util/schedulers';
import { captureControlledSwipe } from '../../util/swipeController';
import useTelegramMiniAppSwipeToClose from '../../util/telegram/hooks/useTelegramMiniAppSwipeToClose';
import { IS_ANDROID, IS_TOUCH_ENV } from '../../util/windowEnvironment';
import windowSize from '../../util/windowSize';
import { callApi } from '../../api';
import { getIsAgentV2ThreadStarted } from '../../api/agentV2/threadStarted';
import getCanAnimate from '../agent/helpers/getCanAnimate';
import { getSnapEffectKind, getSnapGapCloseDelay } from '../agent/helpers/snapEffect';
import subscribeToAgentV2Consent from '../agent/helpers/subscribeToAgentV2Consent';
import { getAgentNewsPostKey, startAgentNewsCardFlight } from './agentNewsCardFlight';
import {
  buildAgentNewsPreviewCard, getChatTargetIsFromDigestsView, getChatTargetNewsLocale,
} from './agentNewsFeedItems';
import { startOpeningSuggestionMorph } from './agentOpeningQuestion';
import { getAgentThreadUnreadStart, markAgentThreadHidden, markAgentThreadShown } from './agentThreadReadState';
import { getAgentV2SupportRequestText } from './agentV2Copy';
import useAgentNewsFeed from './useAgentNewsFeed';
import {
  getCanRequestAgentV2SupportFromList,
  requestAgentV2Support,
  useAgentSupportHandoff,
} from './useAgentSuggestions';
import useAgentV2ComposerLimit from './useAgentV2ComposerLimit';
import useAgentV2ThreadList from './useAgentV2ThreadList';

import useFlag from '../../hooks/useFlag';
import useForceUpdate from '../../hooks/useForceUpdate';
import useHideHomeToolbar from '../../hooks/useHideHomeToolbar';
import useHistoryBack from '../../hooks/useHistoryBack';
import useHomeToolbarLook from '../../hooks/useHomeToolbarLook';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useSyncEffect from '../../hooks/useSyncEffect';
import useAgentLayoutSwitch from '../agent/hooks/useAgentLayoutSwitch';

import AgentSupportRequestModal from '../agent/AgentSupportRequestModal';
import Transition from '../ui/Transition';
import AgentNewsFeed from './AgentNewsFeed';
import AgentThreadList from './AgentThreadList';
import AgentV2Classic from './AgentV2Classic';
import { AgentV2ConsentSheet } from './AgentV2Conversation';
import DeleteAgentChatModal from './DeleteAgentChatModal';
import RenameAgentChatModal from './RenameAgentChatModal';

import styles from './AgentV2Chats.module.scss';

interface OwnProps {
  onReady?: NoneToVoidFunction;
  isActive: boolean;
  /** News's tab: the feed of posts at the root, with the discussions over it, in place of the chat list */
  isNewsTab?: boolean;
  reselectRef?: RefObject<NoneToVoidFunction | undefined>;
  onScroll?: (event: React.UIEvent<HTMLDivElement>) => void;
}

interface StateProps {
  hasWallet: boolean;
  isSupportConfigured: boolean;
  isSupportHintEnabled: boolean;
  isSupportHeadsetEnabled: boolean;
  newsDiscussionRequest?: GlobalState['agentNewsDiscussionRequest'];
  openRequest?: AgentOpenRequest;
}

/**
 * The screens of the stack, bottom to top: the chat list, or News's feed, then a chat pushed over it, then the
 * discussion of a digest's headline over the digest's discussion
 */
enum StackLevel {
  Root,
  First,
  Second,
}

type ChatOpeningOptions = Pick<
  ChatSelection,
  'initialMessage' | 'initialHintEntryPoint' | 'shouldRequestSupport' | 'newsEventId' | 'newsDigestId'
  | 'scrollToStartRequest'
>;

const STACK_LEVEL_COUNT = 3;
// A swipe that starts on a table or a code block of an answer scrolls it
const SWIPE_EXCLUDED_SELECTOR = '[data-agent-v2-message-role] pre, [data-agent-v2-message-role] table';
// The platform's own push on Android, as on its other screens; the iOS-like layers elsewhere, as on iPad
const STACK_TRANSITION_NAME = IS_ANDROID ? 'slideFadeAndroid' : 'slideLayers';
const NO_THREAD_IDS: ReadonlySet<string> = new Set();
const NO_POST_KEYS: ReadonlySet<string> = new Set();
// Back on News after this long in another tab or app, the feed opens as a new visit, as on iOS and Android; a shorter
// look away keeps the reader's place
const NEWS_NEW_VISIT_AWAY_MS = 15 * 60 * 1000;
// How many frames the focus waits for a screen to show what takes it
const RETURN_FOCUS_FRAMES = 10;
// The longest the consent sheet waits for the keyboard to go, past the window's size updates, which come 250 ms apart
const KEYBOARD_HIDE_TIMEOUT_MS = 600;

function AgentV2Chats({
  isActive, isNewsTab = false, hasWallet, isSupportConfigured, isSupportHintEnabled, isSupportHeadsetEnabled,
  newsDiscussionRequest, openRequest, reselectRef, onScroll, onReady,
}: OwnProps & StateProps) {
  const screen: AgentV2Screen = isNewsTab ? 'news' : 'agent';
  const localState = useRef(getAgentV2LocalState()).current;
  const screenState = localState.screens[screen];
  const {
    showError, switchToWallet, clearAgentNewsDiscussionRequest, clearAgentOpenRequest, resumeSearch,
  } = getActions();
  const lang = useLang();
  const stackRef = useRef<HTMLDivElement>();
  const reselectThreadListRef = useRef<NoneToVoidFunction>();
  const scrollNewsToLatestRef = useRef<NoneToVoidFunction>();
  // Continues from the chats kept across a remount, so that the next chat gets a key of its own
  const chatKeyRef = useRef(Math.max(
    screenState.openChatOnMount?.key ?? 0, screenState.openParentChatOnMount?.key ?? 0,
  ));
  const [isConsentAccepted, setIsConsentAccepted] = useState(() => takeSwitchedLayoutConsent(screen));
  const isReady = isConsentAccepted !== undefined;
  useLayoutEffect(() => {
    if (isReady) onReady?.();
  }, [isReady, onReady]);
  const [chat, setChat] = useState<ChatSelection | undefined>(() => screenState.openChatOnMount);
  // The digest's discussion under the discussion of one of its headlines, which Back returns to
  const [parentChat, setParentChat] = useState<ChatSelection | undefined>(() => screenState.openParentChatOnMount);
  // How many deletions this screen has handled. Deletions before the first render are already applied to
  // `openChatOnMount`.
  const seenThreadDeletionCountRef = useRef(getAgentV2ThreadDeletionCount());
  // A new visit to News starts its feed over at the newest posts
  const newsVisitKeyRef = useRef(0);
  const [renamingThread, setRenamingThread] = useState<AgentThreadSummaryV2 | undefined>();
  const [deletingThread, setDeletingThread] = useState<AgentThreadSummaryV2 | undefined>();
  const [deletingOpeningChatKey, setDeletingOpeningChatKey] = useState<number>();
  const pendingDeletionKeys = useRef(new Set<number>()).current;
  const deletingChatRef = useRef<{ key: number; cancelPendingRequests: () => Promise<string | undefined> }>();
  const confirmedDeletionRef = useRef<{ chatKey?: number; modalClosed: Deferred<void> }>();
  // Requests of the chats being deleted, so that a chat is deleted once however often it is asked
  const deletingThreadIds = useRef(new Set<string>()).current;
  // The chats whose rows turn to dust in the list while their deletion runs
  const [dissolvingThreadIds, setDissolvingThreadIds] = useState<ReadonlySet<string>>(NO_THREAD_IDS);
  const [hiddenDeletingThreadIds, setHiddenDeletingThreadIds] = useState<ReadonlySet<string>>(NO_THREAD_IDS);
  // The screens a swipe back left, which come back if the swipe is cancelled
  const swipedScreensRef = useRef<{ chat?: ChatSelection; parentChat?: ChatSelection }>();
  // After going back, the focus moves to the element that opened the closed screen: a chat's row in the list, or the
  // post in the feed whose discussion was closed
  const returnFocusRef = useRef<{ level: StackLevel; selector: string }>();
  // A chat started while composing one under the list comes in place of the list instead of sliding over it
  const [isInPlacePush, setIsInPlacePush] = useState(false);
  // The chats the Agent answered in while open here, as news discussions the user has written in
  const [answeredThreadIds, setAnsweredThreadIds] = useState<Set<string>>(() => new Set());
  // Before consent the chats, the feed and its discussions open as they do after it
  const activeLevel: StackLevel = [parentChat, chat].filter(Boolean).length;
  const canGoBack = activeLevel !== StackLevel.Root;
  useHideHomeToolbar(isActive && canGoBack);
  // Once the list shows, its own field asks for the search circle
  const isSearchCircleShown = isConsentAccepted === undefined || (isNewsTab && !chat);
  useHomeToolbarLook(isActive ? (isSearchCircleShown ? 'circle' : 'hidden') : undefined);
  // Telegram's own swipe would close the Mini App in place of the swipe back
  const { disableSwipeToClose, enableSwipeToClose } = useTelegramMiniAppSwipeToClose(isActive && canGoBack);

  const {
    items, isUserChange, isCacheShown, hasMore, hasLoadFailed, loadErrorCode, isReadingCache, hasPageLoadFailed,
    isRetrying, activityLangKeys, loadMore, retry, removeThread, setThreadPinned, syncLoadedChat, releaseLoadedChat,
    scheduleRefresh,
  } = useAgentV2ThreadList({
    // The chats load without consent, as support needs none; the SDK answers once the list knows the consent
    isEnabled: isConsentAccepted !== undefined,
    isVisible: isActive && !isNewsTab && activeLevel === StackLevel.Root,
  });

  // A chat deleted on the other screen, as News's discussion in the Agent's list, leaves this one for the chat under
  // it or the root. The keys of the chats it closes are kept, so that a news link to a closed chat's news opens it
  // again while the screen has yet to render without it.
  const closedChatKeys = useRef(new Set<number>()).current;
  const swipeStartDeletionCountRef = useRef<number>();
  const closeChats = useLastCallback((deletions: AgentV2ThreadDeletion[]) => {
    const [keptChat, keptParentChat] = closeAgentV2DeletedChats(
      chat, parentChat, (selection) => getIsChatOfDeletions(selection, deletions),
    );
    if (keptChat !== chat) {
      if (chat) closedChatKeys.add(chat.key);
      setChat(keptChat);
    }
    if (keptParentChat !== parentChat) setParentChat(keptParentChat);
  });

  const closeDeletedChats = useLastCallback(() => {
    const deletions = getAgentV2ThreadDeletionsSince(seenThreadDeletionCountRef.current, screen);
    seenThreadDeletionCountRef.current = getAgentV2ThreadDeletionCount();
    if (!deletions.length) return;

    deletions.forEach(({ thread }) => removeThread(thread.id));
    closeChats(deletions);
  });

  // Deletions are applied in an effect, against the `chat` and `parentChat` of the last render. If the listener closed
  // the chats itself, two deletions before a render would read the same stale pair, and a chat closed by the first one
  // could come back with the second.
  const [threadDeletionCount, setThreadDeletionCount] = useState(getAgentV2ThreadDeletionCount);
  useEffect(() => subscribeToAgentV2ThreadDeletion(() => {
    setThreadDeletionCount(getAgentV2ThreadDeletionCount());
  }), []);

  // This runs before the effects that open a chat asked for, so that one asked for as the screen mounts stays
  useEffect(() => {
    closeDeletedChats();
  }, [closeDeletedChats, threadDeletionCount]);

  const visibleListItems = useMemo(() => (hiddenDeletingThreadIds.size
    ? items?.filter(({ thread }) => !hiddenDeletingThreadIds.has(thread.id))
    : items), [hiddenDeletingThreadIds, items]);
  const listComposerStatus = useAgentV2ComposerLimit(isConsentAccepted === true);
  const forceUpdate = useForceUpdate();

  // Each visit to News keeps the news that are new as it starts marked as new while the user stays in it. A visit goes
  // on in the other layout, and after a short look away at another tab or app; after a long one, News opens as a new
  // visit, on all news at the newest posts, as on iOS and Android.
  const isNewsVisitContinuedRef = useRef<boolean>();
  isNewsVisitContinuedRef.current ??= takeSwitchedVisit(screen);
  // The visit went on to the screen's mount in the other layout, which may mount before this one goes
  const isNewsVisitHandedOverRef = useRef(false);
  const chatRef = useRef(chat);
  chatRef.current = chat;

  // Starts the first visit, or a new one when the user comes back to the feed after a long while away. Returns whether
  // a new visit came after one.
  const continueNewsVisit = useLastCallback(() => {
    const visit = screenState.newsVisit;
    if (!visit) {
      screenState.newsVisit = {};
      return false;
    }

    const { leftAt } = visit;
    visit.leftAt = undefined;
    if (leftAt === undefined || Date.now() - leftAt < NEWS_NEW_VISIT_AWAY_MS) return false;

    screenState.newsVisit = {};
    screenState.newsView = undefined;
    screenState.newsExpandedKeys = undefined;
    getAgentV2LocalState().newsFeedAnchorOnMount = {};
    newsVisitKeyRef.current++;
    return true;
  });

  // Decided before News renders on screen, so that the feed neither shows the visit left nor reads the view it was on
  useSyncEffect(() => {
    if (!isNewsTab || !isActive) return undefined;

    if (isNewsVisitContinuedRef.current) {
      isNewsVisitContinuedRef.current = false;
      screenState.newsVisit!.leftAt = undefined;
    } else {
      // A discussion over the feed keeps the visit however long away, unless it closed meanwhile, as when deleted
      if (chatRef.current && screenState.newsVisit) screenState.newsVisit.leftAt = undefined;
      continueNewsVisit();
    }

    return () => {
      // The user left for another tab, rather than for the other layout
      if (!isNewsVisitHandedOverRef.current) screenState.newsVisit!.leftAt = Date.now();
    };
  }, [continueNewsVisit, isActive, isNewsTab, screenState]);

  // Each visit to News starts on all news, as on iOS and Android; the view picked goes on through the visit
  const newsView = screenState.newsView ?? 'all';
  const expandedNewsKeys = screenState.newsExpandedKeys ?? NO_POST_KEYS;
  // The feed needs no consent, only the SDK, which answers once the list knows the consent
  const newsFeed = useAgentNewsFeed({
    view: newsView,
    visit: screenState.newsVisit,
    isEnabled: isNewsTab && isConsentAccepted !== undefined,
    isActive,
    langCode: lang.code ?? 'en',
    isFeedVisible: isNewsTab && isActive && !chat,
  });

  // The app going to the background with the feed on screen leaves it too
  const isNewsFeedOnScreen = isNewsTab && isActive && !chat;
  const refreshNews = newsFeed.refresh;
  useEffect(() => {
    if (!isNewsFeedOnScreen) return undefined;

    function handleVisibilityChange() {
      if (document.hidden) {
        screenState.newsVisit!.leftAt = Date.now();
        return;
      }

      const isOnAllNews = !screenState.newsView || screenState.newsView === 'all';
      const isNewVisit = continueNewsVisit();
      if (isNewVisit) forceUpdate();
      // The feed reads its first page again as the app comes back, as on iOS and Android, once the consent is known.
      // From the digests, a new visit reads all news through its switch to them.
      if ((!isNewVisit || isOnAllNews) && isConsentAccepted !== undefined) refreshNews();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [continueNewsVisit, forceUpdate, isConsentAccepted, isNewsFeedOnScreen, refreshNews, screenState]);

  // Back from a discussion the feed reads its first page again, as each time it comes on screen on iOS and Android
  const isNewsDiscussionOnScreen = isNewsTab && isActive && Boolean(chat);
  const wasNewsDiscussionOnScreenRef = useRef(false);
  useEffect(() => {
    const wasNewsDiscussionOnScreen = wasNewsDiscussionOnScreenRef.current;
    wasNewsDiscussionOnScreenRef.current = isNewsDiscussionOnScreen;
    // The feed reads nothing before the consent is known
    if (wasNewsDiscussionOnScreen && isNewsFeedOnScreen && isConsentAccepted !== undefined) refreshNews();
  }, [isConsentAccepted, isNewsDiscussionOnScreen, isNewsFeedOnScreen, refreshNews]);

  const handleNewsViewChange = useLastCallback((view: AgentNewsFeedView) => {
    screenState.newsView = view;
    forceUpdate();
  });

  const handleExpandNewsPost = useLastCallback((key: string) => {
    screenState.newsExpandedKeys = new Set(screenState.newsExpandedKeys).add(key);
    forceUpdate();
  });

  useEffect(() => {
    const isClosingDeletedChat = chat && chat.key === confirmedDeletionRef.current?.chatKey;
    const savedChat = isClosingDeletedChat ? parentChat : chat;
    screenState.openChatOnMount = savedChat && rememberChat(savedChat);
    screenState.openParentChatOnMount = !isClosingDeletedChat && parentChat ? rememberChat(parentChat) : undefined;
    // A chat the user has left keeps nothing for later
    if (!chat || isClosingDeletedChat) screenState.chatSessionOnMount = undefined;
  }, [chat, parentChat, screenState]);

  useEffect(() => () => {
    confirmedDeletionRef.current?.modalClosed.resolve();
    confirmedDeletionRef.current = undefined;
  }, []);

  useAgentLayoutSwitch(() => {
    // The listener may still hear a switch in the frame after the screen went, whose state the other layout won't take
    if (!isActive) return;

    screenState.isConsentAcceptedOnSwitch = isConsentAccepted;
    screenState.isVisitOnSwitch = true;
    isNewsVisitHandedOverRef.current = true;
  }, isActive);

  const chatKey = chat?.key;
  const scrollToStartRequest = chat?.scrollToStartRequest;
  const chatSession = useMemo<AgentConversationSessionStore | undefined>(() => (chatKey === undefined ? undefined : {
    scrollToStartRequest,
    // Read as the chat mounts
    get initial() {
      const kept = screenState.chatSessionOnMount;
      return kept?.chatKey === chatKey ? kept.session : undefined;
    },
    save: (session) => {
      if (screenState.openChatOnMount?.key === chatKey) screenState.chatSessionOnMount = { chatKey, session };
    },
  }), [chatKey, screenState, scrollToStartRequest]);

  // The app takes the agent's background while the section is on screen. Only the Agent or News on screen sets it, as
  // the one left may update after it.
  useLayoutEffect(() => {
    if (!isActive) return undefined;

    addExtraClass(document.documentElement, 'is-agent-active');
    return () => {
      removeExtraClass(document.documentElement, 'is-agent-active');
    };
  }, [isActive]);

  // The chat on screen is read, and its answers do not mark it
  const shownThreadId = isActive && !chat?.isUnreadStateUnknown ? chat?.threadId : undefined;
  useEffect(() => {
    if (!shownThreadId) return undefined;

    markAgentThreadShown(shownThreadId);
    return () => markAgentThreadHidden(shownThreadId);
  }, [shownThreadId]);

  const openThreadId = chat?.threadId;
  useEffect(() => {
    if (!openThreadId) return undefined;

    return () => releaseLoadedChat(openThreadId);
  }, [openThreadId, releaseLoadedChat]);

  function createChat(
    target: AgentV2ChatTarget,
    options: ChatOpeningOptions = {},
  ): ChatSelection {
    chatKeyRef.current += 1;
    const threadId = target.kind === 'thread' ? target.threadId : undefined;
    const thread = threadId ? findListThread(threadId) : undefined;
    // A chat the list marks as unread opens at the first message the user has not seen
    const isUnreadStateUnknown = isCacheShown && Boolean(thread);
    const unreadStart = !isUnreadStateUnknown && thread ? getAgentThreadUnreadStart(thread) : undefined;
    return {
      key: chatKeyRef.current, target, threadId, thread, isUnreadStateUnknown,
      ...(unreadStart !== undefined && { unreadStart }), ...options,
    };
  }

  const openChat = useLastCallback((
    target: AgentV2ChatTarget,
    options: ChatOpeningOptions = {},
  ) => {
    setChat(createChat(target, options));
  });

  const goBack = useLastCallback(() => {
    if (!chat || chat.key === confirmedDeletionRef.current?.chatKey) return;

    // A headline's discussion gives way to its digest's, with the focus on the headline
    if (parentChat) {
      setChat(parentChat);
      setParentChat(undefined);
      returnFocusRef.current = {
        level: activeLevel - 1,
        selector: `[data-agent-chat-key="${parentChat.key}"] [data-agent-news-digest-headline="${chat.newsEventId}"]`,
      };
      return;
    }

    setChat(undefined);
    // The feed under a discussion comes back where it was left, with the focus on the digest's headline that opened
    // the discussion, or on the post it is about
    if (isNewsTab && chat.newsDigestId !== undefined) {
      returnFocusRef.current = {
        level: StackLevel.Root,
        selector: `[data-agent-news-digest-id="${CSS.escape(chat.newsDigestId)}"] `
          + `[data-agent-news-digest-headline="${chat.newsEventId}"]`,
      };
    } else if (isNewsTab && chat.newsEventId !== undefined) {
      returnFocusRef.current = {
        level: StackLevel.Root,
        selector: `[data-agent-news-event-id="${chat.newsEventId}"] [data-agent-news-discuss]`,
      };
    } else if (!isNewsTab && chat.threadId) {
      returnFocusRef.current = {
        level: StackLevel.Root, selector: `[data-agent-v2-thread-id="${CSS.escape(chat.threadId)}"]`,
      };
    }
  });

  const handleReselect = useLastCallback(() => {
    if (chat && chat.key === confirmedDeletionRef.current?.chatKey) return;

    if (!isNewsTab && !chat) {
      reselectThreadListRef.current?.();
      return;
    }

    setChat(undefined);
    setParentChat(undefined);
    // The screen under the chat takes the tap once it shows again: the list keeps composing a new chat for a moment
    // after a chat covers it, and ends it then
    requestAfterRender(() => (isNewsTab ? scrollNewsToLatestRef : reselectThreadListRef).current?.());
  });

  useLayoutEffect(() => {
    if (!reselectRef || !isActive) return undefined;

    reselectRef.current = handleReselect;
    return () => {
      reselectRef.current = undefined;
    };
  }, [handleReselect, isActive, reselectRef]);

  useEffect(() => {
    const returnFocus = returnFocusRef.current;
    if (!isActive || !returnFocus || activeLevel !== returnFocus.level) return;

    returnFocusRef.current = undefined;
    focusOnReturn(stackRef, returnFocus.selector);
  }, [activeLevel, isActive]);

  // A read of the consent that failed on this visit, which drops a request from Settings that waits for the consent
  const [hasConsentReadFailed, setHasConsentReadFailed] = useState(false);
  useEffect(() => {
    if (!isActive || isConsentAccepted !== undefined) return undefined;

    const unsubscribe = subscribeToAgentV2Consent(setIsConsentAccepted, () => setHasConsentReadFailed(true));
    return () => {
      unsubscribe();
      setHasConsentReadFailed(false);
    };
  }, [isActive, isConsentAccepted]);

  // Back from the list or the feed leaves the section; a chat opened over them handles back itself
  useHistoryBack({
    isActive: isActive && activeLevel === StackLevel.Root && isConsentAccepted !== undefined,
    onBack: switchToWallet,
  });

  useEffect(() => {
    if (!isActive || !canGoBack) return undefined;

    return captureKeyboardListeners({
      onEsc: { handler: goBack, shouldPreventDefault: IS_EXTENSION },
    });
  }, [canGoBack, goBack, isActive]);

  const handleSwipeBack = useLastCallback(() => {
    if (!canGoBack || (chat && chat.key === confirmedDeletionRef.current?.chatKey)) return;

    swipedScreensRef.current = { chat, parentChat };
    swipeStartDeletionCountRef.current = getAgentV2ThreadDeletionCount();
    disableSwipeToClose();
    goBack();
  });

  const handleSwipeCancel = useLastCallback(() => {
    const swipedScreens = swipedScreensRef.current;
    swipedScreensRef.current = undefined;
    if (swipedScreens) {
      setChat(swipedScreens.chat);
      setParentChat(swipedScreens.parentChat);
    }
    enableSwipeToClose();
  });

  // The stack settles a cancelled swipe as the screens it swiped from come back, so a chat deleted meanwhile comes back
  // with them, and leaves right after
  useEffect(() => {
    const swipeStartDeletionCount = swipeStartDeletionCountRef.current;
    if (swipeStartDeletionCount === undefined || swipedScreensRef.current) return;

    swipeStartDeletionCountRef.current = undefined;
    const deletions = getAgentV2ThreadDeletionsSince(swipeStartDeletionCount, screen);
    if (deletions.length) closeChats(deletions);
  }, [chat, closeChats, parentChat, screen]);

  // The capture outlives the screens a swipe changes, so that the gesture it follows goes on. The list itself has
  // nothing to go back to, and its rows have swipe actions of their own.
  useEffect(() => {
    if (!IS_TOUCH_ENV || !isActive) return undefined;

    // A pushed screen comes in from the inline end, so going back follows the finger toward it
    return captureControlledSwipe(stackRef.current!, {
      ...(lang.isRtl ? { onSwipeLeftStart: handleSwipeBack } : { onSwipeRightStart: handleSwipeBack }),
      onCancel: handleSwipeCancel,
      excludedSelector: SWIPE_EXCLUDED_SELECTOR,
    });
  }, [handleSwipeBack, handleSwipeCancel, isActive, lang.isRtl]);

  const handleSelect = useLastCallback((threadId: string) => {
    openChat({ kind: 'thread', threadId });
  });

  const handleStartChat = useLastCallback((
    text: string, isInPlace: boolean, hintEntryPoint?: AgentV2StarterHintEntryPoint,
  ) => {
    openChat({ kind: 'new' }, { initialMessage: text, initialHintEntryPoint: hintEntryPoint });
    setIsInPlacePush(isInPlace);
  });

  // The stack takes the cross-fade for this one push; going back slides as usual
  useEffect(() => {
    if (isInPlacePush) setIsInPlacePush(false);
  }, [isInPlacePush]);

  const handleAnswerChange = useLastCallback((threadId: string, activityLangKey: string | undefined) => {
    syncLoadedChat(threadId, activityLangKey);
    if (activityLangKey && !answeredThreadIds.has(threadId)) {
      setAnsweredThreadIds(new Set(answeredThreadIds).add(threadId));
    }
  });

  // A news card offers to continue its discussion once the user has written in it
  const continuedThreadIds = useMemo(() => {
    const threadIds = new Set(answeredThreadIds);
    items?.forEach(({ thread }) => {
      if (getIsAgentV2ThreadStarted(thread)) threadIds.add(thread.id);
    });
    return threadIds;
  }, [answeredThreadIds, items]);

  const handleOpenNewsDiscussion = useLastCallback((
    eventId: number, item?: AgentNewsFeedItemV2, cardElement?: HTMLElement, digestId?: string,
  ) => {
    // Taps on the feed while a discussion slides in over it are ignored
    if (chat || !newsFeed.locale) return;

    setParentChat(undefined);
    openNewsDiscussion(eventId, newsFeed.locale, item, cardElement, { newsDigestId: digestId });
  });

  function openNewsDiscussion(
    eventId: number,
    locale: AgentNewsFeedLocaleV2,
    item?: AgentNewsFeedItemV2,
    cardElement?: HTMLElement,
    options: Pick<ChatOpeningOptions, 'newsDigestId' | 'scrollToStartRequest'> = {},
  ) {
    const discussion = item?.discussion;
    const threadId = discussion?.threadId;
    const isContinued = Boolean(threadId && continuedThreadIds.has(threadId));
    // The card flies into a discussion the user has not written in, which starts with the news post alone. The
    // feed's copy of the news shows that post, under its name and date, from the first frame, as it lands.
    if (cardElement && !isContinued && getCanAnimate()) {
      startAgentNewsCardFlight(cardElement, getAgentNewsPostKey({ eventId }));
    }
    const preview = item && !isContinued ? buildAgentNewsPreviewCard(item) : undefined;
    // A listed discussion opens by its thread; other discussions resolve through their news identity
    if (threadId && findListThread(threadId)) {
      openChat(
        { kind: 'thread', threadId, preview, isNews: true, newsLocale: locale },
        { newsEventId: eventId, ...options },
      );
      return;
    }
    openChat({
      kind: 'news',
      news: { eventId, locale },
      preview,
      ...(item && !discussion && { shouldDeferCreation: true, discussionNaming: item.discussionNaming }),
    }, { newsEventId: eventId, ...options });
  }

  const handleOpenDiscussion = useLastCallback((item: AgentNewsFeedItemV2, cardElement?: HTMLElement) => {
    handleOpenNewsDiscussion(item.eventId, item, cardElement);
  });

  const handleOpenDigestNews = useLastCallback((eventId: number, digestId: string) => {
    handleOpenNewsDiscussion(eventId, findFeedNewsItem(eventId), undefined, digestId);
  });

  // A headline of the digest's post opens its news item's discussion over the digest's, as on iOS and Android
  const handleOpenPostDigestNews = useLastCallback((eventId: number, digestId: string) => {
    if (!chat || parentChat) return;

    setParentChat(chat);
    openNewsDiscussion(eventId, getDiscussionLocale(), findFeedNewsItem(eventId), undefined, {
      newsDigestId: digestId,
    });
  });

  // A news link opens its discussion in place of the one on screen, over the feed, as Discuss does. The news's own
  // discussion on screen keeps its draft and returns to the post.
  const openRequestedNewsDiscussion = useLastCallback((eventId: number) => {
    if (chat?.newsEventId === eventId && !closedChatKeys.has(chat.key)) {
      setChat({ ...chat, scrollToStartRequest: (chat.scrollToStartRequest ?? 0) + 1 });
      return;
    }

    setParentChat(undefined);
    openNewsDiscussion(eventId, getDiscussionLocale(), findFeedNewsItem(eventId), undefined, {
      scrollToStartRequest: 1,
    });
  });

  useEffect(() => {
    if (!isNewsTab || !isActive || !newsDiscussionRequest) return;

    clearAgentNewsDiscussionRequest({ request: newsDiscussionRequest });
    openRequestedNewsDiscussion(newsDiscussionRequest.eventId);
  }, [clearAgentNewsDiscussionRequest, isActive, isNewsTab, newsDiscussionRequest, openRequestedNewsDiscussion]);

  // A discussion opens also before the feed loads, or when it fails to, so the language can't wait for it
  function getDiscussionLocale() {
    return newsFeed.locale ?? getAgentNewsFeedLocale(lang.code ?? 'en');
  }

  function findFeedNewsItem(eventId: number) {
    const item = newsFeed.allItems?.find((entry) => entry.kind === 'news' && entry.eventId === eventId);
    return item?.kind === 'news' ? item : undefined;
  }

  const handleOpenDigestDiscussion = useLastCallback((id: string, cardElement?: HTMLElement) => {
    if (chat) return;
    const digest = newsFeed.items?.find((entry) => entry.kind === 'digest' && entry.id === id);
    const threadId = digest?.discussion?.threadId;
    setParentChat(undefined);
    const isContinued = Boolean(threadId && continuedThreadIds.has(threadId));
    // As a news post, the digest flies into the post of a discussion the user has not written in, when it opens over
    // the feed
    if (cardElement && !isContinued && getCanAnimate()) {
      startAgentNewsCardFlight(cardElement, getAgentNewsPostKey({ id }));
    }
    // The discussion shows the digest's post from the feed's copy of it until its thread comes
    const digestPreview = digest?.kind === 'digest' && !isContinued ? {
      id, windowEnd: digest.deliveredAt, total: digest.total, top: digest.top,
    } : undefined;
    const digestLook = newsView === 'digests' && { isFromDigestsView: true };
    if (threadId && findListThread(threadId)) {
      openChat({
        kind: 'thread', threadId, isNews: true, digestPreview, ...digestLook,
      });
      return;
    }
    openChat({
      kind: 'digest',
      digest: { id },
      digestPreview,
      ...digestLook,
      ...(digest?.kind === 'digest' && !digest.discussion && {
        shouldDeferCreation: true, discussionFollowups: digest.discussionFollowups,
      }),
    });
  });

  // A chat reports its thread by its key, so a chat sliding away cannot rename the one that replaced it. A chat that a
  // swipe back is taking away keeps the thread in case the swipe is cancelled and the chat comes back.
  const handleThreadResolved = useLastCallback((key: number, threadId: string, target?: AgentV2ChatTarget) => {
    if (pendingDeletionKeys.has(key)) return;

    const swipedScreens = swipedScreensRef.current;
    const selection = [chat, parentChat, swipedScreens?.chat, swipedScreens?.parentChat]
      .find((screen) => screen?.key === key);
    const resolvedTarget = target ?? selection?.target;
    if (resolvedTarget?.kind === 'news') newsFeed.markDiscussion(resolvedTarget.news.eventId, { threadId });
    if (resolvedTarget?.kind === 'digest') newsFeed.markDigestDiscussion(resolvedTarget.digest.id, { threadId });
    if (!selection) return;

    const resolveThread = (screen?: ChatSelection) => (screen?.key === key ? { ...screen, threadId } : screen);
    if (swipedScreens) {
      swipedScreensRef.current = {
        ...swipedScreens, chat: resolveThread(swipedScreens.chat), parentChat: resolveThread(swipedScreens.parentChat),
      };
    }
    setChat(resolveThread);
    setParentChat(resolveThread);
  });

  const handleInitialMessageSent = useLastCallback((key: number) => {
    if (screenState.openChatOnMount?.key === key) {
      screenState.openChatOnMount = {
        ...screenState.openChatOnMount,
        initialMessage: undefined,
        initialHintEntryPoint: undefined,
        shouldRequestSupport: undefined,
      };
    }
    setChat((current) => (current?.key === key
      ? {
        ...current, initialMessage: undefined, initialHintEntryPoint: undefined, shouldRequestSupport: undefined,
      } : current));
  });

  // The "New" line stays at the same message when the chat mounts again, as after the app switches layouts
  const handleUnreadStartResolved = useLastCallback((key: number, unreadStart: number) => {
    setChat((current) => (current?.key === key ? { ...current, unreadStart } : current));
  });

  // The chat keeps its thread as last loaded, so that it opens again with its name, as after the app switches layouts
  const handleThreadLoaded = useLastCallback((thread: AgentThreadSummaryV2) => {
    setChat((current) => (
      current?.threadId === thread.id && (current.isUnreadStateUnknown || current.thread !== thread) ? {
        ...current,
        thread,
        unreadStart: current.isUnreadStateUnknown ? getAgentThreadUnreadStart(thread) : current.unreadStart,
        isUnreadStateUnknown: false,
      } : current
    ));
  });

  const handleThreadNotFound = useLastCallback(() => {
    const threadId = chat?.threadId;
    if (threadId) {
      forgetThread(threadId);
      // The other screen would find the chat gone too, so it leaves it at once
      announceAgentV2ThreadDeletion({ id: threadId }, screen);
    }
    goBack();
  });

  // The consent is asked in a sheet at the first thing the user does that sends something to the Agent, which waits
  // for Allow; closing the sheet drops it, and the next one asks again
  const [isConsentSheetOpen, setIsConsentSheetOpen] = useState(false);
  const [isAllowingConsent, setIsAllowingConsent] = useState(false);
  const consentActionRef = useRef<NoneToVoidFunction>();
  const consentDeclineRef = useRef<NoneToVoidFunction>();
  // The field a question was sent from, which gets its focus and keyboard back if the sheet closes without consent
  const consentFieldRef = useRef<HTMLElement>();
  // A request the sheet still asks for when the Agent goes is declined, so its chat does not wait for it
  useEffect(() => () => consentDeclineRef.current?.(), []);

  const requestConsent = useLastCallback((
    action: NoneToVoidFunction, field?: HTMLElement, onDecline?: NoneToVoidFunction,
  ) => {
    if (isConsentAccepted) {
      action();
      return;
    }

    // A request that the sheet asks for in place of another declines that one
    const replacedDecline = consentDeclineRef.current;
    consentActionRef.current = action;
    consentFieldRef.current = field;
    consentDeclineRef.current = onDecline;
    replacedDecline?.();
    // The keyboard goes before the sheet comes, so the whole sheet shows without moving under it
    const { activeElement } = document;
    if (!(activeElement instanceof HTMLElement) || !activeElement.matches('input, textarea')) {
      setIsConsentSheetOpen(true);
      return;
    }
    activeElement.blur();
    openAfterKeyboard(() => {
      if (consentActionRef.current === action) setIsConsentSheetOpen(true);
    });
  });

  // Contact Support under the list asks before it opens the chat support has, or a new chat that calls it, and needs
  // no consent to the Agent
  const supportHandoff = useAgentSupportHandoff(isActive && isSupportConfigured);
  const supportStatus = supportHandoff?.status;
  const isSupportEntryVisible = isSupportConfigured && supportStatus !== undefined && supportStatus !== 'disabled';
  const isSupportUnavailable = !isSupportConfigured || supportStatus === 'disabled';
  const hasSupportHandoffCheckFailed = supportHandoff?.requestState === 'failed';
  const canRequestSupportEntry = isSupportEntryVisible && supportHandoff?.requestState === 'resolved';
  const canRequestSupport = canRequestSupportEntry && isConsentAccepted !== undefined && !hasLoadFailed
    && getCanRequestAgentV2SupportFromList(items);
  const [isSupportRequestOpen, openSupportRequest, closeSupportRequest] = useFlag();
  // The button the sheet opened from, whose entry point the config can take away while the sheet asks
  const [supportRequestEntryPoint, setSupportRequestEntryPoint] = useState<AgentListSupportEntryPoint>();
  const isListSupportEntryPointEnabled = (entryPoint: AgentListSupportEntryPoint) => (
    entryPoint === 'agentChatListHint' ? isSupportHintEnabled : isSupportHeadsetEnabled
  );
  const isSupportRequestEntryPointEnabled = !supportRequestEntryPoint
    || isListSupportEntryPointEnabled(supportRequestEntryPoint);
  useEffect(() => {
    if (!isSupportEntryVisible || hasSupportHandoffCheckFailed || !isSupportRequestEntryPointEnabled) {
      closeSupportRequest();
    }
  }, [closeSupportRequest, isSupportEntryVisible, hasSupportHandoffCheckFailed, isSupportRequestEntryPointEnabled]);
  const [isSupportRequestPending, setIsSupportRequestPending] = useState(false);
  // Contact Support among the list's suggestions, which a new chat's request grows out of
  const supportHintRef = useRef<HTMLElement>();
  const handleRequestSupportFromList = useLastCallback((
    button: HTMLElement, entryPoint: AgentListSupportEntryPoint,
  ) => {
    if (!canRequestSupportEntry || !isListSupportEntryPointEnabled(entryPoint)) return;
    supportHintRef.current = button;
    setSupportRequestEntryPoint(entryPoint);
    openSupportRequest();
  });
  const confirmSupportRequest = useLastCallback(() => {
    if (!canRequestSupport || !isSupportRequestEntryPointEnabled) return;
    setIsSupportRequestPending(true);
  });
  // Settings confirms the request before opening the Agent. The request stays in the global state until the server's
  // list comes, so switching the account or the section drops it. Support turning off in the config or on the server
  // sends the user to Telegram support instead, and a consent that fails to load cancels it. A list that failed before
  // the request loads again for it, and only a failure after the request cancels it. The global state decides, as for
  // the chat requests below.
  const supportOpenRequest = openRequest && 'isSupportRequest' in openRequest ? openRequest : undefined;
  const seenSupportOpenRequestRef = useRef<AgentOpenRequest>();
  useEffect(() => {
    if (!isActive || !supportOpenRequest || supportOpenRequest !== getGlobal().agentOpenRequest) return;
    const isNewRequest = seenSupportOpenRequestRef.current !== supportOpenRequest;
    seenSupportOpenRequestRef.current = supportOpenRequest;
    if (isSupportUnavailable) {
      clearAgentOpenRequest();
      openTelegramSupport();
      return;
    }
    if (hasSupportHandoffCheckFailed || (isConsentAccepted === undefined && hasConsentReadFailed)) {
      clearAgentOpenRequest();
      showError({ error: 'An error occurred' });
      return;
    }
    if (hasLoadFailed) {
      if (isNewRequest) {
        retry();
        return;
      }
      if (isRetrying) return;
      clearAgentOpenRequest();
      showError({ error: 'An error occurred' });
      return;
    }
    if (!canRequestSupport || isCacheShown) return;
    clearAgentOpenRequest();
    // The chat opens right over the list, as a chat requested from outside the Agent does
    setParentChat(undefined);
    supportHintRef.current = undefined;
    confirmSupportRequest();
  }, [
    canRequestSupport, clearAgentOpenRequest, confirmSupportRequest, hasConsentReadFailed, hasLoadFailed,
    hasSupportHandoffCheckFailed, isActive, isCacheShown, isConsentAccepted, isRetrying, isSupportUnavailable,
    retry, showError, supportOpenRequest,
  ]);
  useEffect(() => {
    if (!isSupportRequestPending) return;
    // Drop the request if support becomes unavailable, which leaves it to Telegram support, or the list fails to load
    if (!isActive || isSupportUnavailable || hasSupportHandoffCheckFailed || hasLoadFailed) {
      setIsSupportRequestPending(false);
      supportHintRef.current = undefined;
      if (!isActive) return;
      if (isSupportUnavailable) openTelegramSupport();
      else showError({ error: 'An error occurred' });
      return;
    }
    // Cached rows may miss the chat support has, so the request waits for the server's list
    if (!canRequestSupport || !items || isCacheShown) return;
    setIsSupportRequestPending(false);
    const supportHint = supportHintRef.current;
    supportHintRef.current = undefined;
    requestAgentV2Support(items, openChat, () => {
      // A new chat's request grows out of Contact Support, as a suggestion's question does
      if (supportHint?.isConnected) startOpeningSuggestionMorph(supportHint, getAgentV2SupportRequestText(lang));
    });
  }, [
    canRequestSupport, hasLoadFailed, hasSupportHandoffCheckFailed, isActive, isCacheShown, isSupportRequestPending,
    isSupportUnavailable, items, lang, openChat, showError,
  ]);

  const handleConsentClose = useLastCallback(() => {
    const onDecline = consentDeclineRef.current;
    consentActionRef.current = undefined;
    consentDeclineRef.current = undefined;
    setIsConsentSheetOpen(false);
    consentFieldRef.current?.focus();
    consentFieldRef.current = undefined;
    onDecline?.();
  });

  const handleConsentAllow = useLastCallback(async () => {
    if (isAllowingConsent) return;

    setIsAllowingConsent(true);
    const isAccepted = await callApi('acceptAgentV2Consent');
    setIsAllowingConsent(false);
    if (isAccepted !== true) {
      showError({ error: 'An error occurred' });
      return;
    }

    const action = consentActionRef.current;
    consentActionRef.current = undefined;
    consentDeclineRef.current = undefined;
    consentFieldRef.current = undefined;
    setIsConsentAccepted(true);
    setIsConsentSheetOpen(false);
    action?.();
  });

  // A chat requested from outside the Agent, as from the search, opens once the consent is known, as a row or a
  // suggestion of the list opens it. It opens right over the list: a digest's discussion under the chat on screen is
  // dropped, so Back leads to the list. The request is cleared as it is taken, so the chat does not open
  // again as the chats mount again, as when the app switches layouts. The global state decides, because the prop may
  // still hold a request taken here while the app defers its containers' updates during an animation.
  useEffect(() => {
    if (!isActive || isConsentAccepted === undefined || !openRequest || 'isSupportRequest' in openRequest) return;
    if (openRequest !== getGlobal().agentOpenRequest) return;

    clearAgentOpenRequest();
    setParentChat(undefined);
    if ('threadId' in openRequest) {
      if (openRequest.threadId !== chat?.threadId) handleSelect(openRequest.threadId);
      return;
    }

    // A question that the user does not allow returns to the search it came from, which keeps it as typed
    const { message, hintEntryPoint } = openRequest;
    requestConsent(() => handleStartChat(message, false, hintEntryPoint), undefined, resumeSearch);
  }, [
    chat?.threadId, clearAgentOpenRequest, handleSelect, handleStartChat, isActive, isConsentAccepted, openRequest,
    requestConsent, resumeSearch,
  ]);

  // The row moves at once, and back if the server refuses
  const handleTogglePin = useLastCallback(async (thread: AgentThreadSummaryV2) => {
    const isPinned = !thread.isPinned;
    setThreadPinned(thread.id, isPinned);
    const result = await callApi('updateAgentV2Thread', thread.id, { isPinned });
    if (!result?.ok) {
      setThreadPinned(thread.id, Boolean(thread.isPinned));
      showError({ error: 'An error occurred' });
    }
    scheduleRefresh();
  });

  const handleRenameClose = useLastCallback(() => {
    setRenamingThread(undefined);
  });

  const handleRenameSave = useLastCallback(async (thread: AgentThreadSummaryV2, title: string) => {
    const result = await callApi('updateAgentV2Thread', thread.id, { title });
    if (!result?.ok) showError({ error: 'An error occurred' });
  });

  const handleDeleteClose = useLastCallback(() => {
    deletingChatRef.current = undefined;
    setDeletingThread(undefined);
    setDeletingOpeningChatKey(undefined);
  });

  const handleDeleteCloseAnimationEnd = useLastCallback(() => {
    const deletion = confirmedDeletionRef.current;
    confirmedDeletionRef.current = undefined;
    if (chat && chat.key === deletion?.chatKey) goBack();
    deletion?.modalClosed.resolve();
  });

  const handleListDelete = useLastCallback((thread: AgentThreadSummaryV2) => {
    if (!confirmedDeletionRef.current) setDeletingThread(thread);
  });

  const handleChatDelete = useLastCallback((
    thread: AgentThreadSummaryV2 | undefined,
    cancelPendingRequests: () => Promise<string | undefined>,
  ) => {
    if (!chat || confirmedDeletionRef.current) return;
    deletingChatRef.current = { key: chat.key, cancelPendingRequests };
    setDeletingThread(thread);
    setDeletingOpeningChatKey(thread ? undefined : chat?.key);
  });

  const handleDeleteConfirm = useLastCallback((thread?: AgentThreadSummaryV2) => {
    if (confirmedDeletionRef.current) return;

    const deletingChat = deletingChatRef.current;
    const deletingChatKey = deletingChat?.key;
    if (deletingChatKey !== undefined) pendingDeletionKeys.add(deletingChatKey);
    const pendingThreadId = deletingChat?.cancelPendingRequests();
    const id = thread?.id ?? (chat?.key === deletingOpeningChatKey ? chat?.threadId : undefined);
    const modalClosed = new Deferred();
    confirmedDeletionRef.current = { modalClosed };
    handleDeleteClose();
    if (chat && (chat.key === deletingChatKey || (id && chat.threadId === id))) {
      // A layout switch during the fade restores the screen we are about to return to.
      screenState.openChatOnMount = parentChat && rememberChat(parentChat);
      screenState.openParentChatOnMount = undefined;
      screenState.chatSessionOnMount = undefined;
      if (getGlobal().settings.animationLevel === ANIMATION_LEVEL_MIN) goBack();
      else confirmedDeletionRef.current.chatKey = chat.key;
    }
    // A row off screen leaves before the list is revealed. Only a row on the current list can turn to dust.
    if (id) void deleteThread(id, !deletingChat && isActive && activeLevel === StackLevel.Root, modalClosed.promise);
    void pendingThreadId?.then((resolvedId) => {
      pendingDeletionKeys.delete(deletingChatKey!);
      if (!id && resolvedId) void deleteThread(resolvedId, false, modalClosed.promise);
    });
  });

  async function deleteThread(id: string, shouldDissolveRow: boolean, modalClosed: Promise<void>) {
    // A full sign-out replaces `localState` with a fresh one for the wallets signed in next. A deletion started before
    // the sign-out, even one that gets its thread id only afterwards, leaves that state alone and shows no error.
    const getIsSignedOut = () => getAgentV2LocalState() !== localState;
    if (deletingThreadIds.has(id) || getIsSignedOut()) return;

    holdAgentV2BackgroundQueue(id);
    deletingThreadIds.add(id);
    const setDeletingRows = shouldDissolveRow ? setDissolvingThreadIds : setHiddenDeletingThreadIds;
    setDeletingRows((current) => new Set([...current, id]));
    // The chat's place holds while most of its dust drifts off, so the chats that stay don't run into it
    const closesGapAt = shouldDissolveRow ? Date.now() + getSnapGapCloseDelay(getSnapEffectKind(getCanAnimate())) : 0;
    const result = await callApi('deleteAgentV2Thread', id).catch(() => undefined);
    if (getIsSignedOut()) return;

    if (result?.ok) {
      dropAgentV2BackgroundQueue(id);
      forgetRecentAgentChat(id);
      // The other screen closes the chat as soon as it is gone, while its row here turns to dust
      const thread = findListThread(id) ?? [chat, parentChat].find((selection) => selection?.threadId === id)?.thread;
      announceAgentV2ThreadDeletion({ id, newsEventId: thread?.news?.eventId, digestId: thread?.digest?.id }, screen);
      if (shouldDissolveRow) await pause(Math.max(0, closesGapAt - Date.now()));
    }
    deletingThreadIds.delete(id);
    if (result?.ok && !getIsSignedOut()) handleThreadDeleted(id);
    setDeletingRows((current) => new Set([...current].filter((threadId) => threadId !== id)));
    if (!result?.ok) {
      forgetAgentV2ThreadDeletion(id);
      // The error is a modal too, so let the confirmation finish closing first.
      await modalClosed;
      if (!getIsSignedOut()) showError({ error: 'An error occurred' });
    }
  }

  // Runs after the request, against the chat shown by then
  const handleThreadDeleted = useLastCallback((threadId: string) => {
    forgetThread(threadId);
    if (parentChat?.threadId === threadId) setParentChat(undefined);
    if (chat?.threadId === threadId) goBack();
  });

  function forgetThread(threadId: string) {
    forgetRecentAgentChat(threadId);
    removeThread(threadId);
    newsFeed.removeDiscussion(threadId);
  }

  function findListThread(threadId: string) {
    return items?.find((item) => item.thread.id === threadId)?.thread;
  }

  function renderChat(selection: ChatSelection, isScreenActive: boolean) {
    return (
      <div
        key={`chat-${selection.key}`}
        className={styles.chat}
        inert={!isScreenActive}
        data-agent-chat-key={selection.key}
      >
        <AgentV2Classic
          isActive={isActive && isScreenActive}
          isSupportEntryVisible={canRequestSupportEntry}
          chatKey={selection.key}
          target={selection.target}
          initialMessage={selection.initialMessage}
          initialHintEntryPoint={selection.initialHintEntryPoint}
          shouldRequestSupport={selection.shouldRequestSupport}
          initialThread={selection.thread}
          unreadStart={selection.unreadStart}
          isUnreadStateUnknown={selection.isUnreadStateUnknown}
          session={selection.key === chatKey ? chatSession : undefined}
          onInitialMessageSent={handleInitialMessageSent}
          onUnreadStartResolved={handleUnreadStartResolved}
          onScroll={onScroll}
          onBack={canGoBack ? goBack : undefined}
          onSelectThread={handleSelect}
          onThreadResolved={handleThreadResolved}
          // Only the chat on screen reports what it loads. A chat that slides away stays mounted until its animation
          // ends, and the handlers would apply its thread to the chat that replaced it.
          onThreadLoaded={selection.key === chatKey ? handleThreadLoaded : undefined}
          onThreadNotFound={selection.key === chatKey ? handleThreadNotFound : undefined}
          onAnswerChange={handleAnswerChange}
          onOpenDigestNews={selection.key === chatKey ? handleOpenPostDigestNews : undefined}
          onDelete={handleChatDelete}
          hasConsent={Boolean(isConsentAccepted)}
          onRequestConsent={requestConsent}
        />
      </div>
    );
  }

  function renderFeed(isScreenActive: boolean) {
    return (
      <div className={styles.feedLevel} inert={!isScreenActive}>
        <AgentNewsFeed
          key={`${newsView}-${newsVisitKeyRef.current}`}
          view={newsView}
          onViewChange={handleNewsViewChange}
          isActive={isActive && isScreenActive}
          items={newsFeed.items}
          allItems={newsFeed.allItems}
          locale={newsFeed.locale}
          unreadEventId={newsFeed.unreadEventId}
          unreadDigestId={newsFeed.unreadDigestId}
          hasMore={newsFeed.hasMore}
          isLoading={newsFeed.isLoading}
          isLoadingMore={newsFeed.isLoadingMore}
          hasOlderPageFailed={newsFeed.hasOlderPageFailed}
          isLookingForDigests={newsFeed.isLookingForDigests}
          errorCode={newsFeed.errorCode}
          continuedThreadIds={continuedThreadIds}
          expandedKeys={expandedNewsKeys}
          scrollToLatestRef={reselectRef ? scrollNewsToLatestRef : undefined}
          onExpand={handleExpandNewsPost}
          onRetry={newsFeed.refresh}
          onLoadMore={newsFeed.loadMore}
          onDigestReached={newsFeed.markDigestReached}
          onOpenDiscussion={handleOpenDiscussion}
          onOpenNewsDiscussion={handleOpenDigestNews}
          onOpenDigestDiscussion={handleOpenDigestDiscussion}
        />
      </div>
    );
  }

  function renderList(isScreenActive: boolean) {
    return (
      <AgentThreadList
        isActive={isActive && isScreenActive}
        isAgentActive={isActive}
        items={visibleListItems}
        isUserChange={isUserChange}
        dissolvingThreadIds={dissolvingThreadIds}
        hasMore={hasMore}
        hasLoadFailed={hasLoadFailed}
        loadErrorCode={loadErrorCode}
        isReadingCache={isReadingCache}
        hasPageLoadFailed={hasPageLoadFailed}
        isRetrying={isRetrying}
        activityLangKeys={activityLangKeys}
        isDictationHeld={!isConsentAccepted}
        composerStatus={listComposerStatus}
        reselectRef={reselectRef ? reselectThreadListRef : undefined}
        onSelect={handleSelect}
        onStartChat={handleStartChat}
        onRequestConsent={requestConsent}
        onRequestSupport={isSupportEntryVisible ? handleRequestSupportFromList : undefined}
        canRequestSupport={canRequestSupport}
        isSupportHintHidden={!isSupportHintEnabled}
        isSupportHeadsetHidden={!isSupportHeadsetEnabled}
        onLoadMore={loadMore}
        onRetry={retry}
        onRename={setRenamingThread}
        onTogglePin={handleTogglePin}
        onDelete={handleListDelete}
      />
    );
  }

  // The screen of each level; a level that is not shown keeps the one it showed last, which an outgoing screen
  // needs for its animation
  function renderScreen(isScreenActive: boolean, _isFrom: boolean, level: StackLevel) {
    if (level === StackLevel.Root) {
      if (isNewsTab) return renderFeed(isScreenActive);

      return (
        <div className={styles.listLevel}>
          {renderList(isScreenActive)}
        </div>
      );
    }

    return renderChatLevel(isScreenActive, level);
  }

  function renderChatLevel(isScreenActive: boolean, level: StackLevel) {
    const selection = (parentChat ? [parentChat, chat] : [chat])[level - StackLevel.First];
    return selection && renderChat(selection, isScreenActive);
  }

  function renderStack() {
    return (
      <Transition
        // A hidden screen can't play the motion, which the stack would wait for until the screen shows, as when a chat
        // deleted on the other screen closes here
        name={isActive ? (isInPlacePush ? 'fade' : STACK_TRANSITION_NAME) : 'none'}
        activeKey={activeLevel}
        renderCount={STACK_LEVEL_COUNT}
        // The digest's discussion stays under its headline's, where it was left, as the list or the feed under a
        // discussion does
        shouldCleanup={!parentChat}
        cleanupExceptionKey={StackLevel.Root}
        withSwipeControl
        className={styles.stack}
      >
        {renderScreen}
      </Transition>
    );
  }

  return (
    <div ref={stackRef} className={styles.root}>
      {isReady && renderStack()}
      <AgentV2ConsentSheet
        isOpen={isConsentSheetOpen}
        isAllowing={isAllowingConsent}
        onAllow={handleConsentAllow}
        onClose={handleConsentClose}
      />
      <AgentSupportRequestModal
        isOpen={isSupportEntryVisible && isSupportRequestOpen}
        // The server sends the operator no addresses without consent or a wallet
        hasWalletAddresses={Boolean(isConsentAccepted) && hasWallet}
        isSeparateChat
        canConfirm={canRequestSupport}
        onClose={closeSupportRequest}
        onConfirm={confirmSupportRequest}
      />
      <RenameAgentChatModal
        thread={renamingThread}
        onClose={handleRenameClose}
        onSave={handleRenameSave}
      />
      <DeleteAgentChatModal
        thread={deletingThread}
        isOpen={Boolean(deletingThread) || deletingOpeningChatKey !== undefined}
        onClose={handleDeleteClose}
        onCloseAnimationEnd={handleDeleteCloseAnimationEnd}
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => ({
  hasWallet: Boolean(global.currentAccountId),
  isSupportConfigured: getIsAgentV2SupportEntryVisible(),
  isSupportHintEnabled: selectIsAgentSupportEntryPointEnabled(global, 'agentChatListHint'),
  isSupportHeadsetEnabled: selectIsAgentSupportEntryPointEnabled(global, 'agentChatListHeadset'),
  newsDiscussionRequest: global.agentNewsDiscussionRequest,
  openRequest: global.agentOpenRequest,
}))(AgentV2Chats));

/**
 * Opens Telegram support while the user's tap still lets the page open a tab, or else offers a link to tap: a browser
 * blocks a tab a server's later answer opens
 */
function openTelegramSupport() {
  const url = `https://t.me/${SUPPORT_USERNAME}`;
  if (navigator.userActivation?.isActive !== false) {
    void openUrl(url, { isExternal: true });
    return;
  }
  getActions().showDialog({
    title: 'Ask a Question',
    message: <a href={url} target="_blank" rel="noopener noreferrer">@{SUPPORT_USERNAME}</a>,
  });
}

/** Calls `callback` once the on-screen keyboard has gone, or at once without one, waiting no longer than it takes */
function openAfterKeyboard(callback: NoneToVoidFunction) {
  const startedAt = performance.now();
  requestAnimationFrame(function check() {
    if (windowSize.getIsKeyboardVisible() && performance.now() - startedAt < KEYBOARD_HIDE_TIMEOUT_MS) {
      requestAnimationFrame(check);
      return;
    }
    callback();
  });
}

/**
 * Focuses what `selector` finds once the screen shows it, as the feed shows its news once it has placed them. Focus that
 * moved on, as to the list's field, stays where it is.
 */
function focusOnReturn(stackRef: { current?: HTMLDivElement }, selector: string, frameCount = RETURN_FOCUS_FRAMES) {
  requestMeasure(() => {
    const { activeElement } = document;
    if (activeElement && activeElement !== document.body && activeElement.isConnected) return;

    const element = stackRef.current?.querySelector<HTMLElement>(selector);
    element?.focus({ preventScroll: true });
    if (document.activeElement !== element && frameCount > 1) focusOnReturn(stackRef, selector, frameCount - 1);
  });
}

function takeSwitchedVisit(screen: AgentV2Screen) {
  const screenState = getAgentV2LocalState().screens[screen];
  const isVisitOnSwitch = Boolean(screenState.isVisitOnSwitch);
  screenState.isVisitOnSwitch = undefined;
  return isVisitOnSwitch;
}

function takeSwitchedLayoutConsent(screen: AgentV2Screen) {
  const screenState = getAgentV2LocalState().screens[screen];
  const isAccepted = screenState.isConsentAcceptedOnSwitch;
  screenState.isConsentAcceptedOnSwitch = undefined;
  return isAccepted;
}

/** A chat reopens by its thread once known, keeping a question until it is sent */
function rememberChat({
  key, target, threadId, thread, initialMessage, initialHintEntryPoint, shouldRequestSupport, newsEventId, newsDigestId,
  unreadStart, isUnreadStateUnknown,
}: ChatSelection): ChatSelection {
  // A news discussion stays one on the thread it resolved, so that it loads before consent again
  const isNews = target.kind === 'news' || target.kind === 'digest' || (target.kind === 'thread' && target.isNews)
    || Boolean(thread?.news || thread?.digest);
  const newsLocale = getChatTargetNewsLocale(target);
  const isFromDigestsView = getChatTargetIsFromDigestsView(target);
  return {
    key,
    target: threadId
      ? {
        kind: 'thread',
        threadId,
        ...(isNews && { isNews }),
        ...(newsLocale && { newsLocale }),
        ...(isFromDigestsView && { isFromDigestsView }),
      }
      : target,
    threadId,
    thread,
    initialMessage,
    initialHintEntryPoint,
    shouldRequestSupport,
    newsEventId,
    newsDigestId,
    unreadStart,
    isUnreadStateUnknown,
  };
}

function getIsChatOfDeletions(selection: ChatSelection, deletions: AgentV2ThreadDeletion[]) {
  return deletions.some(({ thread }) => getIsAgentV2ChatOfThread(selection, thread));
}
