import type { AgentThreadSummaryV2 } from '../../api/agentV2/protocol/types';
import type { AgentV2StarterHintEntryPoint } from '../../api/agentV2/types';
import type { AgentConversationSession } from '../../components/agent/AgentConversationShell';
import type { AgentV2CachedChat, AgentV2FailedQueue } from '../../components/agent/hooks/agentV2MessagesState';
import type { AgentV2HeldLimitRun } from '../../components/agent/hooks/agentV2RunController';
import type {
  AgentV2ChatTarget, AgentV2DiscussionThreadResolution,
} from '../../components/agent/hooks/useAgentV2Messages';
import type { AgentNewsFeedView } from '../../components/agentV2/agentNewsFeedView';
import type { AgentSupportHandedUpload } from '../../components/agentV2/agentSupportUpload';
import type { AgentThreadUnreadStart } from '../../components/agentV2/agentThreadReadState';
import type { AgentMessage } from '../../global/types';

import { throttleWithTickEnd } from '../schedulers';

export interface ChatSelection {
  /** Remounts the chat for each chat the user opens */
  key: number;
  target: AgentV2ChatTarget;
  /** Known once the chat resolves a new or default target */
  threadId?: string;
  /** The list's copy of the thread, which names the chat before its history loads */
  thread?: AgentThreadSummaryV2;
  initialMessage?: string;
  /** The starter hint `initialMessage` is the title of */
  initialHintEntryPoint?: AgentV2StarterHintEntryPoint;
  shouldRequestSupport?: boolean;
  /** The news whose discussion this is, when the user opened it from the feed; back gives the focus to its card */
  newsEventId?: number;
  /** Each link to the visible discussion brings its post back into view without replacing the composer */
  scrollToStartRequest?: number;
  /** The digest whose headline opened the discussion of [newsEventId]; back returns to the digest */
  newsDigestId?: string;
  /** Where the messages the user had not seen started as the chat opened; the "New" line stays there */
  unreadStart?: AgentThreadUnreadStart;
  /** A cached list row leaves the unread position unknown until fresh history loads */
  isUnreadStateUnknown?: boolean;
}

/** What a screen of chats, the Agent's or News's, keeps for its next mount, also across the phone breakpoint */
interface AgentV2ScreenState {
  /** The chats open when the screen unmounted */
  openChatOnMount?: ChatSelection;
  openParentChatOnMount?: ChatSelection;
  /** The draft and place in the conversation of the open chat */
  chatSessionOnMount?: { chatKey: number; session: AgentConversationSession };
  /** The consent known as the app switched layouts */
  isConsentAcceptedOnSwitch?: boolean;
  /** The screen was on screen as the app switched layouts, so the same visit goes on in the other layout */
  isVisitOnSwitch?: boolean;
  /** News's visit, which goes on until the user comes back after a long while away from the feed */
  newsVisit?: {
    /** When the user left News for another tab, or its feed for another app */
    leftAt?: number;
  };
  /** The view News's visit is on, which it starts on all news */
  newsView?: AgentNewsFeedView;
  /** The posts the user expanded on News's visit, which stay whole as the feed switches views and layouts */
  newsExpandedKeys?: ReadonlySet<string>;
}

export type AgentV2Screen = 'agent' | 'news';

/** The post on top of News's feed under its header, and how far under the feed's top it stands */
export interface AgentNewsFeedAnchor {
  key: string;
  offset: number;
}

export interface ReadRecord {
  /** The message count the list saw once the user had left the chat and it stopped answering */
  seenMessageCount?: number;
  seenAt?: number;
  /** The user left the chat, and the list has not yet seen its count with the answer settled */
  isBaselineNeeded: boolean;
  isMarkedUnread: boolean;
}

export interface StoredReadState {
  records: Record<string, ReadRecord>;
  /** Thread ids in the order their records last changed, oldest first */
  order: string[];
}

interface AgentV2LocalState {
  /** The question typed under the list, kept for its next mount */
  draftOnMount: string;
  /** How the list was left as the app switched layouts */
  switchedLayoutOnMount?: { isComposing: boolean; isInputFocused: boolean; scrollTop: number };
  screens: Record<AgentV2Screen, AgentV2ScreenState>;
  /** The post on top of News's feed in each view while away from its newest, which it opens with again */
  newsFeedAnchorOnMount: Partial<Record<AgentNewsFeedView, AgentNewsFeedAnchor>>;
  threadReadState?: StoredReadState;
  shownThreadCounts: Map<string, number>;
  /** The chats shown last, oldest first, which open again at once with the history they had */
  recentChats: Map<string, AgentV2CachedChat>;
  /**
   * The chats left with questions queued, by thread, which go on sending them until done or taken over, and those
   * that hold questions a wallet switch failed until the chat opens again
   */
  backgroundQueues: Map<string, AgentV2BackgroundQueue>;
  /**
   * The threads feed discussions are creating for their first question, by the news or digest discussed, which a
   * discussion opened again from the feed follows until the question is sent
   */
  pendingDiscussionThreads: Map<string, AgentV2DiscussionThreadResolution>;
  pendingThreadDeletionIds: Set<string>;
  /** Threads deleted here, whose chats send nothing more once left */
  deletedThreadIds: Set<string>;
  /** The chats deleted on a screen, in turn, which each other screen closes from where it last read them */
  threadDeletions: AgentV2ThreadDeletion[];
}

/** The queue of a chat that has been left */
export interface AgentV2BackgroundQueue {
  /** Sends the next question once a failed deletion releases the queue */
  resume: NoneToVoidFunction;
  /**
   * Hands over queued and failed questions, and messages whose files failed to upload, once its pending admission has
   * ended or its run can be followed
   */
  take: () => AgentV2LeftQueue | undefined;
  /** The opening question of a news or digest discussion has not been admitted or handed over to the ordinary queue */
  hasOpeningQuestion: () => boolean;
  /** Nothing is queued or being answered */
  isDone: () => boolean;
  /** Questions a wallet switch failed wait for the chat to open again */
  hasFailures: () => boolean;
  /** The chat lets go of its controllers, sending nothing more */
  dispose: NoneToVoidFunction;
}

interface AgentV2LeftQueue {
  queuedMessages: AgentMessage[];
  failedQueue?: AgentV2FailedQueue;
  heldRun?: AgentV2HeldLimitRun;
  /** Sent messages whose files failed to upload, which show again with their failure */
  failedUploads: AgentMessage[];
  /** The files of the messages handed over, which the chat that opens again takes over */
  uploads: Map<AgentMessage, AgentSupportHandedUpload>;
}

export const AGENT_THREAD_READ_STATE_STORAGE_KEY = 'mytonwallet-agent-thread-read-state';
// The keys of earlier versions, which nothing reads: the Agent's last chat and News's view
const LEGACY_STORAGE_KEYS = ['mytonwallet-agent-last-thread', 'mytonwallet-agent-mypulse-news-view'];
// As many recent chats as iOS keeps loaded
const RECENT_CHAT_LIMIT = 8;
export const agentThreadReadStateListeners = new Set<NoneToVoidFunction>();
export const agentThreadListListeners = new Set<(threads: AgentThreadSummaryV2[]) => void>();
export const agentV2BackgroundQueueListeners = new Set<NoneToVoidFunction>();

let localState: AgentV2LocalState = createLocalState();

export function getAgentV2LocalState() {
  return localState;
}

export function getRecentAgentChat(threadId: string) {
  return localState.recentChats.get(threadId);
}

export function keepRecentAgentChat(chat: AgentV2CachedChat) {
  const { recentChats, deletedThreadIds } = localState;
  // A chat that leaves after its thread is deleted, as on the other screen, keeps nothing
  if (deletedThreadIds.has(chat.thread.id)) return;

  recentChats.delete(chat.thread.id);
  recentChats.set(chat.thread.id, chat);
  if (recentChats.size > RECENT_CHAT_LIMIT) recentChats.delete(recentChats.keys().next().value!);
}

export function forgetRecentAgentChat(threadId: string) {
  localState.recentChats.delete(threadId);
}

export function keepAgentV2QueueInBackground(threadId: string, queue: AgentV2BackgroundQueue) {
  const { backgroundQueues, deletedThreadIds } = localState;
  const previous = backgroundQueues.get(threadId);
  if (deletedThreadIds.has(threadId)) {
    previous?.dispose();
    backgroundQueues.delete(threadId);
    queue.dispose();
    return;
  }
  // A chat left before that still sends keeps doing so until it is done, as the chat left again joins it
  if (previous && !previous.isDone()) {
    backgroundQueues.set(threadId, joinBackgroundQueues(previous, queue));
  } else {
    previous?.dispose();
    backgroundQueues.set(threadId, queue);
  }
  queue.resume();
}

/** The queues of a thread's chats left one after another, handed over and let go together */
function joinBackgroundQueues(first: AgentV2BackgroundQueue, second: AgentV2BackgroundQueue): AgentV2BackgroundQueue {
  return {
    resume: () => {
      first.resume();
      second.resume();
    },
    take: () => {
      const lefts = [first.take(), second.take()].filter((left) => left !== undefined);
      if (!lefts.length) return undefined;
      const failedQueues = lefts.flatMap(({ failedQueue }) => (failedQueue ? [failedQueue] : []));
      return {
        queuedMessages: lefts.flatMap(({ queuedMessages }) => queuedMessages),
        failedQueue: failedQueues.length ? {
          messages: failedQueues.flatMap(({ messages }) => messages),
          failure: failedQueues.at(-1)!.failure,
        } : undefined,
        heldRun: lefts.find(({ heldRun }) => heldRun)?.heldRun,
        failedUploads: lefts.flatMap(({ failedUploads }) => failedUploads),
        uploads: new Map(lefts.flatMap(({ uploads }) => [...uploads])),
      };
    },
    hasOpeningQuestion: () => first.hasOpeningQuestion() || second.hasOpeningQuestion(),
    isDone: () => first.isDone() && second.isDone(),
    hasFailures: () => first.hasFailures() || second.hasFailures(),
    dispose: () => {
      first.dispose();
      second.dispose();
    },
  };
}

export function holdAgentV2BackgroundQueue(threadId: string) {
  localState.pendingThreadDeletionIds.add(threadId);
}

export function isAgentV2QueueHeld(threadId: string) {
  return localState.pendingThreadDeletionIds.has(threadId) || localState.deletedThreadIds.has(threadId);
}

/** Deleting a chat drops its queue: a chat of the thread that has been left, or is left later, sends nothing more */
export function dropAgentV2BackgroundQueue(threadId: string) {
  const { backgroundQueues, deletedThreadIds } = localState;
  localState.pendingThreadDeletionIds.delete(threadId);
  deletedThreadIds.add(threadId);
  backgroundQueues.get(threadId)?.dispose();
  backgroundQueues.delete(threadId);
}

export function forgetAgentV2ThreadDeletion(threadId: string) {
  localState.pendingThreadDeletionIds.delete(threadId);
  localState.backgroundQueues.get(threadId)?.resume();
}

/** A deleted chat's thread, with the news or digest that a discussion of it is about */
interface AgentV2DeletedThread {
  id: string;
  newsEventId?: number;
  digestId?: string;
}

export interface AgentV2ThreadDeletion {
  thread: AgentV2DeletedThread;
  screen: AgentV2Screen;
}

const threadDeletionListeners = new Set<NoneToVoidFunction>();

/** Hears a chat deleted on a screen, so that the other screens close it too */
export function subscribeToAgentV2ThreadDeletion(listener: NoneToVoidFunction) {
  threadDeletionListeners.add(listener);
  return () => {
    threadDeletionListeners.delete(listener);
  };
}

/** A chat deleted on one screen leaves the others, mounted or as they mount again, for the chat under it or the root */
export function announceAgentV2ThreadDeletion(thread: AgentV2DeletedThread, screen: AgentV2Screen) {
  const isDeleted = (selection: ChatSelection) => getIsAgentV2ChatOfThread(selection, thread);
  Object.entries(localState.screens).forEach(([otherScreen, screenState]) => {
    if (otherScreen === screen) return;

    const { openChatOnMount, openParentChatOnMount } = screenState;
    const [chat, parentChat] = closeAgentV2DeletedChats(openChatOnMount, openParentChatOnMount, isDeleted);
    if (chat !== openChatOnMount) screenState.chatSessionOnMount = undefined;
    screenState.openChatOnMount = chat;
    screenState.openParentChatOnMount = parentChat;
  });
  localState.threadDeletions.push({ thread, screen });
  threadDeletionListeners.forEach((listener) => listener());
}

export function getAgentV2ThreadDeletionCount() {
  return localState.threadDeletions.length;
}

/** The chats deleted on the other screens since a screen last looked */
export function getAgentV2ThreadDeletionsSince(count: number, screen: AgentV2Screen) {
  return localState.threadDeletions.slice(count).filter((deletion) => deletion.screen !== screen);
}

/**
 * A chat is of a thread by the thread it knows, or by the news or digest it discusses before that. A discussion that
 * creates its thread with its first question has none to be of until that question goes.
 */
export function getIsAgentV2ChatOfThread({ threadId, target }: ChatSelection, thread: AgentV2DeletedThread) {
  if (threadId) return threadId === thread.id;
  if (target.kind !== 'news' && target.kind !== 'digest') return false;
  if (target.shouldDeferCreation && !target.threadResolution) return false;

  return target.kind === 'news' ? target.news.eventId === thread.newsEventId : target.digest.id === thread.digestId;
}

/** The chats of a screen once its deleted ones close: the chat under a deleted one takes its place, or the root */
export function closeAgentV2DeletedChats(
  chat: ChatSelection | undefined,
  parentChat: ChatSelection | undefined,
  isDeleted: (selection: ChatSelection) => boolean,
): [ChatSelection | undefined, ChatSelection | undefined] {
  const keptParentChat = parentChat && !isDeleted(parentChat) ? parentChat : undefined;
  return chat && isDeleted(chat) ? [keptParentChat, undefined] : [chat, keptParentChat];
}

/** The queue a chat left for the thread, which the chat that opens again takes over */
export function takeAgentV2BackgroundQueue(threadId: string): AgentV2LeftQueue | undefined {
  const { backgroundQueues } = localState;
  const queue = backgroundQueues.get(threadId);
  if (!queue) return undefined;
  const left = queue.take();
  if (!left) return undefined;
  // The failures go with the rest, so a chat with nothing more to send lets go at once
  if (queue.isDone()) {
    backgroundQueues.delete(threadId);
    queue.dispose();
  }
  return left;
}

/**
 * A left chat lets go once the answer it waits for has ended and its queue is empty, keeping the questions a wallet
 * switch failed for the chat that opens again. It looks once the tick's changes are done, as a queued question leaves
 * the queue for the chat just before its run starts.
 */
export const releaseDrainedAgentV2Queues = throttleWithTickEnd(() => {
  const { backgroundQueues } = localState;
  backgroundQueues.forEach((queue, threadId) => {
    if (!queue.isDone()) return;
    queue.dispose();
    if (!queue.hasFailures()) backgroundQueues.delete(threadId);
  });
});

export function resetAgentV2LocalState() {
  // Questions queued in chats that have been left are not sent after a sign-out
  localState.backgroundQueues.forEach((queue) => queue.dispose());
  localState = createLocalState();
  try {
    localStorage.removeItem(AGENT_THREAD_READ_STATE_STORAGE_KEY);
    LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // An unavailable store does not block sign-out
  }
  agentThreadReadStateListeners.forEach((listener) => listener());
}

function createLocalState(): AgentV2LocalState {
  return {
    draftOnMount: '',
    screens: { agent: {}, news: {} },
    newsFeedAnchorOnMount: {},
    shownThreadCounts: new Map(),
    recentChats: new Map(),
    backgroundQueues: new Map(),
    pendingDiscussionThreads: new Map(),
    pendingThreadDeletionIds: new Set(),
    deletedThreadIds: new Set(),
    threadDeletions: [],
  };
}
