import {
  getMarkdownFenceAfterLine, hasOpenMarkdownCodeSpan, isMarkdownParagraphLine, MARKDOWN_BOLD_PATTERN,
  MARKDOWN_ITALIC_PATTERN, parseAgentV2Table, parseAgentV2TableRow,
} from '../renderMarkdown';

const LIST_ITEM_PATTERN = /^\s*(?:[-+*]|\d+[.)])\s+/;
// A row's line that ends with a pipe no backslash escapes, which closes its last cell
const CLOSED_ROW_PATTERN = /(?:^|[^\\])(?:\\\\)*\|\s*$/u;
// A backslash at the end of a line, which may still escape what comes after it
const OPEN_ESCAPE_PATTERN = /(?:^|[^\\])(?:\\\\)*\\$/u;

interface MarkdownBlock {
  isTable?: boolean;
  /** The line of a table's row still arriving under its complete ones, as far as it has come */
  arrivingRow?: string;
  offset: number;
  text: string;
}

interface MarkdownSegments {
  blocks: MarkdownBlock[];
  tail: string;
}

interface MarkdownLine {
  start: number;
  end: number;
  content: string;
}

export function segmentStreamingMarkdown(
  text: string,
  shouldCommitTail = false,
): MarkdownSegments {
  const lines = splitMarkdownLines(text);
  const blocks: MarkdownBlock[] = [];
  let blockStart = 0;
  let paragraphStart = 0;
  let fenceMarker: string | undefined;

  const completeLineCount = shouldCommitTail || text.endsWith('\n') ? lines.length : lines.length - 1;
  let contents: string[] | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const previousFence = fenceMarker;
    fenceMarker = getMarkdownFenceAfterLine(line.content, previousFence);
    if (previousFence || fenceMarker) {
      paragraphStart = index + 1;
      continue;
    }
    if (!isMarkdownParagraphLine(line.content)) paragraphStart = index + 1;

    if (line.content.trimStart().startsWith('|')) {
      contents ??= lines.map(({ content }) => content);
      const table = parseAgentV2Table(contents, index, paragraphStart, completeLineCount);
      // A closing backtick would make these lines literal code. Wait for the span to close or its paragraph to end.
      if (table?.hasPendingCodeSpan && !shouldCommitTail) {
        return { blocks, tail: text.slice(blockStart, line.start) };
      }
      if (table) {
        appendMarkdownBlock(blocks, text, blockStart, line.start);
        paragraphStart = table.endIndex;
        index = table.endIndex - 1;
        blockStart = lines[index].end;
        const arrivingLine = table.endIndex === completeLineCount ? lines[table.endIndex]?.content : undefined;
        blocks.push({
          offset: line.start,
          text: text.slice(line.start, blockStart),
          isTable: true,
          arrivingRow: arrivingLine?.trimStart().startsWith('|') ? arrivingLine : undefined,
        });
        continue;
      }
    }

    if (index < completeLineCount && !line.content.trim() && !getIsLooseListContinuation(lines, index)) {
      appendMarkdownBlock(blocks, text, blockStart, line.start);
      blockStart = line.end;
    }
  }

  if (shouldCommitTail) {
    appendMarkdownBlock(blocks, text, blockStart, text.length);
    return { blocks, tail: '' };
  }

  return {
    blocks,
    tail: text.slice(blockStart),
  };
}

/**
 * The cells of a table's row whose line is still arriving, padded to the table's `columnCount`, or none while the line
 * has more cells than the table. The cell still arriving closes the inline markup it opens, as a growing paragraph
 * does, so it never shows its markup.
 */
export function parseArrivingTableRow(line: string, columnCount: number) {
  const isLastCellClosed = CLOSED_ROW_PATTERN.test(line);
  const shownLine = OPEN_ESCAPE_PATTERN.test(line) ? line.slice(0, -1) : line;
  const cells = parseAgentV2TableRow(isLastCellClosed ? shownLine : `${shownLine} |`);
  if (!cells || cells.length > columnCount) return undefined;

  if (!isLastCellClosed) cells[cells.length - 1] = closeStreamingInlineMarkdown(cells[cells.length - 1]);
  return [...cells, ...Array<string>(columnCount - cells.length).fill('')];
}

const OPEN_BOLD_PATTERN = /\*\*\S/u;
const OPEN_ITALIC_PATTERN = /(^|[^\w*])\*\S/u;
// A link whose label or address is still coming in, at the end of the text
const OPEN_LINK_PATTERN = /(?<!!)\[([^\]\n]*)(?:\](?:\([^)\s]*)?)?$/u;
// The hashes of a heading whose text has not come in yet, on the last line
const OPEN_HEADING_PATTERN = /(?:^|\n)[^\S\n]*#{1,6}$/u;
// The marker of a list item whose text has not come in yet, on the last line
const OPEN_LIST_ITEM_PATTERN = /(?:^|\n)[^\S\n]*(?:[-+*]|\d{1,9}[.)])$/u;

/**
 * Closes the inline code, bold and italics a growing paragraph has opened but not yet closed, and shows a link that is
 * still coming in as its label, so that the paragraph never shows its markup while it grows. Asterisks with nothing
 * after them yet may be half a marker, and hashes or a list item's marker alone on the last line, or a code block's
 * fence with no code under it yet, open what has no text yet, so they wait for the next text.
 */
export function closeStreamingInlineMarkdown(text: string): string {
  const lines = text.split('\n');
  let fenceMarker: string | undefined;
  let lastFenceIndex = -1;
  for (let index = 0; index < lines.length; index++) {
    const nextFence = getMarkdownFenceAfterLine(lines[index], fenceMarker);
    if (nextFence !== fenceMarker) lastFenceIndex = index;
    fenceMarker = nextFence;
  }
  if (fenceMarker) {
    // A code block streams as code, which shows its text as it is
    if (lines.slice(lastFenceIndex + 1).some((line) => line.trim())) return text;

    return closeStreamingInlineMarkdown(lines.slice(0, lastFenceIndex).join('\n'));
  }

  // A pipe-led line may still become a header or row. Its separator may also arrive over several frames.
  const lastLineText = lines[lines.length - 1];
  const isPendingSeparator = /^\s*(?:\|[\s:|-]*)?$/u.test(lastLineText)
    && Boolean(parseAgentV2TableRow(lines[lines.length - 2]));
  if (isPendingSeparator || lastLineText.trimStart().startsWith('|')) {
    const pendingLine = lines.length - (isPendingSeparator ? 2 : 1);
    // A pipe inside a code span that began on an earlier line is literal text
    let paragraphStart = pendingLine;
    while (paragraphStart > lastFenceIndex + 1 && isMarkdownParagraphLine(lines[paragraphStart - 1])) paragraphStart--;
    const beforePipe = lines.slice(paragraphStart, pendingLine).join('\n');
    if (!hasOpenMarkdownCodeSpan(beforePipe)) return lines.slice(0, pendingLine).join('\n');
  }

  const trailingSpace = text.match(/\s*$/)![0];
  const isLastLineOpen = !trailingSpace.includes('\n');
  let body = text.slice(0, text.length - trailingSpace.length);
  const codeSpans = body.split('`');
  if (codeSpans.length % 2 === 0) {
    // Inside an open code span
    if (codeSpans[codeSpans.length - 1]) return `${body}\`${trailingSpace}`;

    const shown = body.slice(0, -1);
    return (isLastLineOpen ? removeOpenListItem(shown) : shown) + trailingSpace;
  }

  body = body.replace(/\*+$/u, '').trimEnd();
  if (isLastLineOpen) {
    body = removeOpenListItem(body.replace(OPEN_HEADING_PATTERN, ''));
  }
  // The emphasis of the last line, with code spans standing in as plain text, is what can still be open
  const lastLine = body.split('`').map((part, index) => (index % 2 ? 'c' : part)).join('').split('\n').pop()!;
  let line = lastLine;
  const linkMatch = lastLine.match(OPEN_LINK_PATTERN);
  if (linkMatch && body.endsWith(linkMatch[0])) {
    body = body.slice(0, body.length - linkMatch[0].length) + linkMatch[1];
    line = lastLine.slice(0, lastLine.length - linkMatch[0].length) + linkMatch[1];
  }

  // The emphasis is matched as `renderMarkdown` draws it
  const boldClosing = OPEN_BOLD_PATTERN.test(line.replace(MARKDOWN_BOLD_PATTERN, '<$1>')) ? '**' : '';
  const formatted = `${line}${boldClosing}`
    .replace(MARKDOWN_BOLD_PATTERN, '<$1>')
    .replace(MARKDOWN_ITALIC_PATTERN, '$1<$2>');
  const italicClosing = OPEN_ITALIC_PATTERN.test(formatted) ? '*' : '';

  return body + italicClosing + boldClosing + trailingSpace;
}

// A list item's marker with nothing after it yet ends the text without the space that followed it
function removeOpenListItem(text: string) {
  const trimmed = text.trimEnd();
  return OPEN_LIST_ITEM_PATTERN.test(trimmed) ? trimmed.replace(OPEN_LIST_ITEM_PATTERN, '') : text;
}

function splitMarkdownLines(text: string) {
  const lines: MarkdownLine[] = [];
  let start = 0;

  while (start < text.length) {
    const newlineIndex = text.indexOf('\n', start);
    const end = newlineIndex >= 0 ? newlineIndex + 1 : text.length;
    const contentEnd = newlineIndex >= 0 && text[newlineIndex - 1] === '\r'
      ? newlineIndex - 1
      : newlineIndex >= 0 ? newlineIndex : text.length;

    lines.push({
      start,
      end,
      content: text.slice(start, contentEnd),
    });
    start = end;
  }

  return lines;
}

function getIsLooseListContinuation(lines: MarkdownLine[], blankLineIndex: number) {
  const previousLine = getNearestNonEmptyLine(lines, blankLineIndex, -1);
  const nextLine = getNearestNonEmptyLine(lines, blankLineIndex, 1);

  return Boolean(
    previousLine
    && nextLine
    && LIST_ITEM_PATTERN.test(previousLine.content)
    && LIST_ITEM_PATTERN.test(nextLine.content),
  );
}

function getNearestNonEmptyLine(lines: MarkdownLine[], startIndex: number, direction: -1 | 1) {
  for (
    let index = startIndex + direction;
    index >= 0 && index < lines.length;
    index += direction
  ) {
    if (lines[index].content.trim()) {
      return lines[index];
    }
  }

  return undefined;
}

function appendMarkdownBlock(
  blocks: MarkdownBlock[],
  text: string,
  start: number,
  end: number,
) {
  const blockText = text.slice(start, end);
  if (!blockText.trim()) return;

  blocks.push({
    offset: start,
    text: blockText,
  });
}
