import React, { memo } from '../../lib/teact/teact';

import type { AgentConversationComposerProps } from '../agent/AgentConversationShell';
import type { AgentInputBarSupport } from '../agent/AgentInputBar';

import { getReturnKeyAction } from '../agent/helpers/composerReturnKey';
import { getIsAgentDictationSupported } from '../agent/helpers/dictationSupport';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useAgentTranscriptReveal from '../agent/hooks/useAgentTranscriptReveal';
import useAgentV2Dictation from '../agent/hooks/useAgentV2Dictation';

import AgentInputBar from '../agent/AgentInputBar';
import { AgentDictationAnnouncement, AgentDictationNotice } from './AgentStatusNotice';

type OwnProps = AgentConversationComposerProps & {
  isActive: boolean;
  placeholder?: string;
  isDimmed?: boolean;
  /** Sends go at once, as to an operator, while dictation still asks for consent through `onRequestConsent` */
  canSendWithoutConsent?: boolean;
  support?: AgentInputBarSupport;
  hasSearchCircle?: boolean;
  /** Send waits in the field for an empty draft too, as in a chat */
  isSendAlwaysShown?: boolean;
  /** Asked before the draft `text` goes, the draft staying until it calls `send` */
  onConfirmSend?: (text: string, send: NoneToVoidFunction) => void;
  onFocus?: NoneToVoidFunction;
};

const IS_DICTATION_SUPPORTED = getIsAgentDictationSupported();

/**
 * The agent's input bar with dictation: a transcript goes into the draft for the user to send, or goes as the question
 * for a recording sent from the field. The recording's level changes many times a second, so it renders this bar
 * alone rather than the screen around it.
 */
function AgentV2Composer({
  isActive, inputValue, isDisabled, canSendWithoutConsent, onInput, onKeyDown, onSend, onRequestConsent, onConfirmSend,
  ...props
}: OwnProps) {
  const lang = useLang();
  const { reveal, revealTranscript, finishReveal } = useAgentTranscriptReveal({ inputValue, onInput });

  const confirmAndSend = useLastCallback((text: string) => {
    if (onConfirmSend && !isDisabled) {
      onConfirmSend(text, onSend);
    } else {
      onSend();
    }
  });

  // The draft stays while the consent sheet asks, and goes once the user allows the Agent
  const handleSend = useLastCallback(() => {
    if (finishReveal()) return;
    if (onRequestConsent && !canSendWithoutConsent) {
      if (inputValue.trim()) onRequestConsent(onSend, props.inputRef.current);
      return;
    }
    confirmAndSend(inputValue);
  });

  // A recording sent from the field goes as the question, after the draft, as on mobile. While sending is blocked, as
  // by a limit, it comes into the draft as a transcript does.
  const sendTranscript = useLastCallback((text: string) => {
    if (isDisabled) return false;
    const draft = finishReveal() ?? inputValue;
    const question = [draft.trim(), text.trim()].filter(Boolean).join(' ');
    if (question) {
      onInput(question);
      confirmAndSend(question);
    }
    return true;
  });

  const dictation = useAgentV2Dictation({
    isActive, langCode: lang.code, onTranscript: revealTranscript, onSendTranscript: sendTranscript,
  });
  const {
    notice, failure, failureCount, dismissNotice,
  } = dictation;

  // Typing makes a dictation notice about an earlier phrase stale. A transcript still being written comes whole
  // first, and the keystroke goes.
  const handleInput = useLastCallback((value: string) => {
    if (notice) dismissNotice();
    if (finishReveal()) return;
    onInput(value);
  });

  // Enter and Send while a transcript is being written write the rest of it, for the user to send. While the user
  // records or the recording is recognized, Enter sends nothing: the draft goes with the recording, if it is sent.
  const handleKeyDown = useLastCallback((event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const isSending = getReturnKeyAction(event) === 'send';
    if (isSending && (dictation.phase !== 'idle' || finishReveal())) {
      event.preventDefault();
      return;
    }
    if (isSending && ((onRequestConsent && !canSendWithoutConsent) || onConfirmSend)) {
      event.preventDefault();
      handleSend();
      return;
    }
    onKeyDown(event);
  });

  const handleHeldDictation = useLastCallback(() => {
    onRequestConsent!(dictation.start);
  });

  return (
    <AgentInputBar
      {...props}
      inputValue={inputValue}
      isDisabled={isDisabled}
      dictation={IS_DICTATION_SUPPORTED ? dictation : undefined}
      dictationNotice={notice ? <AgentDictationNotice notice={notice} /> : undefined}
      dictationAnnouncement={failure
        ? <AgentDictationAnnouncement key={failureCount} failure={failure} />
        : undefined}
      transcriptReveal={reveal}
      isDictationHeld={Boolean(onRequestConsent)}
      onHeldDictation={handleHeldDictation}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onSend={handleSend}
    />
  );
}

export default memo(AgentV2Composer);
