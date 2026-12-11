import React, {
  memo, useEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type {
  AgentAnswerFeedbackV2, AgentPublicFollowUpV2, AgentThreadSummaryV2, AgentV2ErrorCode,
} from '../../api/agentV2/protocol/types';
import type {
  AgentV2ComposerStatus,
  AgentV2StarterHintEntryPoint,
  AgentV2SupportRequestSource,
} from '../../api/agentV2/types';
import type { AgentHint, AgentMessage, AgentMessageAttachment, AnimationLevel } from '../../global/types';
import type { LangFn } from '../../hooks/useLang';
import type {
  AgentConversationComposerHeightContext,
  AgentConversationComposerProps,
  AgentConversationHeader,
  AgentConversationHistory,
  AgentConversationMessageContext,
  AgentConversationSessionStore,
} from '../agent/AgentConversationShell';
import type { AgentRunActivityType } from '../agent/AgentRunActivity';
import type { AgentV2ChatTarget } from '../agent/hooks/useAgentV2Messages';
import type { AgentThreadUnreadStart } from './agentThreadReadState';
import { MediaType } from '../../global/types';

import { getAgentV2SupportChatTitle } from '../../global/agentV2/uiCapabilities';
import { selectIsAgentSupportEntryPointEnabled } from '../../global/selectors';
import { findLast } from '../../util/iteratees';
import { callApi } from '../../api';
import { getSecretPhraseWordList, hasPrivateKey, hasSecretPhrase } from '../../api/agentV2/secretPhrase';
import { getIsAgentV2SupportActive } from '../../api/agentV2/supportActive';
import { getIsAgentV2ThreadStarted } from '../../api/agentV2/threadStarted';
import { formatAgentDigestDiscussionTitle } from '../agent/helpers/agentDateFormat';
import { getMessageAuthor } from '../agent/helpers/buildMessageRunJoins';
import getCanAnimate from '../agent/helpers/getCanAnimate';
import { getChatTargetIsFromDigestsView, getChatTargetNewsLocale } from './agentNewsFeedItems';
import {
  AGENT_SUPPORT_MAX_ATTACHMENTS,
  buildAgentSupportPictures,
  downloadAgentSupportFile,
  getAgentSupportMediaPictureId,
  getIsAgentAttachmentLinkExpired,
  releaseAgentOutgoingAttachment,
} from './agentSupportAttachments';
import { AGENT_THREAD_LIST_PAGE_SIZE } from './agentThreadListSections';
import { findAgentThreadFirstUnreadMessage, getAgentThreadUnreadStart } from './agentThreadReadState';
import { updateAgentV2InputBarSpacing } from './inputBarSpacing';
import useAgentSupportAttachmentDraft from './useAgentSupportAttachmentDraft';
import { findAgentV2SupportThread } from './useAgentV2ThreadList';
import useRegenerationDissolve from './useRegenerationDissolve';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import usePrevious2 from '../../hooks/usePrevious2';
import useAgentV2Messages from '../agent/hooks/useAgentV2Messages';

import AgentConversationShell from '../agent/AgentConversationShell';
import AgentRunActivity, {
  createAgentRunActivityHandoff,
  getAgentRunActivityLangKey,
} from '../agent/AgentRunActivity';
import AgentSupportRequestModal from '../agent/AgentSupportRequestModal';
import MessageBubble from '../agent/MessageBubble';
import AgentComposerAttachments from './AgentComposerAttachments';
import { DEFAULT_NEWS_EMOJI } from './AgentNewsIcon';
import AgentNewsPost from './AgentNewsPost';
import { AgentComposerStatus } from './AgentStatusNotice';
import AgentSupportCloseModal from './AgentSupportCloseModal';
import AgentSupportEventLine from './AgentSupportEventLine';
import AgentSupportLogsRequest from './AgentSupportLogsRequest';
import AgentSupportSendWarningModal, { type AgentSupportSendWarning } from './AgentSupportSendWarningModal';
import AgentV2Composer from './AgentV2Composer';

interface OwnProps {
  isActive: boolean;
  isSupportEntryVisible?: boolean;
  /** The chat selection that owns the opening question */
  chatKey?: number;
  /** The thread to show among several; without it the chat is the single default one */
  target?: AgentV2ChatTarget;
  /** Shown at once and sent once the chat is ready, as when a question typed under the chat list opens a new chat */
  initialMessage?: string;
  /** The starter hint `initialMessage` is the title of, when the user tapped one under the chat list */
  initialHintEntryPoint?: AgentV2StarterHintEntryPoint;
  shouldRequestSupport?: boolean;
  /** What the chat list knows of the thread, shown in the header until its history loads */
  initialThread?: AgentThreadSummaryV2;
  /** Where the messages the user has not seen start; the chat opens there, under the "New" line */
  unreadStart?: AgentThreadUnreadStart;
  isUnreadStateUnknown?: boolean;
  /** Keeps the draft and the place in the conversation for the chat's next mount */
  session?: AgentConversationSessionStore;
  onInitialMessageSent?: (chatKey: number) => void;
  /** Tells where the unread messages start, counted from the chat's first message, so its next mount opens there */
  onUnreadStartResolved?: (chatKey: number, unreadStart: number) => void;
  onScroll?: (event: React.UIEvent<HTMLDivElement>) => void;
  /** Shows the Back button, which goes back to the chat list the chat opened over */
  onBack?: NoneToVoidFunction;
  onSelectThread?: (threadId: string) => void;
  onThreadResolved?: (chatKey: number, threadId: string, target?: AgentV2ChatTarget) => void;
  /** The thread as its history brings it, which the chat shows from the start when it mounts again */
  onThreadLoaded?: (thread: AgentThreadSummaryV2) => void;
  onThreadNotFound?: NoneToVoidFunction;
  /** What the Agent is doing in the chat's thread, as a localization key, or nothing once it is not answering */
  onAnswerChange?: (threadId: string, activityLangKey: string | undefined) => void;
  /** A headline of a digest's post opens its news item's discussion */
  onOpenDigestNews?: (eventId: number, digestId: string) => void;
  /** Asks to delete the chat's thread, from the chat menu */
  onDelete?: (
    thread: AgentThreadSummaryV2 | undefined, cancelPendingRequests: () => Promise<string | undefined>,
  ) => void;
  /** The user has allowed the Agent, as the chat list learns it */
  hasConsent?: boolean;
  /**
   * Asks for the Agent's consent before `action`, which runs once the user allows it. A news discussion opened before
   * consent sends, dictates and takes its suggestions through it; the `field` a question was sent from gets its focus
   * back if the user closes the sheet, and `onDecline` runs then.
   */
  onRequestConsent?: (action: NoneToVoidFunction, field?: HTMLElement, onDecline?: NoneToVoidFunction) => void;
}

interface StateProps {
  animationLevel: AnimationLevel;
  hasWallet?: boolean;
  isSupportSafetyNoticeShown?: boolean;
  /** The config opens in-app support from the chat's menu */
  isMenuSupportEnabled?: boolean;
}

const ANALYZING_REQUEST_ACTIVITY: AgentRunActivityType = { kind: 'analyzingRequest' };
// A Stop while the Agent thinks keeps its indicator this long, while the top grows, is knocked and shrinks back
const STOPPED_ACTIVITY_DURATION_MS = 1600;
const WRITING_ACTIVITY_LANG_KEY = '$agent_activity_writing';
const NO_MESSAGES: AgentMessage[] = [];
// Apart from the ids of the rows `useAgentV2Messages` makes itself
const SUPPORT_SAFETY_NOTICE_MESSAGE_ID = -4;

// The user is warned about pictures and videos sent to support once per app session
let isSupportMediaWarningConfirmed = false;
// The icon the server gives a digest's thread
const DIGEST_DISCUSSION_ICON = '🗓';
const NEWS_POST_PLACEHOLDER_LAYOUT = { messageCount: 1, isNews: true };
// The limits whose status a request's failure stands for
const STATUS_KIND_BY_ERROR_CODE: Partial<Record<AgentV2ErrorCode, AgentV2ComposerStatus['kind']>> = {
  agent_capacity_exhausted: 'capacity',
  user_quota_exhausted: 'userQuota',
  rate_limited: 'rateLimit',
};

export function AgentV2Classic({
  isActive,
  chatKey,
  target,
  initialMessage,
  initialHintEntryPoint,
  shouldRequestSupport = false,
  initialThread,
  unreadStart,
  isUnreadStateUnknown = false,
  session,
  animationLevel,
  hasWallet = false,
  isSupportSafetyNoticeShown = false,
  isMenuSupportEnabled = false,
  isSupportEntryVisible = false,
  onInitialMessageSent,
  onUnreadStartResolved,
  onScroll,
  onBack,
  onSelectThread,
  onThreadResolved,
  onThreadLoaded,
  onThreadNotFound,
  onAnswerChange,
  onOpenDigestNews,
  onDelete,
  hasConsent,
  onRequestConsent,
}: OwnProps & StateProps) {
  const {
    openMediaViewer, showError, showToast, switchToWallet, markAgentSupportSafetyNoticeShown,
  } = getActions();
  const lang = useLang();
  const requestLiveTailRef = useRef<AgentConversationMessageContext['onRequestLiveTail']>();
  const handleInitialMessageSent = useLastCallback(() => onInitialMessageSent?.(chatKey!));
  // Creation can resolve its original selection after this screen unmounts. Teact clears a component's refs on
  // unmount, and `useLastCallback` keeps its callback in a ref, so this callback is memoized instead.
  const handleThreadResolved = useMemo(
    () => (threadId: string) => onThreadResolved?.(chatKey!, threadId, target), [chatKey, onThreadResolved, target],
  );
  // A message the SDK refused for want of consent asks for it in the list's sheet, as a send from the field does
  const requestRunConsent = useLastCallback(() => new Promise<boolean>((resolve) => {
    if (!onRequestConsent) {
      resolve(false);
      return;
    }
    onRequestConsent(() => resolve(true), undefined, () => resolve(false));
  }));
  const {
    messages: loadedMessages,
    thread: loadedThread,
    news: loadedNews,
    digest: loadedDigest,
    isOpeningNews,
    hints,
    activity,
    isInitialLoadComplete,
    isHistoryCached,
    isOpenedWithCachedHistory,
    isShowingCachedHistory,
    hasPendingQuestion,
    isInputDisabled,
    isSendDisabled,
    isSendQueued,
    sentQueuedMessage,
    queuedMessageCount,
    failedQueueFailureId,
    isRunActive,
    isRunForSupport,
    canStopRun,
    stopRun,
    prepareSend,
    textRevealPresentations,
    hasOlderMessages,
    olderMessagesCursor,
    isLoadingOlderMessages,
    loadOlderMessages,
    historyFailure,
    retryHistory,
    sendMessage,
    sendHint,
    sendFollowup,
    cancelPendingRequests,
    reportProblem,
    rateMessage,
    composerStatus,
    withdrawnMessage,
    retryMessage,
    isMessageResent,
    isMessageRegenerable,
    isMessageEditable,
    retryAdmission,
    refreshExpiredComposerStatus,
    activateAction,
    consumeTextRevealSession,
    settleTextRevealSession,
    support,
    requestSupport,
    isSupportRequestVisible,
    canRequestSupport,
    closeSupport,
    rateSupport,
    canAttachToSupport,
    supportUploads,
    discardAttachmentMessage,
    retryAttachmentMessage,
    refreshAttachments,
    shareSupportLogs,
  } = useAgentV2Messages({
    isActive, lang, target, initialThread, initialMessage, initialHintEntryPoint, shouldRequestSupport, hasConsent,
    isUnreadStateUnknown, onInitialMessageSent: handleInitialMessageSent, onThreadResolved: handleThreadResolved,
    onThreadNotFound, onSupportTicketOpenElsewhere: onSelectThread, requestConsent: requestRunConsent,
  });
  const {
    messages: dissolvedMessages, regeneratingMessageId, dissolvingMessageIds, markRegenerating, releaseMessages,
  } = useRegenerationDissolve(loadedMessages, isRunActive);
  // The line of an operator's joining is left out: the header's subtitle names the operator, and their replies do
  const messages = useMemo(() => dissolvedMessages.filter(getIsMessageShown), [dissolvedMessages]);
  const thread = loadedThread ?? initialThread;
  const deferredDiscussion = (target?.kind === 'news' || target?.kind === 'digest') && target.shouldDeferCreation
    ? target : undefined;
  const isUncreatedDiscussion = Boolean(deferredDiscussion) && !thread;
  // A news or digest discussion opened without the feed's copy of its post, as from a digest's headline, loads the post
  // under the placeholder of one
  const [isPostLoadedUnderPlaceholder] = useState(() => (
    (target?.kind === 'news' && !target.preview) || (target?.kind === 'digest' && !target.digestPreview)
  ));
  // What the chat's list row says it holds, read once, so that its placeholder keeps one shape until the history comes
  const [historyPlaceholderLayout] = useState(() => (initialThread ? {
    messageCount: initialThread.messageCount, isNews: Boolean(initialThread.news || initialThread.digest),
  } : isPostLoadedUnderPlaceholder ? NEWS_POST_PLACEHOLDER_LAYOUT : undefined));
  const isWithSupport = getIsAgentV2SupportActive({ support });
  // The first chat with support that shows on this install tells, after its last message, that support never asks for
  // the recovery phrase or keys
  const [supportSafetyNotice, setSupportSafetyNotice] = useState<{ afterMessageId?: number }>();
  useEffect(() => {
    if (!isActive || !isWithSupport || !isInitialLoadComplete || supportSafetyNotice || isSupportSafetyNoticeShown) {
      return;
    }
    setSupportSafetyNotice({ afterMessageId: findLast(messages, ({ failureText }) => !failureText)?.id });
    markAgentSupportSafetyNoticeShown();
  }, [isActive, isInitialLoadComplete, isSupportSafetyNoticeShown, isWithSupport, messages, supportSafetyNotice]);
  const shownMessages = useMemo(() => (
    supportSafetyNotice ? insertSupportSafetyNotice(messages, supportSafetyNotice.afterMessageId) : messages
  ), [messages, supportSafetyNotice]);
  const supportOperator = useMemo(() => findLatestOperator(dissolvedMessages), [dissolvedMessages]);
  // Once an operator has joined, the agent's first answer after another author's names it, as an operator's first of
  // each run does, operators taking turns as they may
  const agentAuthorHeadIds = useMemo(
    () => (supportOperator ? getAgentAuthorHeadIds(messages) : undefined),
    [messages, supportOperator],
  );
  const news = loadedNews ?? initialThread?.news;
  // A news item's post shows its discussion's avatar, as the feed's post does: the thread's emoji on its colors, or the
  // news' before the discussion has a thread, and a newspaper without an emoji
  const newsAvatarEmoji = thread?.icon
    || (deferredDiscussion?.kind === 'news' ? deferredDiscussion.discussionNaming?.icon : undefined)
    || DEFAULT_NEWS_EMOJI;
  const newsAvatar = useMemo(() => (news ? {
    seed: thread?.id ?? `news-${news.eventId}`, emoji: newsAvatarEmoji,
  } : undefined), [news, newsAvatarEmoji, thread?.id]);
  // The "New" line takes its place once the history loads and keeps it while the chat is open
  const firstUnreadRef = useRef<ReturnType<typeof findAgentThreadFirstUnreadMessage> | false>();
  // The device's copy of the history places no "New" line and is not the thread as loaded
  const isUnreadStateReady = !isHistoryCached && (!isUnreadStateUnknown || (isInitialLoadComplete && !historyFailure));
  if (firstUnreadRef.current === undefined && isInitialLoadComplete && loadedThread && isUnreadStateReady) {
    const resolvedUnreadStart = isUnreadStateUnknown ? getAgentThreadUnreadStart(loadedThread) : unreadStart;
    if (resolvedUnreadStart !== undefined) {
      firstUnreadRef.current = findAgentThreadFirstUnreadMessage(
        loadedMessages, loadedThread.messageCount, resolvedUnreadStart,
      ) ?? false;
    }
  }
  const firstUnread = firstUnreadRef.current || undefined;
  const firstOutgoingMessage = messages.find(({ isOutgoing }) => isOutgoing);

  const lastMessage = messages[messages.length - 1];
  // A chat opens before consent, and asks for it before it sends to the Agent, dictates or takes a suggestion. A message to
  // support goes without it.
  const isAwaitingConsent = !hasConsent && Boolean(onRequestConsent);
  const [pendingAction, setPendingAction] = useState<{ action: NoneToVoidFunction }>();
  const isPreparingActionRef = useRef(false);
  const requestPreparedAction = useLastCallback((
    action: NoneToVoidFunction, field?: HTMLElement, onDecline?: NoneToVoidFunction,
  ) => {
    if (isAwaitingConsent) onRequestConsent(prepare, field, onDecline);
    else void prepare();

    async function prepare() {
      if (isPreparingActionRef.current) return;
      isPreparingActionRef.current = true;
      if (!await prepareSend()) {
        isPreparingActionRef.current = false;
        return;
      }
      setPendingAction({ action });
    }
  });
  const requestAction = isAwaitingConsent
    ? (isUncreatedDiscussion ? requestPreparedAction : onRequestConsent)
    : undefined;
  // What the chat sends goes to support without consent while support is active, and asks for it only on its way to the
  // Agent
  const requestSendAction = isWithSupport ? undefined : requestAction;
  const runSendAction = useLastCallback((action: NoneToVoidFunction) => (
    requestSendAction ? requestSendAction(action) : action()
  ));
  // The shell clears its draft when sent, after the status read has rendered the allowed composer
  useEffect(() => {
    if (!pendingAction || isSendDisabled || !isActive) return;
    setPendingAction(undefined);
    isPreparingActionRef.current = false;
    pendingAction.action();
  }, [isActive, isSendDisabled, pendingAction]);
  // While a limit holds, no request can be retried, and the limit the latest request ran into tells its failure in
  // place of the failure's own caption
  const isLimitHolding = composerStatus?.mode === 'blocked';
  const statusFailedMessage = isLimitHolding
    ? getStatusFailedMessage(lastMessage, composerStatus)
    : undefined;
  // The answer being produced comes before the questions that wait for it, as on mobile: the last message that doesn't
  // wait is the question being answered, or its answer once the answer's message exists
  const runningMessage = messages[messages.length - 1 - queuedMessageCount];
  // Once the answer message exists, it hosts the run indicator in place of its bubble; until then the indicator follows
  // the question
  const isActivityAfterQuestion = !runningMessage || runningMessage.isOutgoing;
  // A message to support goes without the Agent, so the chat shows the Agent neither thinking nor answering
  const isAgentRunActive = isRunActive && !isRunForSupport;
  // The indicator a Stop while the Agent thinks keeps for a moment at the chat's end, where it shows the Stop. A Stop
  // with questions queued sends the next one at once, whose run takes the indicator.
  const [stoppedActivity, setStoppedActivity] = useState<AgentRunActivityType>();
  const stoppedActivityTimeoutRef = useRef<number>();
  const handleStop = useLastCallback(() => {
    // Before any of the answer has come, the Agent is still thinking
    const isThinking = isAgentRunActive && (isActivityAfterQuestion || !runningMessage.text);
    if (isThinking && !queuedMessageCount && getCanAnimate()) {
      setStoppedActivity(activity ?? ANALYZING_REQUEST_ACTIVITY);
      window.clearTimeout(stoppedActivityTimeoutRef.current);
      stoppedActivityTimeoutRef.current = window.setTimeout(
        () => setStoppedActivity(undefined), STOPPED_ACTIVITY_DURATION_MS,
      );
    }
    stopRun();
  });
  // A new run takes the chat's end at once
  useEffect(() => {
    if (!isRunActive) return;
    window.clearTimeout(stoppedActivityTimeoutRef.current);
    setStoppedActivity(undefined);
  }, [isRunActive]);
  useEffect(() => () => window.clearTimeout(stoppedActivityTimeoutRef.current), []);
  const answerLangKey = isAgentRunActive
    ? (runningMessage?.isStreaming && !runningMessage.isOutgoing
      ? WRITING_ACTIVITY_LANG_KEY
      : getAgentRunActivityLangKey(activity ?? ANALYZING_REQUEST_ACTIVITY))
    : undefined;
  const loadedThreadId = loadedThread?.id;
  useEffect(() => {
    if (loadedThreadId) onAnswerChange?.(loadedThreadId, answerLangKey);
  }, [answerLangKey, loadedThreadId, onAnswerChange]);

  useEffect(() => {
    if (loadedThread && isUnreadStateReady) onThreadLoaded?.(loadedThread);
  }, [isUnreadStateReady, loadedThread, onThreadLoaded]);

  const firstUnreadPosition = firstUnread?.position;
  useEffect(() => {
    if (firstUnreadPosition !== undefined && firstUnreadPosition !== unreadStart) {
      onUnreadStartResolved?.(chatKey!, firstUnreadPosition);
    }
  }, [chatKey, firstUnreadPosition, onUnreadStartResolved, unreadStart]);

  const handleDigestNewsOpen = useLastCallback((eventId: number) => {
    const digestId = (loadedDigest ?? thread?.digest)?.id;
    if (digestId) onOpenDigestNews?.(eventId, digestId);
  });

  const handleFollowup = useLastCallback((messageId: number, followup: AgentPublicFollowUpV2) => {
    runSendAction(send);

    function send() {
      requestLiveTailRef.current?.(followup.id);
      sendFollowup(messageId, followup);
    }
  });

  // The answer and the messages after it turn to dust once the server takes the regeneration
  const handleRegenerate = useLastCallback((messageId: number) => {
    runSendAction(regenerate);

    function regenerate() {
      markRegenerating(messageId);
      retryMessage(messageId);
    }
  });

  const handleHint = useLastCallback((hint: AgentHint) => {
    runSendAction(() => sendHint(hint));
  });

  // The run's indicator moves from under the question into the answer's message as the message starts, its top going
  // on spinning and its step blurring into the next
  const activityHandoff = useMemo(createAgentRunActivityHandoff, []);

  const attachmentDraft = useAgentSupportAttachmentDraft(canAttachToSupport, lang);
  // The files of a message sent leave the field at once, and the list glides down after them
  const isAttachmentStripLeavingRef = useRef(false);
  // A message to support goes once the user confirms what may give the wallet away to whoever poses as support: a
  // recovery phrase in its text, which the message loses before it goes, a private key, which it keeps, since a
  // transaction hash is written the same way, and pictures or videos, which may show a phrase
  const [supportSendWarning, setSupportSendWarning] = useState<AgentSupportSendWarning>();
  const confirmSupportMessage = useLastCallback((text: string, send: NoneToVoidFunction) => {
    const confirmMedia = () => {
      if (
        !isSupportMediaWarningConfirmed
        && attachmentDraft.attachments.some(({ kind }) => kind === 'image' || kind === 'video')
      ) {
        setSupportSendWarning({
          kind: 'media',
          onConfirm: () => {
            isSupportMediaWarningConfirmed = true;
            send();
          },
        });
      } else {
        send();
      }
    };
    const confirmPrivateKey = () => {
      if (hasPrivateKey(text)) {
        setSupportSendWarning({ kind: 'privateKey', onConfirm: confirmMedia });
      } else {
        confirmMedia();
      }
    };
    if (hasSecretPhrase(text, getSecretPhraseWordList())) {
      setSupportSendWarning({ kind: 'secretPhrase', onConfirm: confirmPrivateKey });
    } else {
      confirmPrivateKey();
    }
  });
  const closeSupportSendWarning = useLastCallback(() => setSupportSendWarning(undefined));

  // The picked files go with the draft, and come back to nothing if the message does not go
  const handleSendMessage = useLastCallback((text: string, editMessageId?: number) => {
    const attachments = attachmentDraft.take();
    if (!attachments.length) {
      sendMessage(text, editMessageId);
      return;
    }
    if (sendMessage(text, editMessageId, attachments)) {
      isAttachmentStripLeavingRef.current = true;
    } else {
      attachments.forEach(releaseAgentOutgoingAttachment);
    }
  });

  // A picture or a video opens in the media viewer with the message's other pictures and videos, and a log archive
  // downloads, after their links, which last an hour, are read again once they have expired
  const isRefreshingAttachmentsRef = useRef(false);
  // The chat is on the screen, which the viewer opened once new links have been read checks again
  const isShownRef = useRef(isActive);
  useEffect(() => {
    isShownRef.current = isActive;
    return () => {
      isShownRef.current = false;
    };
  }, [isActive]);
  const getAttachmentTitle = useLastCallback(({ kind }: AgentMessageAttachment) => (
    lang(kind === 'video' ? '$agent_support_video' : 'Picture')
  ));
  const handleOpenAttachment = useLastCallback(async (messageId: number, attachmentId: string) => {
    const message = loadedMessages.find(({ id }) => id === messageId);
    if (isRefreshingAttachmentsRef.current || !message?.attachments) return;
    let { attachments } = message;
    const now = Date.now();
    if (attachments.some((attachment) => getIsAgentAttachmentLinkExpired(attachment, now))) {
      isRefreshingAttachmentsRef.current = true;
      const refreshed = await refreshAttachments(messageId);
      isRefreshingAttachmentsRef.current = false;
      // Expired links open nothing, and a chat left meanwhile opens no viewer over the screen that took its place
      if (!refreshed || !isShownRef.current) return;
      attachments = refreshed;
    }
    const opened = attachments.find(({ id }) => id === attachmentId);
    if (!opened || opened.isRemoved) return;
    if (opened.kind === 'logs') {
      downloadAgentSupportFile(opened);
      return;
    }
    const pictures = buildAgentSupportPictures({ ...message, attachments }, getAttachmentTitle);
    openMediaViewer({
      mediaType: MediaType.AgentSupport,
      mediaId: getAgentSupportMediaPictureId(attachmentId),
      pictures,
      // A video flies from no picture of its own
      ...(opened.kind === 'video' && { noGhostAnimation: true }),
    });
  });
  // A picture or a video picked for the next message opens in the media viewer with the other ones picked. The keyboard
  // goes, as a tap on a button keeps the field's focus in Safari; the viewer opens within the tap all the same, which
  // a video needs to play with its sound.
  const handleOpenDraftAttachment = useLastCallback((attachmentId: string) => {
    const attachments = attachmentDraft.attachments.map(({ display }) => display);
    const opened = attachments.find(({ id }) => id === attachmentId);
    if (!opened) return;
    const { activeElement } = document;
    if (activeElement instanceof HTMLElement && activeElement.matches('input, textarea')) activeElement.blur();
    openMediaViewer({
      mediaType: MediaType.AgentSupport,
      mediaId: getAgentSupportMediaPictureId(attachmentId),
      pictures: buildAgentSupportPictures({ attachments }, getAttachmentTitle),
      ...(opened.kind === 'video' && { noGhostAnimation: true }),
    });
  });

  const handleShareLogs = useLastCallback(async () => {
    if (!await shareSupportLogs()) showToast({ message: lang('$agent_support_logs_failed') });
  });

  // The line of the closing of the chat's latest request asks for its rating, which shows at once when chosen and is
  // dropped once the server has nothing to rate any more, as after a reopening. A closing followed by a request belongs
  // to an earlier one, as while the history has yet to bring the closing of a reopened request
  const isSupportClosed = support?.state === 'closed';
  const ratedCloseEventId = useMemo(() => {
    if (!isSupportClosed || isHistoryCached) return undefined;
    const lifecycleEvent = findLast(messages, ({ supportEvent }) => (
      supportEvent?.code === 'support_closed' || supportEvent?.code === 'support_requested'
    ));
    return lifecycleEvent?.supportEvent?.code === 'support_closed' ? lifecycleEvent.id : undefined;
  }, [isHistoryCached, isSupportClosed, messages]);
  const [chosenRating, setChosenRating] = useState<{ eventId: number; value: AgentAnswerFeedbackV2 }>();
  const [unratableEventId, setUnratableEventId] = useState<number>();
  const handleRateSupport = useLastCallback(async (value: AgentAnswerFeedbackV2) => {
    const eventId = ratedCloseEventId!;
    const choice = { eventId, value };
    setChosenRating(choice);
    const isUnratable = await rateSupport(value);
    if (isUnratable) setUnratableEventId(eventId);
    setChosenRating((current) => (current === choice ? undefined : current));
  });

  const renderMessage = useLastCallback((
    message: AgentMessage,
    context: AgentConversationMessageContext,
  ) => {
    requestLiveTailRef.current = context.onRequestLiveTail;
    const isLatest = message.id === lastMessage?.id;
    const isActivityHost = message.id === runningMessage?.id;
    const isRegenerating = message.id === regeneratingMessageId;
    // Answering again and editing need the same free composer as a follow-up does, as on mobile: no answer being
    // produced and no question waiting
    const isComposerFree = !isInputDisabled && !isRunActive;
    const canRegenerate = isComposerFree && isMessageRegenerable(message.id);
    if (message.supportEvent?.code === 'logs_requested') {
      return (
        <AgentSupportLogsRequest
          key={message.id}
          messageId={message.id}
          messages={loadedMessages}
          uploads={supportUploads}
          canShare={canAttachToSupport}
          isJustAdded={context.isJustAdded}
          onShare={handleShareLogs}
        />
      );
    }
    if (message.supportEvent) {
      const isRated = message.id === ratedCloseEventId && message.id !== unratableEventId;
      return (
        <AgentSupportEventLine
          key={message.id}
          messageId={message.id}
          event={message.supportEvent}
          isJustAdded={context.isJustAdded}
          rating={isRated
            ? (chosenRating?.eventId === message.id ? chosenRating.value : support?.rating)
            : undefined}
          onRate={isRated ? handleRateSupport : undefined}
        />
      );
    }
    // A digest's discussion opens with the digest's post, which its thread describes, or the feed's copy of the digest
    // until the thread comes
    const digest = loadedDigest ?? thread?.digest;
    if (message.isNewsPost && (news || digest)) {
      return (
        <AgentNewsPost
          key={message.id}
          {...(news ? { news } : { digest: digest! })}
          isFromDigestsView={getChatTargetIsFromDigestsView(target)}
          locale={getChatTargetNewsLocale(target)}
          avatar={newsAvatar}
          message={message}
          isDisabled={isInputDisabled}
          shouldShowFollowups={
            isLatest && !isRunActive && (!isUncreatedDiscussion || Boolean(message.followups?.length))
          }
          hasLoadFailed={Boolean(historyFailure)}
          shouldAnimateFollowups={context.shouldAnimateTextStreaming}
          onFollowup={handleFollowup}
          onFollowupsGrowthFrame={context.onTextRevealProgress}
          onOpenDigestNews={handleDigestNewsOpen}
        />
      );
    }

    return (
      <MessageBubble
        key={message.id}
        message={message}
        // Retry of questions a wallet switch failed queues them behind the answer being produced, as on Android
        isDisabled={message.id === failedQueueFailureId ? isSendDisabled : isInputDisabled}
        shouldAnimateTextStreaming={context.shouldAnimateTextStreaming}
        isLatest={isLatest}
        isActivityHost={isActivityHost}
        hasAuthor={message.operator ? !context.isContinuingRun : Boolean(agentAuthorHeadIds?.has(message.id))}
        isContinuedInRun={context.isContinuedInRun}
        isContinuingRun={context.isContinuingRun}
        // A suggestion tapped while support has the chat would go to the operator, so none is offered then. The
        // device's copy of the history left with a failure offers none either: the chat takes none until it loads.
        areFollowupsHeld={isRunActive || isWithSupport || (isHistoryCached && Boolean(historyFailure))}
        // The device's copy of the history shows its suggestions as the history does, out of reach until it loads
        areFollowupsInactive={isHistoryCached}
        // The answer being answered again keeps its place until it turns to dust; the activity comes after it
        isRegenerating={isRegenerating}
        activity={isActivityHost && !isRegenerating ? activity : undefined}
        activityHandoff={activityHandoff}
        textRevealPresentation={context.textRevealPresentation}
        isJustAdded={context.isJustAdded}
        // Only a question the server stores is edited, and none while support has the chat, which reads every message
        // as it was sent
        onEdit={isComposerFree && isMessageEditable(message.id) ? context.onEditMessage : undefined}
        onFollowup={handleFollowup}
        onAction={activateAction}
        // Support keeps the answers as they are, though a question that did not reach it goes again
        onRetry={message.isRetryAvailable && !isLimitHolding && (!isWithSupport || isMessageResent(message.id))
          ? handleRegenerate
          : undefined}
        noFailureCaption={message.id === statusFailedMessage?.id}
        onRegenerate={canRegenerate ? handleRegenerate : undefined}
        onRate={isHistoryCached ? undefined : rateMessage}
        onReport={context.onReportMessage}
        onTextRevealSessionConsumed={consumeTextRevealSession}
        onTextRevealSessionSettled={settleTextRevealSession}
        onTextRevealProgress={context.onTextRevealProgress}
        onTextRevealComplete={context.onTextRevealProgress}
        supportUploads={supportUploads}
        onOpenAttachment={handleOpenAttachment}
        onCancelUpload={discardAttachmentMessage}
        onRetryUpload={retryAttachmentMessage}
      />
    );
  });

  const handleComposerHeightChange = useLastCallback((
    height: number,
    context: AgentConversationComposerHeightContext,
  ) => {
    const shouldGlide = isAttachmentStripLeavingRef.current;
    isAttachmentStripLeavingRef.current = false;
    updateAgentV2InputBarSpacing(
      context.messagesElement,
      height,
      context.getIsAtBottom,
      context.messagesElement.parentElement ?? context.messagesElement,
      context.onTextRevealProgress,
      shouldGlide,
    );
  });

  // A question a limit kept from starting offers Retry once the limit has reset, unless its caption already does
  const canRetryAdmission = composerStatus?.mode === 'informational'
    && Boolean(composerStatus.clientRunId)
    && !lastMessage?.isRetryAvailable;
  // Retry turns the failure under the question to dust, as Retry under a failed answer does
  const [isStatusRetried, markStatusRetried, unmarkStatusRetried] = useFlag();
  const handleRetryAdmission = useLastCallback(() => {
    runSendAction(retry);

    function retry() {
      markStatusRetried();
      retryAdmission();
    }
  });
  // A retry that ends without the server taking it leaves the status in place
  useEffect(() => {
    if (!isRunActive) unmarkStatusRetried();
  }, [isRunActive, unmarkStatusRetried]);
  // The chat ends with the limit, as in the design, which takes the place of the activity once no answer is running
  const currentChatStatus = useMemo(() => (composerStatus && !isRunActive ? (
    <AgentComposerStatus
      key="status"
      status={composerStatus}
      isRetryDisabled={isInputDisabled}
      onRetry={canRetryAdmission ? handleRetryAdmission : undefined}
      onExpired={refreshExpiredComposerStatus}
    />
  ) : undefined), [
    canRetryAdmission, handleRetryAdmission, isInputDisabled, isRunActive, refreshExpiredComposerStatus,
    composerStatus,
  ]);
  const previousChatStatus = usePrevious2(currentChatStatus);
  // The retried status stays for the list to turn it to dust, and goes once the list lets it go
  const isStatusDissolving = isStatusRetried && !currentChatStatus && Boolean(previousChatStatus);
  const chatStatus = isStatusDissolving ? previousChatStatus : currentChatStatus;
  const handleDissolveStart = useLastCallback(() => {
    releaseMessages();
    unmarkStatusRetried();
  });

  const renderComposer = useLastCallback((props: AgentConversationComposerProps) => (
    <AgentV2Composer
      {...props}
      isActive={isActive}
      isDimmed={isLimitHolding}
      placeholder={isWithSupport ? lang('$agent_support_placeholder') : undefined}
      canSendWithoutConsent={isWithSupport}
      onConfirmSend={isWithSupport ? confirmSupportMessage : undefined}
      isSendAlwaysShown
    />
  ));
  const draftAttachments = attachmentDraft.attachments;
  const isPreparingAttachments = attachmentDraft.isPreparing;
  const composerAttachments = useMemo(() => (canAttachToSupport ? {
    renderStrip: (isDictating: boolean) => (
      <AgentComposerAttachments
        attachments={draftAttachments}
        isPreparing={isPreparingAttachments}
        isOpenDisabled={isDictating}
        onOpen={handleOpenDraftAttachment}
        onRemove={attachmentDraft.remove}
      />
    ),
    hasFiles: draftAttachments.length > 0,
    isAttachDisabled: draftAttachments.length >= AGENT_SUPPORT_MAX_ATTACHMENTS,
    onAttach: attachmentDraft.pick,
  } : undefined), [attachmentDraft.pick, attachmentDraft.remove, canAttachToSupport, draftAttachments,
    handleOpenDraftAttachment, isPreparingAttachments]);
  // The device's copy of the history stands in for it only in a chat that opens at its end. One that opens at its first
  // unread message, may do so as its list row is the device's copy too, or opens where it was left before it mounted
  // again waits for the history, which alone places it there, and after a failed load shows the failure as without
  // the copy.
  const shownSupportRating = chosenRating?.value ?? support?.rating;
  const isLinkedDiscussion = Boolean(session?.scrollToStartRequest || session?.initial?.shouldScrollToStart);
  const isCachedHistoryHidden = isHistoryCached
    && (isLinkedDiscussion || unreadStart !== undefined || isUnreadStateUnknown || Boolean(session?.initial));
  const conversation = useMemo(() => ({
    messages: isCachedHistoryHidden ? NO_MESSAGES : shownMessages,
    hints,
    // A news discussion shows its post, a new chat its question, and a thread the device's copy of its history, while
    // the server is still preparing them
    isInitialLoadComplete: isLinkedDiscussion
      ? isInitialLoadComplete && !isCachedHistoryHidden && !isShowingCachedHistory
      : isInitialLoadComplete || isOpeningNews || hasPendingQuestion || (isHistoryCached && !isCachedHistoryHidden),
    hasOpeningQuestion: hasPendingQuestion,
    // A new chat has no history to wait for, nor does a chat that opens with the history it had
    hasHistoryPlaceholder: (target?.kind === 'thread' && !isOpenedWithCachedHistory) || isPostLoadedUnderPlaceholder,
    // The placeholder takes the shape of what the chat's list row says it holds
    historyPlaceholderLayout,
    unreadMessageId: firstUnread?.messageId,
    loadFailure: historyFailure && { ...historyFailure, onRetry: retryHistory },
    isRunActive: isAgentRunActive,
    queuedMessageCount,
    textRevealPresentations,
    dissolvingMessageIds,
    isFooterDissolving: isStatusDissolving,
    onDissolveStart: handleDissolveStart,
    renderMessage,
    // The rows read the rating of the closed request through `renderMessage`, and render again as it changes
    // eslint-disable-next-line react-hooks-static-deps/exhaustive-deps
  }), [
    shownSupportRating, unratableEventId,
    dissolvingMessageIds, firstUnread, handleDissolveStart, hasPendingQuestion, historyFailure,
    historyPlaceholderLayout, hints, isAgentRunActive, isCachedHistoryHidden, isHistoryCached, isInitialLoadComplete,
    isLinkedDiscussion, isOpenedWithCachedHistory, isOpeningNews, isPostLoadedUnderPlaceholder, isStatusDissolving,
    isShowingCachedHistory, queuedMessageCount,
    renderMessage, retryHistory, shownMessages, target, textRevealPresentations,
  ]);
  // A question sent during an answer is queued behind it, so the field sends while Stop waits in the microphone's place
  const composer = useMemo(() => ({
    // A message waits for its picked files to be prepared
    isDisabled: isSendDisabled || isPreparingAttachments,
    isQueueing: isSendQueued,
    sentQueuedMessage,
    returnedDraft: withdrawnMessage,
    attachments: composerAttachments,
    // A message going to support gets no answer to stop
    canStop: canStopRun && !isRunForSupport,
    onStop: handleStop,
    onSendMessage: handleSendMessage,
    onSendHint: handleHint,
    onHeightChange: handleComposerHeightChange,
    onRequestConsent: requestAction,
    render: renderComposer,
  }), [
    canStopRun, handleComposerHeightChange, handleStop, isRunForSupport, isSendDisabled, isSendQueued,
    handleHint, renderComposer, requestAction, handleSendMessage, sentQueuedMessage, withdrawnMessage,
    composerAttachments, isPreparingAttachments,
  ]);
  const history = useMemo<AgentConversationHistory>(() => ({
    hasOlderMessages,
    olderMessagesCursor,
    isLoading: isLoadingOlderMessages,
    mode: 'continuous',
    loadOlderMessages,
  }), [hasOlderMessages, isLoadingOlderMessages, loadOlderMessages, olderMessagesCursor]);
  const slots = useMemo(() => ({
    messageListFooter: chatStatus,
    runActivity: !chatStatus && isActivityAfterQuestion
      ? (
        <AgentRunActivity
          key="activity"
          activity={stoppedActivity ?? activity}
          isStopped={Boolean(stoppedActivity)}
          handoff={activityHandoff}
        />
      )
      : undefined,
    bottomStickDependency: chatStatus ?? activity,
  }), [activity, activityHandoff, chatStatus, isActivityAfterQuestion, stoppedActivity]);
  // The server keeps a thread nameless until it holds a message; the question shows until then, as on mobile
  const isNamedThread = Boolean(thread?.messageCount);
  const discussionNaming = deferredDiscussion?.kind === 'news' ? deferredDiscussion.discussionNaming : undefined;
  // A digest's discussion goes by the digest's day until the user names it, or by the title of its post until the day
  // is known
  const digestWindowEnd = (thread?.digest ?? loadedDigest)?.windowEnd;
  const digestTitle = digestWindowEnd ? formatAgentDigestDiscussionTitle(lang, digestWindowEnd) : undefined;
  const isUncreatedDigest = deferredDiscussion?.kind === 'digest' && !thread;
  const firstQuestion = firstOutgoingMessage?.text ?? initialMessage ?? news?.headline
    ?? (target?.kind === 'digest' ? lang('$agent_digest_title') : undefined);
  const hasMessages = messages.length > 0;
  // A chat whose thread is known or on its way has the menu
  const hasMenu = Boolean(target || thread) || hasMessages || isOpeningNews;
  const supportChatTitle = getAgentV2SupportChatTitle(lang, support, thread?.hasCustomTitle);
  const header = useMemo<AgentConversationHeader | undefined>(() => (target ? {
    // A known thread whose history has not loaded yet has a name that is not known yet either.
    // An empty name is no name, so the header keeps the question rather than going blank.
    title: (supportChatTitle || (isNamedThread ? thread?.title : undefined) || digestTitle || discussionNaming?.title
      || firstQuestion) ?? (target.kind === 'thread' && !thread ? '' : lang('New Chat')),
    icon: supportChatTitle
      ? undefined
      : isNamedThread || thread?.digest
        ? thread?.icon
        : (isUncreatedDigest ? DIGEST_DISCUSSION_ICON : discussionNaming?.icon),
    subtitle: isWithSupport ? getSupportSubtitle(lang, support!.state, supportOperator?.name) : undefined,
    hasBackButton: Boolean(onBack),
    hasMenu,
    canRequestSupport,
  } : undefined), [
    canRequestSupport, digestTitle, discussionNaming, firstQuestion, hasMenu, isNamedThread, isUncreatedDigest,
    isWithSupport, lang, onBack, support, supportChatTitle, supportOperator, target, thread,
  ]);
  const handleDelete = useLastCallback(() => {
    onDelete!(thread, cancelPendingRequests);
  });
  // A news discussion the user hasn't written in, before consent or after it, is left out of the chat list and has
  // nothing to delete; a question sent here counts at once
  const isUntouchedNews = Boolean(news || thread?.digest || target?.kind === 'digest'
    || (target?.kind === 'thread' && target.isNews)) && !firstOutgoingMessage
    && !(thread && getIsAgentV2ThreadStarted(thread));
  const canDelete = Boolean(onDelete && hasMenu && !isUntouchedNews);
  // The header's button asks before the chat is handed to an operator, as long as the config keeps support in the menu
  const [supportRequestSource, setSupportRequestSource] = useState<AgentV2SupportRequestSource>();
  const [pendingSupportRequestSource, setPendingSupportRequestSource] = useState<AgentV2SupportRequestSource>();
  const closeSupportRequest = useLastCallback(() => setSupportRequestSource(undefined));
  useEffect(() => {
    if (!isSupportEntryVisible || !isMenuSupportEnabled) closeSupportRequest();
  }, [closeSupportRequest, isMenuSupportEnabled, isSupportEntryVisible]);
  const confirmSupportRequest = useLastCallback(() => {
    if (supportRequestSource && canRequestSupport && isMenuSupportEnabled && !pendingSupportRequestSource) {
      setPendingSupportRequestSource(supportRequestSource);
    }
  });
  const currentThreadId = thread?.id ?? (target?.kind === 'thread' ? target.threadId : undefined);
  useEffect(() => {
    if (!pendingSupportRequestSource) return undefined;
    if (!isActive || !isSupportEntryVisible || !isMenuSupportEnabled || !canRequestSupport) {
      setPendingSupportRequestSource(undefined);
      return undefined;
    }

    let isCurrent = true;
    async function requestSupportWithFreshThreads() {
      const result = await callApi('listAgentV2Threads', { limit: AGENT_THREAD_LIST_PAGE_SIZE });
      if (!isCurrent) return;
      if (!result?.ok) {
        setPendingSupportRequestSource(undefined);
        showError({ error: 'An error occurred' });
        return;
      }

      const supportThread = findAgentV2SupportThread(result.value.threads);
      setPendingSupportRequestSource(undefined);
      if (supportThread) {
        if (supportThread.id !== currentThreadId) onSelectThread?.(supportThread.id);
        return;
      }
      requestSupport(pendingSupportRequestSource!);
    }
    void requestSupportWithFreshThreads();
    return () => {
      isCurrent = false;
    };
  }, [
    canRequestSupport, currentThreadId, isActive, isMenuSupportEnabled, isSupportEntryVisible, onSelectThread,
    pendingSupportRequestSource, requestSupport, showError,
  ]);
  // Support's request is closed only once the server holds it, and asks before it closes
  const [isCloseSupportOpen, openCloseSupport, closeCloseSupport] = useFlag();
  const canCloseSupport = getIsAgentV2SupportActive(loadedThread);
  const actions = useMemo(() => ({
    onBack: onBack ?? switchToWallet,
    onReportProblem: reportProblem,
    onRequestSupport: isSupportEntryVisible && isSupportRequestVisible && isMenuSupportEnabled
      ? setSupportRequestSource
      : undefined,
    onCloseSupport: canCloseSupport ? openCloseSupport : undefined,
    onScroll,
    onDelete: canDelete ? handleDelete : undefined,
  }), [
    canCloseSupport, canDelete, handleDelete, isMenuSupportEnabled, isSupportEntryVisible, isSupportRequestVisible,
    onBack, onScroll, openCloseSupport, reportProblem, switchToWallet,
  ]);

  return (
    <>
      <AgentConversationShell
        isActive={isActive}
        animationLevel={animationLevel}
        conversation={conversation}
        composer={composer}
        history={history}
        slots={slots}
        header={header}
        actions={actions}
        session={session}
        // An operator answers in seconds or minutes, if at all, so the chat scrolls as a messenger does
        noLiveTail={isWithSupport}
      />
      <AgentSupportRequestModal
        isOpen={isSupportEntryVisible && Boolean(supportRequestSource)}
        // The server sends the operator no addresses without consent or a wallet
        hasWalletAddresses={Boolean(hasConsent) && hasWallet}
        canConfirm={canRequestSupport && !pendingSupportRequestSource}
        onClose={closeSupportRequest}
        onConfirm={confirmSupportRequest}
      />
      <AgentSupportSendWarningModal warning={supportSendWarning} onClose={closeSupportSendWarning} />
      <AgentSupportCloseModal
        isOpen={isCloseSupportOpen && canCloseSupport}
        onClose={closeCloseSupport}
        onConfirm={closeSupport}
      />
    </>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  return {
    animationLevel: global.settings.animationLevel,
    hasWallet: Boolean(global.currentAccountId),
    isSupportSafetyNoticeShown: global.settings.isAgentSupportSafetyNoticeShown,
    isMenuSupportEnabled: selectIsAgentSupportEntryPointEnabled(global, 'agentChatMenu'),
  };
})(AgentV2Classic));

function getStatusFailedMessage(lastMessage: AgentMessage | undefined, status: AgentV2ComposerStatus) {
  const code = lastMessage?.error?.code;
  return code && STATUS_KIND_BY_ERROR_CODE[code] === status.kind ? lastMessage : undefined;
}

function insertSupportSafetyNotice(messages: AgentMessage[], afterMessageId?: number) {
  const index = afterMessageId === undefined ? -1 : messages.findIndex(({ id }) => id === afterMessageId);
  if (afterMessageId !== undefined && index < 0) return messages;

  const notice: AgentMessage = {
    id: SUPPORT_SAFETY_NOTICE_MESSAGE_ID,
    text: '',
    isOutgoing: false,
    supportEvent: { code: 'safety_notice' },
    timestamp: messages[index]?.timestamp ?? Date.now(),
  };
  return [...messages.slice(0, index + 1), notice, ...messages.slice(index + 1)];
}

function getIsMessageShown({ supportEvent }: AgentMessage) {
  return supportEvent?.code !== 'operator_joined';
}

function findLatestOperator(messages: AgentMessage[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const { operator, supportEvent } = messages[index];
    if (operator) return operator;
    if (supportEvent?.code === 'operator_joined' && supportEvent.operatorName) {
      return { name: supportEvent.operatorName };
    }
  }
  return undefined;
}

/**
 * The agent's answers that name it: the first after another author's or after a line about support, as Telegram names
 * a member at the start of their messages, the user's messages in between changing nothing. An operator names
 * themselves at the start of each run of theirs instead.
 */
function getAgentAuthorHeadIds(messages: AgentMessage[]) {
  const headIds = new Set<number>();
  let previousAuthor: string | undefined;
  for (const message of messages) {
    if (message.isOutgoing || (!message.supportEvent && !getHasIncomingContent(message))) continue;
    const author = getMessageAuthor(message);
    if (author === 'agent' && previousAuthor !== 'agent') headIds.add(message.id);
    previousAuthor = author;
  }
  return headIds;
}

// An answer that shows nothing, as one left empty by Stop, has no author to show
function getHasIncomingContent({
  isTyping, text, semanticContent, tableReferences, actions, followups, error, failureText, attachments,
}: AgentMessage) {
  return Boolean(isTyping || text || semanticContent || tableReferences?.length || actions?.length
    || followups?.length || error || failureText || attachments?.length);
}

// The line under the chat's title names support itself: the operator, or the wait for one
function getSupportSubtitle(
  lang: LangFn, state: 'waiting' | 'operator' | 'closed', operatorName?: string,
): string {
  return state === 'operator' ? operatorName ?? lang('$agent_support_label') : lang('$agent_support_waiting');
}
