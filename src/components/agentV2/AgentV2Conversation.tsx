import React, { memo, useEffect, useRef } from '../../lib/teact/teact';

import type { AnswerTableProps } from '../agent/AnswerMessageContent';
import type { TextRevealPresentation } from '../agent/hooks/textRevealPresentation';

import { APP_NAME, APP_PRIVACY_POLICY_URL } from '../../config';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AgentSpinningTop from '../agent/AgentSpinningTop';
import StaticText from '../agent/StaticText';
import StreamingText from '../agent/StreamingText';
import ConsentSheet, {
  ConsentDisclosure, ConsentDisclosureParagraph, ConsentFeature, ConsentFeatures,
} from '../common/ConsentSheet';

import styles from './AgentV2Conversation.module.scss';

/**
 * The consent the Agent asks for at the first thing the user does that would send something to it. The title has the
 * Agent's name beside the small spinning top of the typing row; a hold grows the top threefold over the header, while
 * the title stays in place.
 */
export const AgentV2ConsentSheet = memo(({
  isOpen, isAllowing, onAllow, onClose,
}: {
  isOpen: boolean;
  isAllowing?: boolean;
  onAllow: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}) => {
  const lang = useLang();
  return (
    <ConsentSheet
      isOpen={isOpen}
      title={(
        <span className={styles.consentTitle}>
          <AgentSpinningTop
            className={styles.consentTitleIcon}
            markClassName={styles.consentTitleMark}
            isTouchInteractive
          />
          {lang('Agent')}
        </span>
      )}
      dialogClassName={styles.consentDialog}
      buttonText={lang('$agent_consent_allow_button')}
      isButtonLoading={isAllowing}
      onConfirm={onAllow}
      onClose={onClose}
    >
      <ConsentFeatures>
        <ConsentFeature icon="question">
          {lang('$agent_consent_feature_answers', { app_name: APP_NAME })}
        </ConsentFeature>
        <ConsentFeature icon="magic-wand">{lang('$agent_consent_feature_actions')}</ConsentFeature>
        <ConsentFeature icon="wallet">{lang('$agent_consent_feature_context')}</ConsentFeature>
      </ConsentFeatures>
      <ConsentDisclosure>
        <ConsentDisclosureParagraph>
          {lang('$agent_consent_disclosure_text', { app_name: APP_NAME })}
        </ConsentDisclosureParagraph>
        <ConsentDisclosureParagraph>
          {lang('$agent_consent_search_disclosure_text')}{' '}
          <a href={APP_PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
            {lang('Learn more')}
          </a>
        </ConsentDisclosureParagraph>
      </ConsentDisclosure>
    </ConsentSheet>
  );
});

function AssistantText({
  messageId,
  text,
  tables,
  tableReferences,
  links,
  isStreaming,
  shouldAnimate,
  shouldCommitMarkdownTail,
  textRevealPresentation,
  onTextRevealSessionConsumed,
  onTextRevealSessionSettled,
  onRevealProgress,
  onRevealComplete,
}: AnswerTableProps & {
  messageId: number;
  text: string;
  isStreaming: boolean;
  shouldAnimate: boolean;
  shouldCommitMarkdownTail?: boolean;
  textRevealPresentation?: TextRevealPresentation;
  onTextRevealSessionConsumed?: (messageId: number, key: string) => void;
  onTextRevealSessionSettled?: (messageId: number, key: string) => void;
  onRevealProgress?: NoneToVoidFunction;
  onRevealComplete?: NoneToVoidFunction;
}) {
  const activeTextRevealPresentation = textRevealPresentation?.status === 'active'
    ? textRevealPresentation
    : undefined;
  // Keep the DOM of an answer revealed here so a swipe stays attached to its table after completion.
  // Answers opened from history use the cached static renderer.
  const firstActivePresentation = useRef(activeTextRevealPresentation);
  firstActivePresentation.current ??= activeTextRevealPresentation;
  useEffect(() => {
    if (!activeTextRevealPresentation?.shouldRevealFromStart) return;

    onTextRevealSessionConsumed?.(messageId, activeTextRevealPresentation.key);
  }, [activeTextRevealPresentation, messageId, onTextRevealSessionConsumed]);

  const handleRevealComplete = useLastCallback(() => {
    if (activeTextRevealPresentation && !isStreaming) {
      onTextRevealSessionSettled?.(messageId, activeTextRevealPresentation.key);
    }
    onRevealComplete?.();
  });

  return (
    <div className={styles.answer}>
      {firstActivePresentation.current ? (
        <StreamingText
          text={text}
          tables={tables}
          tableReferences={tableReferences}
          links={links}
          isStreaming={isStreaming}
          isSettled={!activeTextRevealPresentation}
          shouldAnimate={shouldAnimate}
          revealSessionKey={activeTextRevealPresentation?.key}
          shouldRevealFromStart={firstActivePresentation.current.shouldRevealFromStart}
          shouldCommitMarkdownTail={Boolean(shouldCommitMarkdownTail)}
          areLinksEnabled

          onRevealProgress={onRevealProgress}
          onRevealComplete={handleRevealComplete}
        />
      ) : (
        <StaticText text={text} tables={tables} tableReferences={tableReferences} links={links} areLinksEnabled />
      )}
    </div>
  );
}

export const AgentV2AssistantText = memo(AssistantText);
