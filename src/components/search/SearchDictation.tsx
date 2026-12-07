import type { ElementRef } from '../../lib/teact/teact';
import React, { memo, useLayoutEffect, useRef } from '../../lib/teact/teact';
import { addExtraClass, removeExtraClass } from '../../lib/teact/teact-dom';

import type { SearchDictationHold } from './hooks/useSearchDictationRequest';

import buildClassName from '../../util/buildClassName';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';
import useSearchDictation from './hooks/useSearchDictation';

import AgentDictationCircle from '../agent/AgentDictationCircle';
import AgentDictationStrip from '../agent/AgentDictationStrip';
import AgentFieldGlow from '../agent/AgentFieldGlow';
import AgentIcon from '../agent/AgentIcon';
import { AgentDictationAnnouncement } from '../agentV2/AgentStatusNotice';

import controls from '../agent/AgentInputBar.module.scss';
import fieldStyles from '../main/sections/Header/HomeSearchField.module.scss';
import styles from './SearchDictation.module.scss';

export interface SearchDictationProps {
  hold?: SearchDictationHold;
  isOverCancel: boolean;
  getDrag: () => number;
  isStartRequested: boolean;
  inputRef: ElementRef<HTMLInputElement>;
  fieldRef: ElementRef<HTMLDivElement>;
  onStart: NoneToVoidFunction;
  onTranscript: (text: string) => void;
}

function SearchDictation({
  hold, isOverCancel, getDrag, isStartRequested, fieldRef, inputRef, onStart, onTranscript,
}: SearchDictationProps) {
  const lang = useLang();
  const cancelButtonRef = useRef<HTMLButtonElement>();
  const { dictation, elapsedMs, cancelDictation } = useSearchDictation({
    hold, isStartRequested, inputRef, onStart, onTranscript,
  });
  const { phase, failure, failureCount } = dictation;
  const isDictating = phase !== 'idle';
  const isRecording = phase === 'recording';
  const isHolding = isRecording && Boolean(hold && !hold.controller.signal.aborted);
  const { shouldRender: shouldRenderCircle } = useShowTransition({
    isOpen: isRecording, withShouldRender: true, closeDuration: 180, className: false,
  });
  const mode = isHolding ? 'holding' : 'stop';
  const circleMode = useCurrentOrPrev(isRecording ? mode : undefined, true) ?? mode;
  // The cross grows in with the recording and stands through the recognition, keeping the recognition cancellable
  useShowTransition({ ref: cancelButtonRef, isOpen: isDictating, className: false });
  // The recording cross-fades with the field's content, keeping its last look as it fades out
  const { ref: panelRef, shouldRender: shouldRenderPanel } = useShowTransition<HTMLDivElement>({
    isOpen: isDictating, withShouldRender: true,
  });
  const holdZone = isHolding ? (isOverCancel ? 'cancel' as const : 'stop' as const) : undefined;
  const strip = useCurrentOrPrev(isDictating ? { phase, holdZone } : undefined, true);
  const handleFinish = useLastCallback(() => dictation.finish());
  const getCircleDrag = useLastCallback(() => (isHolding ? getDrag() : 0));

  useLayoutEffect(() => {
    if (!isDictating) return undefined;

    const input = inputRef.current!;
    const field = fieldRef.current!;
    addExtraClass(field, fieldStyles.dictating);
    addExtraClass(input, styles.hiddenWhileDictating);

    return () => {
      removeExtraClass(field, fieldStyles.dictating);
      removeExtraClass(input, styles.hiddenWhileDictating);
    };
  }, [fieldRef, inputRef, isDictating]);

  return (
    <>
      {shouldRenderPanel && strip && (
        <div ref={panelRef} className={styles.panel}>
          <AgentFieldGlow isActive={strip.phase === 'recognizing'} />
          <AgentDictationStrip
            phase={strip.phase}
            elapsedMs={elapsedMs}
            peakLevel={dictation.peakLevel}
            holdZone={strip.holdZone}
          />
        </div>
      )}
      {/* Outside the panel, so it leaves with its own transition */}
      <button
        ref={cancelButtonRef}
        type="button"
        className={buildClassName(
          controls.fieldButton, controls.pillCancelButton,
          isHolding && isOverCancel && controls.pillCancelButtonHighlighted,
        )}
        aria-label={lang('Cancel')}
        aria-hidden={!isDictating}
        disabled={!isDictating}
        onClick={cancelDictation}
      >
        <AgentIcon name="cross" className={controls.cancelIcon} />
      </button>
      {shouldRenderCircle && (
        <div className={styles.circleSlot}>
          <AgentDictationCircle
            mode={circleMode}
            isClosing={!isRecording}
            level={dictation.level}
            getDrag={getCircleDrag}
            onStop={handleFinish}
          />
        </div>
      )}
      {failure && <AgentDictationAnnouncement key={failureCount} failure={failure} />}
    </>
  );
}

export default memo(SearchDictation);
