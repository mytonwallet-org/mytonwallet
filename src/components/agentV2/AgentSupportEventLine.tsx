import React, { memo, useRef } from '../../lib/teact/teact';

import type { AgentAnswerFeedbackV2 } from '../../api/agentV2/protocol/types';
import type { AgentMessage } from '../../global/types';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';

import styles from './AgentSupport.module.scss';

interface OwnProps {
  messageId: number;
  event: NonNullable<AgentMessage['supportEvent']>;
  /** The line fades in as the list brings it up from under the field */
  isJustAdded?: boolean;
  /** The rating of the closed request, which the line of its closing asks for with `onRate` */
  rating?: AgentAnswerFeedbackV2;
  onRate?: (value: AgentAnswerFeedbackV2) => void;
}

const RATING_OPTIONS: { value: AgentAnswerFeedbackV2; label: string; icon: string; selectedIcon: string }[] = [
  { value: 'like', label: 'Like', icon: 'icon-thumb-up', selectedIcon: 'icon-thumb-up-filled' },
  { value: 'dislike', label: 'Dislike', icon: 'icon-thumb-down', selectedIcon: 'icon-thumb-down-filled' },
];

/** A line in the middle of the chat about its handover to support, as a date line looks */
function AgentSupportEventLine({
  messageId, event, isJustAdded = false, rating, onRate,
}: OwnProps) {
  const lang = useLang();
  const shouldAnimateAppearance = useRef(isJustAdded).current;

  if (!onRate) {
    return (
      <div
        className={buildClassName(styles.eventLine, shouldAnimateAppearance && styles.appearing)}
        role="status"
        data-agent-v2-support-event-id={messageId}
      >
        {getEventText(event, lang)}
      </div>
    );
  }

  return (
    <div
      className={buildClassName(styles.eventGroup, shouldAnimateAppearance && styles.appearing)}
      data-agent-v2-support-event-id={messageId}
    >
      <div className={styles.eventLine} role="status">{getEventText(event, lang)}</div>
      <div className={styles.rating}>
        <div className={styles.ratingTitle}>
          {lang(rating ? '$agent_support_rating_thanks' : '$agent_support_rating_title')}
        </div>
        <div className={styles.ratingButtons}>
          {RATING_OPTIONS.map(({ value, label, icon, selectedIcon }) => (
            <button
              key={value}
              type="button"
              className={buildClassName(styles.ratingButton, rating === value && styles.ratingButtonSelected)}
              aria-label={lang(label)}
              aria-pressed={rating === value}
              onClick={() => onRate(value)}
            >
              <i className={rating === value ? selectedIcon : icon} aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default memo(AgentSupportEventLine);

function getEventText(event: NonNullable<AgentMessage['supportEvent']>, lang: ReturnType<typeof useLang>) {
  if (event.code === 'support_requested') return lang('$agent_support_requested');
  if (event.code === 'safety_notice') return lang('$agent_support_safety_notice');

  // The chat leaves out the line of an operator's joining, so the rest close support
  switch (event.reason) {
    case 'inactivity':
      return lang('$agent_support_closed_inactivity');
    case 'user':
      return lang('$agent_support_closed_user');
    default:
      return lang('$agent_support_closed_operator');
  }
}
