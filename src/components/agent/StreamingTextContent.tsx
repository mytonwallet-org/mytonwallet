import React, {
  type ElementRef, memo, useLayoutEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';

import type { TextRevealPhase } from '../../util/agent/TextRevealController';
import type { AnswerTableProps } from './AnswerMessageContent';

import { markAnswerLinks } from '../../util/agent/answerLinkMarkers';
import {
  closeStreamingInlineMarkdown, parseArrivingTableRow, segmentStreamingMarkdown,
} from '../../util/agent/streamingMarkdown';
import buildClassName from '../../util/buildClassName';
import renderMarkdown, {
  parseAgentV2TableRow, renderAgentV2Inline, renderAgentV2TableCells,
} from '../../util/renderMarkdown';
import { setCancellableTimeout } from '../../util/schedulers';
import { copyClickedAgentCode } from './helpers/copyAgentText';

import useLang from '../../hooks/useLang';
import useSyncEffect from '../../hooks/useSyncEffect';

import AnswerMessageContent from './AnswerMessageContent';

import styles from './StreamingText.module.scss';

// The markup `renderMarkdown` opens with for a text that opens with a heading
const LEADING_HEADING_PATTERN = /^<h[1-6] class="agent-text-heading /;
// The closing tags `renderMarkdown` ends its markup with, after the last letter of the text
const TRAILING_CLOSING_TAGS_PATTERN = /(?:<\/[a-z][a-z0-9]*>)*$/;
const CLOSING_TAG_NAME_PATTERN = /<\/([a-z][a-z0-9]*)>/g;
// Characters that `renderMarkdown` writes as tags or entities rather than as they are
const MARKUP_CHARACTER_PATTERN = /[<>&]/;
const ROW_SKELETON_DELAY_MS = 250;

interface OwnProps extends AnswerTableProps {
  contentRef: ElementRef<HTMLDivElement>;
  text: string;
  phase: TextRevealPhase;
  isSettled?: boolean;
  pendingRowSince?: number;
  shouldCommitMarkdownTail: boolean;
  areLinksEnabled: boolean;
}

function StreamingTextContent({
  contentRef,
  text,
  tables,
  tableReferences,
  links,
  phase,
  isSettled,
  pendingRowSince,
  shouldCommitMarkdownTail,
  areLinksEnabled,
}: OwnProps) {
  const lang = useLang();
  const codeCopyLabel = lang('Copy');
  // `text` is the revealed prefix, so a label is a link from its first revealed character
  const marked = useMemo(
    () => markAnswerLinks(text, links, tableReferences),
    [links, tableReferences, text],
  );
  const isTailCommitted = phase === 'complete' && shouldCommitMarkdownTail;

  function renderProse(blockText: string, isTail: boolean) {
    return (
      <StreamingMarkdown
        text={blockText}
        shouldCommitTail={!isTail || isTailCommitted}
        pendingRowSince={isTail ? pendingRowSince : undefined}
        areLinksEnabled={areLinksEnabled}
        codeCopyLabel={codeCopyLabel}
      />
    );
  }

  return (
    <div
      ref={contentRef}
      className={styles.text}
      data-agent-streaming-text={!isSettled || undefined}
      data-agent-static-text={isSettled || undefined}
      dir="auto"
      aria-busy={phase !== 'complete'}
      onClick={copyClickedAgentCode}
    >
      <AnswerMessageContent
        text={marked.text}
        tables={tables}
        tableReferences={marked.tableReferences}
        areLinksEnabled={areLinksEnabled}
        renderProse={renderProse}
      />
    </div>
  );
}

const StreamingMarkdown = memo(function StreamingMarkdown({
  text, shouldCommitTail, pendingRowSince, areLinksEnabled, codeCopyLabel,
}: {
  text: string;
  shouldCommitTail: boolean;
  pendingRowSince?: number;
  areLinksEnabled: boolean;
  codeCopyLabel: string;
}) {
  const { blocks, tail } = useMemo(() => segmentStreamingMarkdown(text, shouldCommitTail), [text, shouldCommitTail]);
  const visibleTail = closeStreamingInlineMarkdown(tail);

  return (
    <>
      {blocks.map((block) => block.isTable ? (
        <MemoizedMarkdownTable
          key={block.offset}
          text={block.text}
          arrivingRow={block.arrivingRow}
          areLinksEnabled={areLinksEnabled}
          pendingRowSince={block.arrivingRow !== undefined ? pendingRowSince : undefined}
        />
      ) : (
        <MemoizedMarkdownSegment
          key={block.offset}
          offset={block.offset}
          text={block.text}
          areLinksEnabled={areLinksEnabled}
          codeCopyLabel={codeCopyLabel}
        />
      ))}
      {Boolean(visibleTail.trim()) && (
        <MemoizedMarkdownTail text={visibleTail} areLinksEnabled={areLinksEnabled} codeCopyLabel={codeCopyLabel} />
      )}
    </>
  );
});

/**
 * A table of the streaming answer. Its row still arriving shows its cells as far as they have come, letter by letter as
 * the reveal goes, so its letters come in as the paragraphs' do, and stays the same row once its line is complete. A row
 * that has arrived without any text yet shows a placeholder once it has waited `ROW_SKELETON_DELAY_MS`.
 */
function MarkdownTable({
  text, arrivingRow, areLinksEnabled, pendingRowSince,
}: {
  text: string;
  arrivingRow?: string;
  areLinksEnabled: boolean;
  pendingRowSince?: number;
}) {
  const [header, , ...rows] = text.trimEnd().split('\n');
  const columnCount = parseAgentV2TableRow(header)!.length;
  const hasArrivingText = arrivingRow !== undefined
    && Boolean(parseArrivingTableRow(arrivingRow, columnCount)?.some(Boolean));

  return (
    <div className={buildClassName(styles.markdownSegment, styles.tableSegment)}>
      <table className="custom-scroll-x">
        <thead><MarkdownTableHeader line={header} areLinksEnabled={areLinksEnabled} /></thead>
        <tbody>
          {rows.map((line, index) => (
            <MarkdownTableRow key={index} line={line} columnCount={columnCount} areLinksEnabled={areLinksEnabled} />
          ))}
          {hasArrivingText ? (
            <MarkdownTableRow
              key={rows.length}
              line={arrivingRow}
              columnCount={columnCount}
              isArriving
              areLinksEnabled={areLinksEnabled}
            />
          ) : arrivingRow !== undefined && (
            <PendingTableRow key={rows.length} columnCount={columnCount} startedAt={pendingRowSince} />
          )}
        </tbody>
      </table>
    </div>
  );
}

const MemoizedMarkdownTable = memo(MarkdownTable);

function PendingTableRow({ columnCount, startedAt }: { columnCount: number; startedAt?: number }) {
  const [isShown, setIsShown] = useState(false);
  useLayoutEffect(() => {
    if (startedAt === undefined) return undefined;
    return setCancellableTimeout(Math.max(0, startedAt + ROW_SKELETON_DELAY_MS - performance.now()), () => {
      setIsShown(true);
    });
  }, [startedAt]);

  if (!isShown) return undefined;
  return (
    <tr aria-hidden>
      {Array.from({ length: columnCount }, (_, index) => (
        <td key={index}><span className={styles.rowSkeletonBar} /></td>
      ))}
    </tr>
  );
}

const MarkdownTableHeader = memo(function MarkdownTableHeader({ line, areLinksEnabled }: {
  line: string;
  areLinksEnabled: boolean;
}) {
  const html = renderAgentV2TableCells(parseAgentV2TableRow(line)!, true, areLinksEnabled);
  return <tr dangerouslySetInnerHTML={{ __html: html }} />;
});

const MarkdownTableRow = memo(function MarkdownTableRow({
  line, columnCount, isArriving = false, areLinksEnabled,
}: {
  line: string;
  columnCount: number;
  isArriving?: boolean;
  areLinksEnabled: boolean;
}) {
  const cells = isArriving ? parseArrivingTableRow(line, columnCount)! : parseAgentV2TableRow(line)!;
  return (
    <tr>
      {cells.map((cell, index) => (
        <MarkdownTableCell key={index} html={renderAgentV2Inline(cell, areLinksEnabled)} />
      ))}
    </tr>
  );
});

// A cell takes the letters of a row still arriving into the text it shows, as the tail does
const MarkdownTableCell = memo(function MarkdownTableCell({ html }: { html: string }) {
  const { ref, initialMarkup } = useGrowingMarkup<HTMLTableCellElement>(html);
  return <td ref={ref} dangerouslySetInnerHTML={initialMarkup} />;
});

function MarkdownSegment({
  offset,
  text,
  areLinksEnabled,
  codeCopyLabel,
}: {
  offset?: number;
  text: string;
  areLinksEnabled: boolean;
  codeCopyLabel: string;
}) {
  // Teact sets the markup again whenever it gets another object, so the object lasts while the text is the same
  const markup = useMemo(
    () => ({ __html: renderMarkdown(text, { areLinksEnabled, codeCopyLabel }).html }),
    [areLinksEnabled, codeCopyLabel, text],
  );

  return (
    <div
      className={buildClassName(
        styles.markdownSegment,
        LEADING_HEADING_PATTERN.test(markup.__html) && styles.headingSegment,
      )}
      data-agent-markdown-offset={offset}
      dangerouslySetInnerHTML={markup}
    />
  );
}

const MemoizedMarkdownSegment = memo(MarkdownSegment);

// The tail of the text, which grows by a few letters on every frame of the reveal (`useGrowingMarkup`)
function MarkdownTail({
  text,
  areLinksEnabled,
  codeCopyLabel,
}: {
  text: string;
  areLinksEnabled: boolean;
  codeCopyLabel: string;
}) {
  const html = useMemo(
    () => renderMarkdown(text, { areLinksEnabled, codeCopyLabel }).html,
    [areLinksEnabled, codeCopyLabel, text],
  );
  const { ref, initialMarkup } = useGrowingMarkup<HTMLDivElement>(html);

  return (
    <div
      ref={ref}
      className={buildClassName(
        styles.markdownSegment,
        LEADING_HEADING_PATTERN.test(html) && styles.headingSegment,
      )}
      dangerouslySetInnerHTML={initialMarkup}
    />
  );
}

const MemoizedMarkdownTail = memo(MarkdownTail);

export default memo(StreamingTextContent);

/**
 * The markup of an element that grows by a few letters on every frame of the reveal, as the tail of the text or a cell
 * of a table's row still arriving. Teact writes the markup once, as the element mounts. Letters added at the end of the
 * markup are written into the shown nodes after that. Setting the markup anew on every frame would create its nodes
 * again and make the browser style and lay them out from scratch. Any other change, as a new list item or a closed bold
 * run, replaces the markup.
 *
 * The element writes while it renders. Teact renders it before it runs the layout effects of `useStreamingText`, so
 * these effects measure the letters that are shown.
 */
function useGrowingMarkup<T extends HTMLElement>(html: string) {
  const ref = useRef<T>();
  const [initialMarkup] = useState(() => ({ __html: html }));
  const shownHtmlRef = useRef(html);

  useSyncEffect(() => {
    const element = ref.current;
    if (!element || html === shownHtmlRef.current) return;

    if (!appendToShownMarkup(element, shownHtmlRef.current, html)) {
      element.innerHTML = html;
    }
    shownHtmlRef.current = html;
  }, [html]);

  return { ref, initialMarkup };
}

/**
 * Makes the nodes of `element`, built from `shownHtml`, match `html` when `html` only adds letters before the closing
 * tags at its end, and tells whether it did. The nodes come out as the browser would build them from `html`.
 *
 * The closing tags name the elements the letters go into, from the outermost one down. Letters that follow a letter
 * lengthen its text node, and letters that follow a tag, as after a bold run or a line break, start a text node of
 * their own. `renderMarkdown` leaves the space that ends the text after the closing tags, where it is a text node of
 * the element itself.
 */
function appendToShownMarkup(element: HTMLElement, shownHtml: string, html: string) {
  const shownMarkup = shownHtml.trimEnd();
  const markup = html.trimEnd();
  if (markup.length <= shownMarkup.length) return false;

  // The letters go before all the closing tags or between them, as after a bold run that is already closed
  const trailingTagNames = Array.from(
    shownMarkup.match(TRAILING_CLOSING_TAGS_PATTERN)![0].matchAll(CLOSING_TAG_NAME_PATTERN),
    ([, tagName]) => tagName,
  );
  let tagNames: string[] | undefined;
  let insertionIndex = 0;
  for (let count = trailingTagNames.length; count >= 0 && !tagNames; count--) {
    const names = trailingTagNames.slice(trailingTagNames.length - count);
    const closingTags = names.map((name) => `</${name}>`).join('');
    insertionIndex = shownMarkup.length - closingTags.length;
    if (markup.endsWith(closingTags) && markup.startsWith(shownMarkup.slice(0, insertionIndex))) {
      tagNames = names;
    }
  }
  if (!tagNames || !insertionIndex) return false;

  const appendedText = markup.slice(insertionIndex, markup.length - (shownMarkup.length - insertionIndex));
  if (MARKUP_CHARACTER_PATTERN.test(appendedText)) return false;

  const shownTrailingSpace = shownHtml.slice(shownMarkup.length);
  const trailingSpaceNode = shownTrailingSpace ? element.lastChild : undefined;
  if (trailingSpaceNode && (!(trailingSpaceNode instanceof Text) || trailingSpaceNode.data !== shownTrailingSpace)) {
    return false;
  }

  let container: Node = element;
  let lastNode = trailingSpaceNode ? trailingSpaceNode.previousSibling : element.lastChild;
  for (const tagName of [...tagNames].reverse()) {
    if (!(lastNode instanceof HTMLElement) || lastNode.tagName.toLowerCase() !== tagName) return false;

    container = lastNode;
    lastNode = lastNode.lastChild;
  }

  const isAfterLetter = shownMarkup[insertionIndex - 1] !== '>';
  if (isAfterLetter && !(lastNode instanceof Text)) return false;

  trailingSpaceNode?.remove();
  if (isAfterLetter) {
    (lastNode as Text).appendData(appendedText);
  } else {
    container.appendChild(document.createTextNode(appendedText));
  }
  const trailingSpace = html.slice(markup.length);
  if (trailingSpace) {
    element.appendChild(document.createTextNode(trailingSpace));
  }

  return true;
}
