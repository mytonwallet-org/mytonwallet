import type { ElementRef } from '../../../lib/teact/teact';
import { useEffect, useState } from '../../../lib/teact/teact';

import type { SearchDictationHold } from './useSearchDictationRequest';

import captureEscKeyListener from '../../../util/captureEscKeyListener';

import useInterval from '../../../hooks/useInterval';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useAgentV2Dictation from '../../agent/hooks/useAgentV2Dictation';

const ELAPSED_INTERVAL_MS = 1000;

/**
 * Dictation into the search field through the Agent's dictation: the transcript becomes the query.
 *
 * It runs only while mounted in the open search, so closing the search, which an account switch also does, stops
 * the recording. `isStartRequested` starts a recording, and `onStart` lets the requester drop the request.
 */
export default function useSearchDictation({
  hold, isStartRequested, inputRef, onStart, onTranscript,
}: {
  hold?: SearchDictationHold;
  isStartRequested: boolean;
  inputRef: ElementRef<HTMLInputElement>;
  onStart: NoneToVoidFunction;
  onTranscript: (text: string) => void;
}) {
  const lang = useLang();
  const dictation = useAgentV2Dictation({ isActive: true, langCode: lang.code, onTranscript });
  const {
    phase, transcriptCount, start, finish, cancel, cancelRecognition, getElapsedMs,
  } = dictation;
  const isDictating = phase !== 'idle';
  // The countdown warns when the recording approaches its limit
  const [elapsedMs, setElapsedMs] = useState(0);

  useInterval(() => setElapsedMs(getElapsedMs()), phase === 'recording' ? ELAPSED_INTERVAL_MS : undefined);

  // A new recording does not show the countdown left from the previous one
  useEffect(() => {
    if (phase === 'recording') setElapsedMs(0);
  }, [phase]);

  useEffect(() => {
    if (!isStartRequested) return;

    onStart();
    if (!hold?.controller.signal.aborted) start();
  }, [hold, isStartRequested, onStart, start]);

  // Releasing before the lazy chunk arrives invalidates the start request too. A recording that stops by itself,
  // as at its limit, ends the hold, and letting go then does nothing more.
  const endHold = useLastCallback((currentHold: SearchDictationHold) => {
    if (phase === 'recognizing') return;

    if (currentHold.shouldFinish) finish();
    else cancel();
  });

  useEffect(() => {
    if (!hold || hold.controller.signal.aborted) return undefined;

    const { signal } = hold.controller;
    const handleAbort = () => endHold(hold);
    signal.addEventListener('abort', handleAbort);
    return () => signal.removeEventListener('abort', handleAbort);
  }, [hold, endHold]);

  useEffect(() => {
    if (phase === 'recognizing' && hold && !hold.controller.signal.aborted) hold.controller.abort();
  }, [hold, phase]);

  // The transcript reaches the field before the count changes, so the caret can go to its end here
  useEffect(() => {
    if (!transcriptCount) return;

    const input = inputRef.current!;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [inputRef, transcriptCount]);

  const cancelDictation = useLastCallback(() => {
    if (phase === 'recording') cancel();
    else cancelRecognition();
  });

  // Escape cancels the dictation before it closes the search
  useEffect(() => (isDictating ? captureEscKeyListener(cancelDictation) : undefined), [cancelDictation, isDictating]);

  return { dictation, elapsedMs, cancelDictation };
}
