import React, { memo, useMemo } from '../../lib/teact/teact';

import type { AnswerTableProps } from './AnswerMessageContent';

import useStreamingText from './hooks/useStreamingText';

import StreamingTextContent from './StreamingTextContent';

import styles from './StreamingText.module.scss';

interface OwnProps extends AnswerTableProps {
  text: string;
  isStreaming: boolean;
  isSettled?: boolean;
  shouldAnimate: boolean;
  revealSessionKey?: string;
  shouldRevealFromStart?: boolean;
  shouldCommitMarkdownTail: boolean;
  areLinksEnabled: boolean;
  onRevealProgress?: NoneToVoidFunction;
  onRevealComplete?: NoneToVoidFunction;
}

function StreamingText({
  text,
  tables,
  tableReferences,
  links,
  isStreaming,
  isSettled,
  shouldAnimate,
  revealSessionKey,
  shouldRevealFromStart = false,
  shouldCommitMarkdownTail,
  areLinksEnabled,
  onRevealProgress,
  onRevealComplete,
}: OwnProps) {
  const {
    containerRef,
    contentRef,
    revealEdgeLayerRef,
    visibleText,
    visualPhase,
  } = useStreamingText({
    text,
    isStreaming,
    shouldAnimate: shouldAnimate && !isSettled,
    revealSessionKey,
    shouldRevealFromStart,
    onRevealProgress,
    onRevealComplete,
  });

  // Time the incoming line, even when the reveal is still catching up with earlier rows
  const pendingRowStart = useMemo(() => {
    if (!isStreaming) return undefined;
    const start = text.lastIndexOf('\n') + 1;
    return text.slice(start).trimStart().startsWith('|') ? start : undefined;
  }, [isStreaming, text]);
  const pendingRowSince = useMemo(
    () => (pendingRowStart !== undefined ? performance.now() : undefined),
    [pendingRowStart],
  );

  return (
    <div
      ref={containerRef}
      className={isSettled ? undefined : styles.container}
      data-agent-streaming-container={!isSettled || undefined}
    >
      <StreamingTextContent
        contentRef={contentRef}
        text={visibleText}
        tables={tables}
        tableReferences={tableReferences}
        links={links}
        isSettled={isSettled}
        phase={visualPhase}
        pendingRowSince={pendingRowStart !== undefined && visibleText.length > pendingRowStart
          ? pendingRowSince : undefined}
        shouldCommitMarkdownTail={Boolean(isSettled) || shouldCommitMarkdownTail}
        areLinksEnabled={areLinksEnabled}
      />
      {!isSettled && (
        <span
          ref={revealEdgeLayerRef}
          className={styles.revealEdgeLayer}
          data-agent-streaming-reveal-edge
          aria-hidden
        />
      )}
    </div>
  );
}

export default memo(StreamingText);
