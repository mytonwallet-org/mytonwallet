import type {
  AgentV2SupportAttachmentUpload,
  AgentV2SupportUploadBegin,
  AgentV2SupportUploadChunk,
  AgentV2SupportUploadCompletion,
} from '../../api/agentV2/types';
import type { AgentMessage, AgentMessageAttachment } from '../../global/types';
import type { AgentChunkedUpload, AgentOutgoingAttachment } from './agentSupportAttachments';

import { base64FromArrayBuffer } from '../../util/casting';
import { releaseAgentOutgoingAttachment, renewAgentOutgoingAttachmentUrls } from './agentSupportAttachments';

/** The SDK's support uploads, each of which throws the server's error code on failure */
export interface AgentSupportUploadApi {
  uploadAttachment: (upload: AgentV2SupportAttachmentUpload) => Promise<{ attachmentId: string }>;
  beginUpload: (upload: AgentV2SupportUploadBegin) => Promise<{
    uploadId: string; chunkSize: number; chunkCount: number;
  }>;
  uploadChunk: (chunk: AgentV2SupportUploadChunk) => Promise<void>;
  completeUpload: (completion: AgentV2SupportUploadCompletion) => Promise<{ attachmentId: string }>;
}

/** Why the files of a message to support did not upload, which tells whether sending it again may help */
type AgentSupportUploadFailureReason = 'tooLarge' | 'unsupported' | 'supportClosed' | 'connection' | 'other';

interface AgentSupportUploadFailure {
  reason: AgentSupportUploadFailureReason;
  /** The kind of the file that failed, which tells the limit it exceeds */
  kind: AgentMessageAttachment['kind'];
}

/**
 * How the files of a message to support upload: each one's progress from 0 to 1 by its local id, `undefined` while it
 * goes at once, which tells nothing on its way; with a `failure` once they stopped
 */
export interface AgentAttachmentUpload {
  progress: Record<string, number | undefined>;
  failure?: AgentSupportUploadFailure;
}

/** How support's request for the app's logs offers to share them */
type AgentSupportLogsRequestState = 'hidden' | 'shareable' | 'sharing' | 'shared';

export type AgentV2SupportUploads = ReturnType<typeof createAgentV2SupportUploads>;

/** The files of a message that one chat hands over to another, which takes them over under its own id */
export type AgentSupportHandedUpload = UploadEntry;

interface UploadEntry {
  attachments: AgentOutgoingAttachment[];
  /** The wallet the message was written under, which it goes for only */
  accountId?: string;
  uploadingAttachment?: AgentOutgoingAttachment;
  failure?: AgentSupportUploadFailure;
  /** Whether the server has taken the message, which is on its way while this is unknown */
  isSent?: boolean;
}

const UPLOAD_NOT_FOUND = 'support_upload_not_found';
const UPLOAD_INCOMPLETE = 'support_upload_incomplete';

/**
 * The failure of an upload of a file of `kind` that threw `error`. An error without the server's code never reached
 * the server, which another try may.
 */
export function getAgentSupportUploadFailure(
  error: unknown, kind: AgentMessageAttachment['kind'],
): AgentSupportUploadFailure {
  const code = (error as { code?: unknown } | undefined)?.code;
  return { reason: typeof code === 'string' ? getFailureReason(code) : 'connection', kind };
}

export function getCanRetryAgentSupportUpload({ reason }: AgentSupportUploadFailure) {
  return reason === 'connection' || reason === 'other';
}

export function getAgentSupportUploadFailureLangKey({ reason, kind }: AgentSupportUploadFailure) {
  switch (reason) {
    case 'tooLarge':
      return kind === 'video' ? '$agent_support_upload_video_too_large' : '$agent_support_upload_too_large';
    case 'unsupported':
      return '$agent_support_upload_unsupported';
    case 'supportClosed':
      return '$agent_support_upload_closed';
    case 'connection':
      return '$agent_support_upload_offline';
    case 'other':
      return '$agent_support_upload_failed';
  }
}

/**
 * Uploads `attachment` to the open support ticket of `threadId` and gives its id. A video goes a chunk at a time, and
 * `onProgress` learns of each chunk. A video's upload is kept on it, so a call after a failure sends only the chunks
 * the server has not taken; an upload the server no longer knows, as one an hour old, starts again. Resolves to
 * `undefined` once `isCancelled` tells the upload is no longer wanted.
 */
export async function uploadAgentSupportAttachment(
  api: AgentSupportUploadApi,
  threadId: string,
  attachment: AgentOutgoingAttachment,
  onProgress: NoneToVoidFunction,
  isCancelled: () => boolean,
): Promise<string | undefined> {
  const { kind, mime, fileName, blob, display } = attachment;
  if (kind !== 'video') {
    const dataBase64 = base64FromArrayBuffer(await blob.arrayBuffer());
    if (isCancelled()) return undefined;
    return (await api.uploadAttachment({ threadId, kind, mime, fileName, dataBase64 })).attachmentId;
  }
  let hasRestarted = false;
  let hasResent = false;
  while (true) {
    if (!attachment.chunkedUpload) {
      const { uploadId, chunkSize, chunkCount } = await api.beginUpload({
        threadId,
        kind,
        mime,
        fileName,
        byteSize: blob.size,
        ...(display.width && { width: display.width }),
        ...(display.height && { height: display.height }),
        ...(display.durationMs !== undefined && { durationMs: display.durationMs }),
      });
      attachment.chunkedUpload = { uploadId, chunkSize, chunkCount, sentIndexes: new Set() };
    }
    const upload = attachment.chunkedUpload;
    try {
      for (let index = 0; index < upload.chunkCount; index++) {
        if (upload.sentIndexes.has(index)) continue;
        if (isCancelled()) return undefined;
        const start = index * upload.chunkSize;
        const dataBase64 = base64FromArrayBuffer(await blob.slice(start, start + upload.chunkSize).arrayBuffer());
        if (isCancelled()) return undefined;
        await api.uploadChunk({ threadId, uploadId: upload.uploadId, index, dataBase64 });
        upload.sentIndexes.add(index);
        onProgress();
      }
      if (isCancelled()) return undefined;
      return (await api.completeUpload({ threadId, uploadId: upload.uploadId })).attachmentId;
    } catch (error) {
      const code = (error as { code?: unknown } | undefined)?.code;
      if (code === UPLOAD_NOT_FOUND && !hasRestarted) {
        hasRestarted = true;
        attachment.chunkedUpload = undefined;
      } else if (code === UPLOAD_INCOMPLETE && !hasResent) {
        // The server lacks a chunk this side counts as sent, so each goes again
        hasResent = true;
        upload.sentIndexes.clear();
      } else {
        throw error;
      }
      onProgress();
    }
  }
}

/**
 * A request for logs of `eventMessageId` among `messages` reads as shared once the server has taken a message of the
 * user's after it with logs, and waits while logs are being prepared or are on their way; logs whose message did not
 * go offer it again
 */
export function getAgentSupportLogsRequestState(
  messages: AgentMessage[],
  eventMessageId: number,
  uploads: Pick<AgentV2SupportUploads, 'getIsSent' | 'getIsSending' | 'getIsPreparingLogs'>,
  canShare: boolean,
): AgentSupportLogsRequestState {
  if (!canShare) return 'hidden';
  const index = messages.findIndex(({ id }) => id === eventMessageId);
  const sharedLogs = messages.slice(index + 1).filter(({ isOutgoing, attachments }) => (
    isOutgoing && attachments?.some(({ kind }) => kind === 'logs')
  ));
  if (sharedLogs.some(({ id }) => uploads.getIsSent(id))) return 'shared';
  if (uploads.getIsPreparingLogs() || sharedLogs.some(({ id }) => uploads.getIsSending(id))) return 'sharing';
  return 'shareable';
}

/**
 * The files of the messages a chat sends to support, by the messages' ids, until their bubbles show the history's
 * copies of them, and the logs it prepares. A change to a message's files tells the subscribers of that message, and
 * one to logs the subscribers of logs, which read the state again.
 */
export function createAgentV2SupportUploads(api: AgentSupportUploadApi, getActiveAccountId: () => string | undefined) {
  const entries = new Map<number, UploadEntry>();
  const listenersByMessageId = new Map<number, Set<NoneToVoidFunction>>();
  const logsListeners = new Set<NoneToVoidFunction>();
  let isPreparingLogs = false;

  return {
    register,
    upload,
    getUpload,
    getAttachments,
    getHasFiles: (messageId: number) => entries.has(messageId),
    getHasUploadedFiles,
    getHasFailures: () => [...entries.values()].some(({ failure }) => failure),
    getIsSent,
    getIsSending,
    startSending,
    finishSending,
    forgetUploadedFiles,
    getIsPreparingLogs: () => isPreparingLogs,
    setIsPreparingLogs,
    getIsDiscardable,
    discard,
    discardAll,
    handOver,
    takeOver,
    releaseSent,
    subscribe,
    subscribeToLogs,
    dispose,
  };

  function register(messageId: number, attachments: AgentOutgoingAttachment[]) {
    entries.set(messageId, { attachments, accountId: getActiveAccountId() });
    notify(messageId);
  }

  /**
   * Uploads the files of `messageId` and gives their ids, those that uploaded before kept; `undefined` when one failed,
   * which the message then holds, or once `isCancelled`. A message without files has none to give.
   */
  async function upload(threadId: string, messageId: number, isCancelled: () => boolean) {
    const entry = entries.get(messageId);
    if (!entry) return [];
    entry.failure = undefined;
    notify(messageId);
    let attachment = entry.attachments[0];
    const handleProgress = () => notify(messageId);
    try {
      const ids: string[] = [];
      for (attachment of entry.attachments) {
        entry.uploadingAttachment = attachment;
        notify(messageId);
        attachment.attachmentId ??= await uploadAgentSupportAttachment(
          api, threadId, attachment, handleProgress, isCancelled,
        );
        if (!attachment.attachmentId) return undefined;
        ids.push(attachment.attachmentId);
      }
      // A video takes long to upload, and the wallet may have changed meanwhile: the message then waits with its
      // uploaded files as a failure, which Retry sends once its wallet is back, or the cross removes
      if (entry.accountId !== getActiveAccountId()) {
        entry.failure = { reason: 'other', kind: attachment.kind };
        return undefined;
      }
      return ids;
    } catch (error) {
      if (!isCancelled()) entry.failure = getAgentSupportUploadFailure(error, attachment.kind);
      return undefined;
    } finally {
      entry.uploadingAttachment = undefined;
      notify(messageId);
    }
  }

  /** How the files of `messageId` upload, or why they failed; `undefined` for a message with none on their way */
  function getUpload(messageId: number): AgentAttachmentUpload | undefined {
    const entry = entries.get(messageId);
    if (!entry || (!entry.failure && entry.attachments.every(({ attachmentId }) => attachmentId))) return undefined;
    const progress: AgentAttachmentUpload['progress'] = {};
    entry.attachments.forEach((attachment) => {
      const isUploading = attachment === entry.uploadingAttachment;
      progress[attachment.display.id] = getAttachmentUploadProgress(attachment, isUploading);
    });
    return { progress, ...(entry.failure && { failure: entry.failure }) };
  }

  /** How the message `messageId` shows its files while the browser holds them */
  function getAttachments(messageId: number) {
    return entries.get(messageId)?.attachments.map(({ display }) => display);
  }

  /** Some files of `messageId` have uploaded already, as those of a message that goes again */
  function getHasUploadedFiles(messageId: number) {
    return Boolean(entries.get(messageId)?.attachments.some(({ attachmentId }) => attachmentId));
  }

  /** The server has taken the message `messageId`, as it has one of the history, whose files are not on the device */
  function getIsSent(messageId: number) {
    const entry = entries.get(messageId);
    return !entry || entry.isSent === true;
  }

  /** The message `messageId` is on its way: waiting, uploading its files or being sent */
  function getIsSending(messageId: number) {
    const entry = entries.get(messageId);
    return Boolean(entry && entry.isSent === undefined && !entry.failure);
  }

  /** The message `messageId` goes again after it did not */
  function startSending(messageId: number) {
    const entry = entries.get(messageId);
    if (entry?.isSent !== false) return;
    entry.isSent = undefined;
    notify(messageId);
  }

  /** The server took the message `messageId`, or it stopped without the server having taken it */
  function finishSending(messageId: number, isSent: boolean) {
    const entry = entries.get(messageId);
    if (!entry || entry.isSent) return;
    entry.isSent = isSent;
    notify(messageId);
  }

  /** The server no longer has the files of `messageId` that uploaded, which upload again */
  function forgetUploadedFiles(messageId: number) {
    entries.get(messageId)?.attachments.forEach((attachment) => {
      attachment.attachmentId = undefined;
      attachment.chunkedUpload = undefined;
    });
    notify(messageId);
  }

  /** A message whose files wait, upload or failed can be dropped; once they have all uploaded, it is being sent */
  function getIsDiscardable(messageId: number) {
    return Boolean(getUpload(messageId));
  }

  function setIsPreparingLogs(isPreparing: boolean) {
    isPreparingLogs = isPreparing;
    logsListeners.forEach((listener) => listener());
  }

  /** The message `messageId` is gone, and so is the browser's copy of its files */
  function discard(messageId: number) {
    const entry = entries.get(messageId);
    if (!entry) return;
    entries.delete(messageId);
    entry.attachments.forEach(releaseAgentOutgoingAttachment);
    notify(messageId, entry);
  }

  /** The chat's messages are gone, cleared, and so are the files of all of them */
  function discardAll() {
    [...entries.keys()].forEach(discard);
  }

  /**
   * Gives the files of `messageId` to another chat, which takes them over with `takeOver`. Their links end with this
   * chat, and the files stay in the browser only while the handed upload is kept.
   */
  function handOver(messageId: number): AgentSupportHandedUpload | undefined {
    const entry = entries.get(messageId);
    if (!entry) return undefined;
    entries.delete(messageId);
    entry.attachments.forEach(releaseAgentOutgoingAttachment);
    notify(messageId, entry);
    return entry;
  }

  /** Takes over the files another chat handed over as those of `messageId`, and gives how the message shows them */
  function takeOver(messageId: number, upload: AgentSupportHandedUpload) {
    upload.attachments.forEach(renewAgentOutgoingAttachmentUrls);
    entries.set(messageId, upload);
    notify(messageId);
    return upload.attachments.map(({ display }) => display);
  }

  /** Lets go of the browser's copy of the files of sent messages whose bubbles show the history's copies by now */
  function releaseSent(messages: AgentMessage[]) {
    messages.forEach(({ id, attachments }) => {
      if (entries.has(id) && attachments?.length && attachments.every(({ urlExpiresAt }) => urlExpiresAt)) {
        discard(id);
      }
    });
  }

  function subscribe(messageId: number, listener: NoneToVoidFunction) {
    let listeners = listenersByMessageId.get(messageId);
    if (!listeners) {
      listeners = new Set();
      listenersByMessageId.set(messageId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && listenersByMessageId.get(messageId) === listeners) listenersByMessageId.delete(messageId);
    };
  }

  /** Follows the logs being prepared and the messages with logs */
  function subscribeToLogs(listener: NoneToVoidFunction) {
    logsListeners.add(listener);
    return () => {
      logsListeners.delete(listener);
    };
  }

  function dispose() {
    entries.forEach(({ attachments }) => attachments.forEach(releaseAgentOutgoingAttachment));
    entries.clear();
    listenersByMessageId.clear();
    logsListeners.clear();
  }

  function notify(messageId: number, entry = entries.get(messageId)) {
    listenersByMessageId.get(messageId)?.forEach((listener) => listener());
    if (entry?.attachments.some(({ kind }) => kind === 'logs')) logsListeners.forEach((listener) => listener());
  }
}

function getFailureReason(code: string): AgentSupportUploadFailureReason {
  switch (code) {
    case 'attachment_too_large':
      return 'tooLarge';
    case 'attachment_type_unsupported':
    case 'attachment_invalid':
      return 'unsupported';
    case 'support_ticket_not_open':
    case 'attachments_not_allowed':
      return 'supportClosed';
    case 'network_error':
    case 'provider_unavailable':
    case 'provider_timeout':
    case 'internal_error':
      return 'connection';
    default:
      return 'other';
  }
}

// How far `attachment` has uploaded, from 0 to 1, or `undefined` while it goes at once and `isUploading`
function getAttachmentUploadProgress(attachment: AgentOutgoingAttachment, isUploading: boolean) {
  if (attachment.attachmentId) return 1;
  const upload = attachment.chunkedUpload;
  const byteSize = attachment.blob.size;
  if (upload && byteSize) {
    let sent = 0;
    upload.sentIndexes.forEach((index) => {
      sent += getChunkLength(upload, index, byteSize);
    });
    return sent / byteSize;
  }
  return isUploading && attachment.kind !== 'video' ? undefined : 0;
}

// Every chunk but the last is exactly the chunk size
function getChunkLength(upload: AgentChunkedUpload, index: number, byteSize: number) {
  return Math.min(Math.max(byteSize - index * upload.chunkSize, 0), upload.chunkSize);
}
