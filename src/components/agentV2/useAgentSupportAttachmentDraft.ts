import { useEffect, useRef, useState } from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { LangFn } from '../../hooks/useLang';
import type { AgentOutgoingAttachment } from './agentSupportAttachments';

import { forceMutation } from '../../lib/fasterdom/fasterdom';
import { logDebugError } from '../../util/logs';
import {
  AGENT_SUPPORT_MAX_ATTACHMENTS,
  AGENT_SUPPORT_MEDIA_ACCEPT,
  AgentSupportVideoTooLargeError,
  prepareAgentSupportMedia,
  releaseAgentOutgoingAttachment,
} from './agentSupportAttachments';

import useLastCallback from '../../hooks/useLastCallback';

const NO_ATTACHMENTS: AgentOutgoingAttachment[] = [];

/**
 * The pictures and videos picked for the next message to support, at most four, prepared one at a time as the server
 * takes them. They go while `canAttach`; once support stops taking files, they are dropped.
 */
export default function useAgentSupportAttachmentDraft(canAttach: boolean, lang: LangFn) {
  const [attachments, setAttachments] = useState(NO_ATTACHMENTS);
  // The files picked that are still being prepared hold their places, so another pick offers only what is left
  const [preparingCount, setPreparingCount] = useState(0);
  const preparingCountRef = useRef(0);
  const attachmentsRef = useRef(attachments);
  const canAttachRef = useRef(canAttach);
  canAttachRef.current = canAttach;
  const isUnmountedRef = useRef(false);

  const update = useLastCallback((next: AgentOutgoingAttachment[]) => {
    attachmentsRef.current = next;
    if (!isUnmountedRef.current) setAttachments(next);
  });

  const addPreparingCount = useLastCallback((delta: number) => {
    preparingCountRef.current += delta;
    if (!isUnmountedRef.current) setPreparingCount(preparingCountRef.current);
  });

  function getRemainingCount() {
    return AGENT_SUPPORT_MAX_ATTACHMENTS - attachmentsRef.current.length - preparingCountRef.current;
  }

  useEffect(() => {
    if (canAttach || !attachmentsRef.current.length) return;
    attachmentsRef.current.forEach(releaseAgentOutgoingAttachment);
    update(NO_ATTACHMENTS);
  }, [canAttach, update]);

  useEffect(() => () => {
    isUnmountedRef.current = true;
    attachmentsRef.current.forEach(releaseAgentOutgoingAttachment);
  }, []);

  const prepare = useLastCallback(async (files: File[]) => {
    const picked = files.slice(0, Math.max(0, getRemainingCount()));
    if (!picked.length) return;
    addPreparingCount(picked.length);
    for (const file of picked) {
      try {
        const attachment = await prepareAgentSupportMedia(file);
        if (isUnmountedRef.current || !canAttachRef.current
          || attachmentsRef.current.length >= AGENT_SUPPORT_MAX_ATTACHMENTS) {
          releaseAgentOutgoingAttachment(attachment);
          continue;
        }
        update([...attachmentsRef.current, attachment]);
      } catch (err) {
        if (isUnmountedRef.current) continue;
        if (!(err instanceof AgentSupportVideoTooLargeError)) logDebugError('Agent support attachment', err);
        getActions().showToast({
          message: lang(err instanceof AgentSupportVideoTooLargeError
            ? '$agent_support_video_too_large'
            : '$agent_support_attachment_failed'),
        });
      }
    }
    addPreparingCount(-picked.length);
  });

  // The picker opens within the click, as browsers allow it only then, so its input comes and goes at once rather than
  // in the next frame's mutation. It stays in the document while the picker is open, as a detached one may never hear
  // of the files picked (Safari) or be collected first.
  const pick = useLastCallback(() => {
    if (!canAttach || getRemainingCount() <= 0) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = AGENT_SUPPORT_MEDIA_ACCEPT;
    input.multiple = true;
    input.hidden = true;
    const removeInput = () => forceMutation(() => input.remove(), document.body);
    input.addEventListener('change', () => {
      const files = input.files ? Array.from(input.files) : [];
      removeInput();
      if (files.length) void prepare(files);
    }, { once: true });
    input.addEventListener('cancel', removeInput, { once: true });
    forceMutation(() => document.body.append(input), document.body);
    input.click();
  });

  const remove = useLastCallback((attachmentId: string) => {
    const attachment = attachmentsRef.current.find(({ display }) => display.id === attachmentId);
    if (!attachment) return;
    releaseAgentOutgoingAttachment(attachment);
    update(attachmentsRef.current.filter((current) => current !== attachment));
  });

  /** Hands the files to the message being sent, which owns them from then on */
  const take = useLastCallback(() => {
    const taken = attachmentsRef.current;
    if (taken.length) update(NO_ATTACHMENTS);
    return taken;
  });

  return {
    attachments,
    isPreparing: preparingCount > 0,
    pick,
    remove,
    take,
  };
}
