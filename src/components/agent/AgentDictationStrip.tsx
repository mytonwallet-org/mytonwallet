import React from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { DICTATION_MAX_DURATION_MS } from './helpers/dictationRecorder';

import useLang from '../../hooks/useLang';

import AgentVoiceRibbon from './AgentVoiceRibbon';

import styles from './AgentDictationStrip.module.scss';
import controls from './AgentInputBar.module.scss';

interface OwnProps {
  phase: 'recording' | 'recognizing';
  elapsedMs: number;
  peakLevel: number;
  holdZone?: 'stop' | 'cancel';
}

// The countdown appears this long before a dictation reaches its limit
const DICTATION_ENDING_MS = 10_000;

/** The search field shows the voice while it records and the status while it recognizes */
function AgentDictationStrip({
  phase, elapsedMs, peakLevel, holdZone,
}: OwnProps) {
  const lang = useLang();

  if (phase === 'recognizing') {
    return (
      <div className={buildClassName(styles.dictation, styles.dictationRecognizing)}>
        <span className={styles.dictationRecognizingText} role="status">
          {lang('$agent_dictation_recognizing')}
        </span>
      </div>
    );
  }

  const remainingMs = Math.max(0, DICTATION_MAX_DURATION_MS - elapsedMs);
  const isEnding = remainingMs <= DICTATION_ENDING_MS;
  return (
    <div className={styles.dictation}>
      <span className="visually-hidden" role="status">
        {isEnding ? lang('$agent_dictation_time_left', DICTATION_ENDING_MS / 1000) : ''}
      </span>
      {holdZone ? (
        <span className={buildClassName(controls.dictationText, controls.dictationHint)}>
          {lang(holdZone === 'cancel' ? '$agent_dictation_release_to_cancel' : '$agent_dictation_release_to_stop')}
        </span>
      ) : (
        <span className={styles.ribbon}>
          <AgentVoiceRibbon isRecording ending="stop" level={peakLevel} />
        </span>
      )}
      {isEnding && (
        <span className={styles.dictationEnding}>
          {lang('$agent_dictation_time_left', Math.ceil(remainingMs / 1000))}
        </span>
      )}
    </div>
  );
}

export default AgentDictationStrip;
