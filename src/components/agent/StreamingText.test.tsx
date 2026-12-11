import React, { requestAfterRender } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { AgentAnswerTableV1 } from '../../api/agentV2/protocol/types';

import {
  disableStrict, enableStrict, setHandler, setPhase,
} from '../../lib/fasterdom/stricterdom';
import { closeStreamingInlineMarkdown } from '../../util/agent/streamingMarkdown';
import renderMarkdown from '../../util/renderMarkdown';
import { pause } from '../../util/schedulers';

import StreamingText from './StreamingText';

describe('StreamingText', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    jest.restoreAllMocks();
  });

  it('renders completed text immediately without replaying it', async () => {
    await renderText({
      text: 'Completed 👨‍👩‍👧‍👦 text',
      isStreaming: false,
      shouldAnimate: true,
    });

    expect(getTextElement().textContent).toBe('Completed 👨‍👩‍👧‍👦 text');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
  });

  it('reveals a buffered completed response from the start for a fresh turn', async () => {
    await renderText({
      text: 'Buffered completed response',
      isStreaming: false,
      shouldAnimate: true,
      revealSessionKey: 'turn-a',
      shouldRevealFromStart: true,
    });

    expect(getTextElement().textContent).not.toBe('Buffered completed response');
    expect(getTextElement().getAttribute('aria-busy')).toBe('true');

    await pause(700);

    expect(getTextElement().textContent).toBe('Buffered completed response');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
  });

  it('paces a streaming prefix and drains it on completion', async () => {
    const onRevealProgress = jest.fn();

    await renderText({
      text: 'Streaming text',
      isStreaming: true,
      shouldAnimate: true,
      revealSessionKey: 'turn-streaming',
      shouldRevealFromStart: true,
      onRevealProgress,
    });

    expect('Streaming text'.startsWith(getTextElement().textContent!)).toBe(true);
    expect(getTextElement().textContent).not.toBe('Streaming text');
    expect(getTextElement().getAttribute('aria-busy')).toBe('true');

    await pause(100);

    const streamedPrefix = getTextElement().textContent!;
    expect(streamedPrefix.length).toBeGreaterThan(0);
    expect('Streaming text'.startsWith(streamedPrefix)).toBe(true);
    expect(onRevealProgress).toHaveBeenCalled();

    await renderText({
      text: 'Streaming text',
      isStreaming: false,
      shouldAnimate: true,
      revealSessionKey: 'turn-streaming',
      shouldRevealFromStart: true,
      onRevealProgress,
    });
    await pause(240);

    expect(getTextElement().textContent).toBe('Streaming text');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
  });

  it('shows the current prefix immediately on a streaming remount and paces new chunks', async () => {
    await renderText({
      text: 'Current prefix',
      isStreaming: true,
      shouldAnimate: true,
    });

    expect(getTextElement().textContent).toBe('Current prefix');

    await renderText({
      text: 'Current prefix with a new chunk',
      isStreaming: true,
      shouldAnimate: true,
    });

    expect(getTextElement().textContent).toBe('Current prefix');
    expect(getTextElement().getAttribute('aria-busy')).toBe('true');

    await renderText({
      text: 'Current prefix with a new chunk',
      isStreaming: false,
      shouldAnimate: true,
    });
    await pause(500);

    expect(getTextElement().textContent).toBe('Current prefix with a new chunk');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
  });

  it('settles a consumed completed session after remount without replaying it', async () => {
    const onRevealComplete = jest.fn();

    await renderText({
      text: 'Completed while unmounted',
      isStreaming: false,
      shouldAnimate: true,
      revealSessionKey: 'turn-remounted-complete',
      shouldRevealFromStart: false,
      onRevealComplete,
    });
    await pause(40);

    expect(getTextElement().textContent).toBe('Completed while unmounted');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
    expect(onRevealComplete).toHaveBeenCalledTimes(1);
  });

  it('shows the authoritative text immediately when animation is disabled', async () => {
    const onRevealComplete = jest.fn();

    await renderText({
      text: 'No animation',
      isStreaming: true,
      shouldAnimate: false,
      revealSessionKey: 'turn-no-motion',
      shouldRevealFromStart: true,
      onRevealComplete,
    });

    expect(getTextElement().textContent).toBe('No animation');
    expect(getTextElement().getAttribute('aria-busy')).toBe('false');
    expect(onRevealComplete).toHaveBeenCalledTimes(1);
  });

  it('notifies once after the final visual drain completes', async () => {
    const onRevealComplete = jest.fn();

    await renderText({
      text: 'Final visual drain',
      isStreaming: true,
      shouldAnimate: true,
      revealSessionKey: 'turn-complete',
      shouldRevealFromStart: true,
      onRevealComplete,
    });
    await renderText({
      text: 'Final visual drain',
      isStreaming: false,
      shouldAnimate: true,
      revealSessionKey: 'turn-complete',
      shouldRevealFromStart: true,
      onRevealComplete,
    });
    await pause(600);

    expect(onRevealComplete).toHaveBeenCalledTimes(1);

    await renderText({
      text: 'Final visual drain',
      isStreaming: false,
      shouldAnimate: true,
      revealSessionKey: 'turn-complete',
      shouldRevealFromStart: true,
      onRevealComplete,
    });

    expect(onRevealComplete).toHaveBeenCalledTimes(1);
  });

  it('renders Markdown', async () => {
    await renderText({
      text: '**Rendered Markdown**',
      isStreaming: false,
      shouldAnimate: false,
    });

    expect(getTextElement().querySelector('strong')?.textContent).toBe('Rendered Markdown');
  });

  it('keeps completed Markdown blocks mounted while the tail changes', async () => {
    await renderText({
      text: 'Stable paragraph.\n\nMutable tail',
      isStreaming: true,
      shouldAnimate: false,
    });

    const stableBlock = root.querySelector('[data-agent-markdown-offset="0"]');
    expect(stableBlock?.textContent).toBe('Stable paragraph.');

    await renderText({
      text: 'Stable paragraph.\n\nMutable tail extended',
      isStreaming: true,
      shouldAnimate: false,
    });

    expect(root.querySelector('[data-agent-markdown-offset="0"]')).toBe(stableBlock);
    expect(getTextElement().textContent).toBe('Stable paragraph.Mutable tail extended');
    expect(getTextElement().tagName).toBe('DIV');
  });

  it('adds the letters that lengthen the tail to its nodes and replaces them on other changes', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    await renderText({ ...props, text: 'Growing **bold te' });
    const tail = getMarkdownTail();
    const boldText = tail.querySelector('strong')!.firstChild;

    // Inside the bold run, after it, before and after a space that `renderMarkdown` leaves after the paragraph
    for (const text of [
      'Growing **bold text',
      'Growing **bold text** a',
      'Growing **bold text** and ',
      'Growing **bold text** and more',
    ]) {
      await renderText({ ...props, text });

      expect(tail.innerHTML).toBe(renderTail(text));
      expect(tail.querySelector('strong')!.firstChild).toBe(boldText);
    }

    // An escaped character is markup rather than a letter
    const quotedText = 'Growing **bold text** and more "quotes';
    await renderText({ ...props, text: quotedText });

    expect(tail.innerHTML).toBe(renderTail(quotedText));
    expect(tail.querySelector('strong')!.firstChild).not.toBe(boldText);
  });

  it.each([
    ['a list item', '- First\n- Seco', '- First\n- Second', 'li:last-child'],
    ['a heading', '## Head', '## Heading', 'h2'],
  ])('adds the letters that lengthen %s to its text node', async (_, shownText, text, selector) => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    await renderText({ ...props, text: shownText });
    const tail = getMarkdownTail();
    const textNode = tail.querySelector(selector)!.firstChild;

    await renderText({ ...props, text });

    expect(tail.innerHTML).toBe(renderTail(text));
    expect(tail.querySelector(selector)!.firstChild).toBe(textNode);
  });

  it('replaces the tail whose nodes no longer match its markup', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    await renderText({ ...props, text: '- First\n- Seco' });
    const tail = getMarkdownTail();
    const item = tail.querySelector('li:last-child')!;
    item.replaceChildren(document.createElement('span'));

    await renderText({ ...props, text: '- First\n- Second' });
    expect(tail.innerHTML).toBe(renderTail('- First\n- Second'));

    tail.replaceChildren(document.createElement('ol'));

    await renderText({ ...props, text: '- First\n- Second item' });
    expect(tail.innerHTML).toBe(renderTail('- First\n- Second item'));
  });

  it('activates a streamed Markdown link only after its destination is complete', async () => {
    await renderText({
      text: '[Store](https://example.com/store',
      isStreaming: true,
      shouldAnimate: false,
    });
    expect(root.querySelector('a')).toBeNull();

    await renderText({
      text: '[Store](https://example.com/store)',
      isStreaming: true,
      shouldAnimate: false,
    });
    expect(root.querySelector('a')?.getAttribute('href')).toBe('https://example.com/store');

    await renderText({
      text: '[Store](https://example.com/store)',
      isStreaming: false,
      shouldAnimate: false,
    });
    expect(root.querySelectorAll('a')).toHaveLength(1);
    expect(root.querySelector('a')?.textContent).toBe('Store');
  });

  it('holds back a bullet whose bold text has not come in, then shows it bold, as the final text does', async () => {
    // The answer's last paragraph stays open until its content ends
    await renderText({
      text: 'Fees:\n- **',
      isStreaming: true,
      shouldAnimate: false,
      shouldCommitMarkdownTail: false,
    });
    expect(getTextElement().textContent).toBe('Fees:');
    expect(root.querySelector('li')).toBeNull();

    await renderText({
      text: 'Fees:\n- **Low**',
      isStreaming: true,
      shouldAnimate: false,
      shouldCommitMarkdownTail: false,
    });
    expect(root.querySelector('li strong')?.textContent).toBe('Low');
    expect(getTextElement().textContent).toBe('Fees:Low');

    await renderText({
      text: 'Fees:\n- **Low**',
      isStreaming: false,
      shouldAnimate: false,
    });
    expect(root.querySelector('li strong')?.textContent).toBe('Low');
    expect(getTextElement().textContent).toBe('Fees:Low');
  });

  it('keeps pipe-led code visible after a literal fence marker', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    const code = '~~~\n| foo';
    await renderText({ ...props, text: '```md\n' + code });
    expect(root.querySelector('pre code')?.textContent).toBe(code);
  });

  it('keeps a pipe at the start of a line inside inline code', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    await renderText({ ...props, text: '`left\n| right' });
    expect(root.querySelector('code')?.textContent).toBe('left | right');
    await renderText({ ...props, text: '`left\n| right`' });
    expect(root.querySelector('code')?.textContent).toBe('left | right');
  });

  it('keeps a table example inside multiline code while its closing backtick arrives', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    const example = 'before\n| A | B |\n| --- | --- |\n';
    await renderText({ ...props, text: 'Example `' + example });
    expect(root.querySelector('table')).toBeNull();
    await renderText({ ...props, text: 'Example `' + example + 'after`' });
    expect(root.querySelector('code')?.textContent).toBe('before | A | B | | --- | --- | after');
  });

  it('holds ambiguous table markup after an unmatched backtick until the paragraph ends', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    const text = 'Prices `USD\n| Asset | Price |\n| --- | --- |\n| TON | 3 |\n';
    await renderText({ ...props, text });
    expect(getTextElement().textContent).not.toContain('|');
    await renderText({ ...props, text: text + '  ' });
    expect(root.querySelector('table')).toBeNull();
    await renderText({ ...props, text: text + '  \nMore' });
    expect(root.querySelector('td')?.textContent).toBe('TON');
    expect(root.querySelector('p')?.textContent).toBe('Prices `USD');
  });

  it('holds the table header after a list item with an unmatched backtick', async () => {
    await renderText({
      text: '- Note: `x\n- Item\n| Header | Value |\n| ---',
      isStreaming: true,
      shouldAnimate: false,
      shouldCommitMarkdownTail: false,
    });
    expect(root.querySelectorAll('li')[1].textContent).toBe('Item');
    expect(getTextElement().textContent).not.toContain('|');
  });

  it('reveals Markdown table rows without flashing their source or replacing earlier rows', async () => {
    const props = { isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false };
    const header = '| Asset | Growth |\n';
    const heading = header + '| --- | --- |\n';
    await renderText({ ...props, text: header + '| --' });
    expect(getTextElement().textContent).toBe('');

    await renderText({ ...props, text: heading });
    const table = root.querySelector('table')!;
    expect(table.tHead!.textContent).toBe('AssetGrowth');
    expect(table.tBodies[0].rows).toHaveLength(0);

    const first = heading + '| **A7A5** | 5% |\n';
    await renderText({ ...props, text: first });
    const row = table.tBodies[0].rows[0];
    expect(row.querySelector('strong')?.textContent).toBe('A7A5');

    // The row still arriving shows its cells as far as they have come, without their markup
    await renderText({ ...props, text: first + '| **Bit' });
    const arrivingRow = table.tBodies[0].rows[1];
    expect(Array.from(arrivingRow.cells, (cell) => cell.textContent)).toEqual(['Bit', '']);
    const arrivingText = arrivingRow.querySelector('strong')!.firstChild;
    await renderText({ ...props, text: first + '| **Bitway** | 2' });
    expect(Array.from(arrivingRow.cells, (cell) => cell.textContent)).toEqual(['Bitway', '2']);
    // Its letters go into the text it shows
    expect(arrivingRow.querySelector('strong')!.firstChild).toBe(arrivingText);

    const second = first + '| **Bitway** | 2% |';
    await renderText({ ...props, text: second, isStreaming: false, shouldCommitMarkdownTail: true });
    expect(root.querySelector('table')).toBe(table);
    expect(table.tBodies[0].rows[0]).toBe(row);
    expect(table.tBodies[0].rows[1]).toBe(arrivingRow);
    expect(arrivingRow.textContent).toBe('Bitway2%');
  });

  it('reveals the letters of a table row as it arrives, with the glow of streamed text', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => buildAnimation()),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);

    try {
      const props = { isStreaming: true, shouldAnimate: true, shouldCommitMarkdownTail: false };
      const table = '| Asset | Growth |\n| --- | --- |\n| TON | 5% |\n';
      await renderText({ ...props, text: table });
      await pause(400);
      const coverCount = root.querySelectorAll('[data-agent-streaming-reveal-edge-text]').length;

      await renderText({ ...props, text: `${table}| Bitcoin | 2% |` });
      const shownTexts = new Set<string>();
      for (let frame = 0; frame < 40 && !shownTexts.has('Bitcoin2%'); frame++) {
        await pause(16);
        shownTexts.add(root.querySelector('tbody')!.rows[1]?.textContent ?? '');
      }

      // The row comes in letter by letter rather than whole
      expect(Array.from(shownTexts).some((text) => text && 'Bitcoin2%'.startsWith(text) && text !== 'Bitcoin2%'))
        .toBe(true);
      expect(shownTexts.has('Bitcoin2%')).toBe(true);
      const coverTexts = Array.from(
        root.querySelectorAll<HTMLElement>('[data-agent-streaming-reveal-edge-text]'),
        (cover) => cover.dataset.agentStreamingRevealEdgeText,
      ).slice(coverCount);
      expect(coverTexts.join('')).toContain('Bitcoin');
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('shows a placeholder for a table row that has arrived without any text after 250 ms', async () => {
    jest.useFakeTimers({ doNotFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask'] });
    async function advanceTime(ms: number) {
      await jest.advanceTimersByTimeAsync(ms);
      await new Promise<void>(requestAfterRender);
    }

    try {
      const header = '| Asset | Growth |\n| --- | --- |\n';
      const first = header + '| TON | 5% |\n';
      const render = (text: string, isStreaming = true) => TeactDOM.render(
        <StreamingText
          text={text}
          isStreaming={isStreaming}
          shouldAnimate={false}
          shouldCommitMarkdownTail={!isStreaming}
          areLinksEnabled
        />,
        root,
      );
      render(header);
      await advanceTime(350);
      const body = root.querySelector('tbody')!;
      expect(body.rows).toHaveLength(0);

      render(header + '| T');
      await advanceTime(20);
      expect(Array.from(body.rows, (row) => row.textContent)).toEqual(['T']);
      render(first + '|');
      await advanceTime(170);
      render(first + '| ');
      await advanceTime(79);
      expect(body.rows).toHaveLength(1);
      await advanceTime(1);
      expect(body.rows[1].getAttribute('aria-hidden')).toBe('true');
      expect(body.rows[1].cells).toHaveLength(2);
      // Its first letter takes the placeholder's place
      render(first + '| B');
      await advanceTime(20);
      expect(body.rows[1].getAttribute('aria-hidden')).toBeNull();
      expect(Array.from(body.rows[1].cells, (cell) => cell.textContent)).toEqual(['B', '']);

      const second = first + '| Bitcoin | 2% |\n';
      render(second + '| E');
      await advanceTime(100);
      expect(Array.from(body.rows, (row) => row.textContent)).toEqual(['TON5%', 'Bitcoin2%', 'E']);
      render(second + '\n| Unrelated');
      await advanceTime(350);
      expect(body.rows).toHaveLength(2);
      render(second + '| Last | 3% |', false);
      await advanceTime(100);
      expect(body.rows[2].textContent).toBe('Last3%');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps Markdown rows mounted after a wallet table as another row arrives', async () => {
    const props = {
      isStreaming: true, shouldAnimate: false, shouldCommitMarkdownTail: false,
      tables: [{ id: 't1', content: { kind: 'display' as const, headers: ['Account'], rows: [['Main']], notes: [] } }],
      tableReferences: [{ tableId: 't1', textOffset: 0 }],
    };
    const first = '| Asset | Growth |\n| --- | --- |\n| A7A5 | 5% |\n';
    await renderText({ ...props, text: first });
    const table = root.querySelectorAll('table')[1];
    const row = table.tBodies[0].rows[0];
    await renderText({ ...props, text: first + '| Bitway | 2% |\n' });
    expect(root.querySelectorAll('table')[1]).toBe(table);
    expect(table.tBodies[0].rows[0]).toBe(row);
    expect(table.tBodies[0].rows[1].textContent).toBe('Bitway2%');

    const text = first + '| Bitway | 2% |\n';
    await renderText({
      ...props, text,
      tables: [...props.tables, { ...props.tables[0], id: 't2' }],
      tableReferences: [...props.tableReferences, { tableId: 't2', textOffset: text.length }],
    });
    expect(root.querySelectorAll('table')[1]).toBe(table);
  });

  it('holds back a bullet whose bold text has not come in after a table, then shows it bold', async () => {
    const tables: AgentAnswerTableV1[] = [{
      id: 't1',
      content: { kind: 'display', headers: ['Asset', 'Value'], rows: [['TON', '1']], notes: [] },
    }];
    const tableReferences = [{ tableId: 't1', textOffset: 'Fees:\n\n'.length }];
    const getLastProse = () => Array.from(root.querySelectorAll('[data-agent-answer-prose]')).pop();
    // The answer's last paragraph stays open until its content ends
    await renderText({
      text: 'Fees:\n\nTotal:\n- **',
      tables,
      tableReferences,
      isStreaming: true,
      shouldAnimate: false,
      shouldCommitMarkdownTail: false,
    });
    expect(root.querySelector('table')).not.toBeNull();
    expect(getLastProse()?.textContent).toBe('Total:');
    expect(root.querySelector('li')).toBeNull();

    await renderText({
      text: 'Fees:\n\nTotal:\n- **Low**',
      tables,
      tableReferences,
      isStreaming: false,
      shouldAnimate: false,
    });
    expect(root.querySelector('li strong')?.textContent).toBe('Low');
    expect(getLastProse()?.textContent).toBe('Total:Low');
  });

  it('keeps an incomplete final Markdown tail mutable after the reveal completes', async () => {
    await renderText({
      text: 'Incomplete final paragraph',
      isStreaming: false,
      shouldAnimate: false,
      shouldCommitMarkdownTail: false,
    });

    expect(root.querySelector('[data-agent-markdown-offset="0"]')).toBeNull();

    await renderText({
      text: 'Incomplete final paragraph',
      isStreaming: false,
      shouldAnimate: false,
      shouldCommitMarkdownTail: true,
    });

    expect(root.querySelector('[data-agent-markdown-offset="0"]')?.textContent)
      .toBe('Incomplete final paragraph');
  });

  it('smooths the container height when a new visual line appears', async () => {
    let naturalHeight = 20;
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect(
      this: HTMLElement,
    ) {
      if (this.matches('[data-agent-streaming-text]')) {
        return buildRect(naturalHeight);
      }

      return originalGetBoundingClientRect.call(this);
    });

    await renderText({
      text: 'First line',
      isStreaming: true,
      shouldAnimate: true,
    });

    const container = getTextElement().parentElement!;
    expect(container.style.height).toBe('20px');

    naturalHeight = 40;
    await renderText({
      text: 'First line followed by enough text to wrap onto another visual line',
      isStreaming: true,
      shouldAnimate: true,
    });

    const growingHeight = parseFloat(container.style.height);
    expect(growingHeight).toBeGreaterThanOrEqual(20);
    expect(growingHeight).toBeLessThan(40);

    await pause(650);

    expect(parseFloat(container.style.height)).toBeCloseTo(40, 0);
  });

  it('keeps revealing new lines when ResizeObserver does not deliver during the drain', async () => {
    const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const measuredTextLengths: number[] = [];

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        void callback;
      }

      observe = jest.fn();

      unobserve = jest.fn();

      disconnect = jest.fn();
    }

    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: MockResizeObserver,
    });
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect(
      this: HTMLElement,
    ) {
      if (this.matches('[data-agent-streaming-text]')) {
        const textLength = this.textContent?.length ?? 0;
        measuredTextLengths.push(textLength);
        return buildRect(Math.max(20, Math.ceil(textLength / 14) * 20));
      }

      return originalGetBoundingClientRect.call(this);
    });

    const initialText = 'First line.';
    const finalText = `${initialText} ${'Long continuation '.repeat(5).trimEnd()}`;

    try {
      await renderText({
        text: initialText,
        isStreaming: true,
        shouldAnimate: true,
        revealSessionKey: 'turn-with-multiple-lines',
        shouldRevealFromStart: true,
      });
      await pause(300);

      const container = getTextElement().parentElement!;
      expect(getTextElement().textContent).toBe(initialText);
      expect(container.style.height).toBe('20px');

      await renderText({
        text: finalText,
        isStreaming: false,
        shouldAnimate: true,
        revealSessionKey: 'turn-with-multiple-lines',
        shouldRevealFromStart: true,
      });
      await pause(100);

      expect(getTextElement().getAttribute('aria-busy')).toBe('true');
      expect(getTextElement().textContent).not.toBe(finalText);
      expect(getTextElement().textContent!.length).toBeGreaterThan(14);
      expect(Math.max(...measuredTextLengths)).toBeGreaterThan(14);
      expect(parseFloat(container.style.height)).toBeGreaterThan(20);

      await pause(1200);

      expect(getTextElement().textContent).toBe(finalText);
      expect(getTextElement().getAttribute('aria-busy')).toBe('false');
      expect(container.style.height).toBe('');
    } finally {
      restoreProperty(globalThis, 'ResizeObserver', originalResizeObserver);
    }
  });

  it('waits for the final reveal edge group before reporting completion', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const animations: Animation[] = [];

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => {
        const animation = buildAnimation();
        animations.push(animation);
        return animation;
      }),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);

    try {
      const onRevealComplete = jest.fn();
      await renderText({
        text: 'Edge completion waits for visual settling',
        isStreaming: false,
        shouldAnimate: true,
        revealSessionKey: 'edge-complete',
        shouldRevealFromStart: true,
        onRevealComplete,
      });
      await pause(650);

      expect(animations.length).toBeGreaterThan(0);
      expect(onRevealComplete).not.toHaveBeenCalled();

      animations.forEach((animation) => animation.onfinish?.({} as AnimationPlaybackEvent));
      await pause(20);

      expect(onRevealComplete).toHaveBeenCalledTimes(1);
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('registers a short final edge before reporting completion', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const animations: Animation[] = [];

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => {
        const animation = buildAnimation();
        animations.push(animation);
        return animation;
      }),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);

    try {
      const onRevealComplete = jest.fn();
      await renderText({
        text: 'Short',
        isStreaming: false,
        shouldAnimate: true,
        revealSessionKey: 'short-edge-complete',
        shouldRevealFromStart: true,
        onRevealComplete,
      });
      await pause(360);

      expect(animations.length).toBeGreaterThan(0);
      expect(onRevealComplete).not.toHaveBeenCalled();

      animations.forEach((animation) => animation.onfinish?.({} as AnimationPlaybackEvent));
      await pause(20);

      expect(onRevealComplete).toHaveBeenCalledTimes(1);
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  // Where the browser has no CSS highlights, as here, covers in the background's colour hide the text under copies that
  // show the whole characters in their colours, which jsdom reads only where they are set
  it('uses an inherited streaming shell color for transparent edge sources', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => buildAnimation()),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);
    root.style.setProperty('--agent-reveal-edge-background', 'rgb(12, 34, 56)');
    root.style.color = 'rgb(20, 20, 20)';

    try {
      await renderText({
        text: 'Transparent shell edge',
        isStreaming: true,
        shouldAnimate: true,
        revealSessionKey: 'transparent-edge',
        shouldRevealFromStart: true,
      });
      await pause(80);

      const cover = root.querySelector('[data-agent-streaming-reveal-edge-cover]') as HTMLElement;
      expect(cover.style.backgroundColor).toBe('rgb(12, 34, 56)');
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('composites translucent inline backgrounds into an opaque edge cover', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const getComputedStyle = window.getComputedStyle.bind(window);

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => buildAnimation()),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);
    jest.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
      const style = getComputedStyle(element, pseudoElement);
      Object.defineProperty(style, 'backgroundColor', {
        configurable: true,
        value: element instanceof HTMLElement && element.tagName === 'CODE'
          ? 'rgb(0 0 0 / 5%)'
          : 'rgba(0, 0, 0, 0)',
      });
      return style;
    });
    root.style.setProperty('--agent-reveal-edge-background', 'rgb(100 100 100)');
    root.style.color = 'rgb(20, 20, 20)';

    try {
      await renderText({
        text: '`code`',
        isStreaming: false,
        shouldAnimate: true,
        revealSessionKey: 'inline-code-edge',
        shouldRevealFromStart: true,
      });
      await pause(240);

      const backgroundColors = Array.from(
        root.querySelectorAll<HTMLElement>('[data-agent-streaming-reveal-edge-cover]'),
        (cover) => cover.style.backgroundColor,
      );
      expect(backgroundColors).toContain('rgb(95, 95, 95)');
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('composites a fenced-code background before using the inherited shell color', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const getComputedStyle = window.getComputedStyle.bind(window);

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => buildAnimation()),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);
    jest.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
      const style = getComputedStyle(element, pseudoElement);
      Object.defineProperty(style, 'backgroundColor', {
        configurable: true,
        value: element instanceof HTMLElement && element.tagName === 'PRE'
          ? 'rgba(0, 0, 0, 0.05)'
          : element === document.body ? 'rgb(5, 5, 5)' : 'rgba(0, 0, 0, 0)',
      });
      return style;
    });
    root.style.setProperty('--agent-reveal-edge-background', 'rgb(100, 100, 100)');
    root.style.color = 'rgb(20, 20, 20)';

    try {
      await renderText({
        text: '```\ncode\n```',
        isStreaming: false,
        shouldAnimate: true,
        revealSessionKey: 'fenced-code-edge',
        shouldRevealFromStart: true,
      });
      await pause(240);

      const backgroundColors = Array.from(
        root.querySelectorAll<HTMLElement>('[data-agent-streaming-reveal-edge-cover]'),
        (cover) => cover.style.backgroundColor,
      );
      expect(backgroundColors).toContain('rgb(95, 95, 95)');
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('keeps paced text working when Range and WAAPI are unavailable', async () => {
    await renderText({
      text: 'Fallback text',
      isStreaming: true,
      shouldAnimate: true,
      revealSessionKey: 'fallback-edge',
      shouldRevealFromStart: true,
    });

    await pause(100);

    expect('Fallback text'.startsWith(getTextElement().textContent!)).toBe(true);
    expect(root.querySelector('[data-agent-streaming-reveal-edge]')?.children).toHaveLength(0);
  });

  it('observes natural height and disconnects the observer on unmount', async () => {
    const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
    const observe = jest.fn();
    const disconnect = jest.fn();

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        void callback;
      }

      observe = observe;

      unobserve = jest.fn();

      disconnect = disconnect;
    }

    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: MockResizeObserver,
    });

    try {
      await renderText({
        text: 'Observed',
        isStreaming: true,
        shouldAnimate: true,
      });

      expect(observe).toHaveBeenCalledWith(getTextElement());

      TeactDOM.render(undefined, root);
      await pause(60);

      expect(disconnect).toHaveBeenCalled();
    } finally {
      restoreProperty(globalThis, 'ResizeObserver', originalResizeObserver);
    }
  });

  it('cancels pending RAF and edge animation on unmount', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const cancelAnimationFrameSpy = jest.spyOn(window, 'cancelAnimationFrame');
    const animation = buildAnimation();

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => animation),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);

    try {
      await renderText({
        // Long enough that the reveal is still running on a slow machine
        text: 'Pending animation '.repeat(300),
        isStreaming: true,
        shouldAnimate: true,
        revealSessionKey: 'pending-unmount',
        shouldRevealFromStart: true,
      });
      await pause(60);

      TeactDOM.render(undefined, root);
      await pause(60);

      expect(cancelAnimationFrameSpy).toHaveBeenCalled();
      expect(animation.cancel).toHaveBeenCalled();
    } finally {
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  it('keeps reveal measurements and mutations in their stricterdom phases', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    const errors: Error[] = [];
    const animations: Animation[] = [];

    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: jest.fn(() => {
        const animation = buildAnimation();
        animations.push(animation);
        return animation;
      }),
    });
    jest.spyOn(document, 'createRange').mockImplementation(buildRange);
    disableStrict();
    setPhase('measure');
    setHandler((error) => errors.push(error));
    enableStrict();

    try {
      setPhase('mutate');
      TeactDOM.render(
        <StreamingText
          text="Strict streaming edge lifecycle"
          isStreaming
          shouldAnimate
          shouldCommitMarkdownTail
          areLinksEnabled
          revealSessionKey="strict-edge"
          shouldRevealFromStart
        />,
        root,
      );
      await Promise.resolve();
      setPhase('measure');
      await pause(120);

      animations.forEach((animation) => animation.onfinish?.({} as AnimationPlaybackEvent));
      await pause(60);
      setPhase('mutate');
      TeactDOM.render(undefined, root);
      await Promise.resolve();
      setPhase('measure');
      await pause(60);

      expect(errors).toEqual([]);
    } finally {
      disableStrict();
      setHandler();
      setPhase('measure');
      restoreProperty(Element.prototype, 'animate', originalAnimate);
    }
  });

  async function renderText(props: Omit<
    React.ComponentProps<typeof StreamingText>,
    'areLinksEnabled' | 'shouldCommitMarkdownTail'
  > & Partial<Pick<
    React.ComponentProps<typeof StreamingText>,
    'areLinksEnabled' | 'shouldCommitMarkdownTail'
  >>) {
    TeactDOM.render(<StreamingText areLinksEnabled shouldCommitMarkdownTail {...props} />, root);
    await pause(20);
  }

  function getMarkdownTail() {
    return getTextElement().querySelector('[data-agent-answer-prose]')!.lastElementChild!;
  }

  function getTextElement() {
    return root.querySelector('[data-agent-streaming-text]') as HTMLElement;
  }
});

// The markup the browser builds from the tail's Markdown, written out as it writes it
function renderTail(text: string) {
  const { html } = renderMarkdown(closeStreamingInlineMarkdown(text), { areLinksEnabled: true, codeCopyLabel: 'Copy' });
  const element = document.createElement('div');
  element.innerHTML = html;
  return element.innerHTML;
}

function buildRect(height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    right: 100,
    bottom: height,
    left: 0,
    width: 100,
    height,
    toJSON: () => ({}),
  };
}

function buildRange() {
  return {
    setStart: jest.fn(),
    setEnd: jest.fn(),
    getClientRects: () => [buildRect(20)],
  } as unknown as Range;
}

function buildAnimation() {
  return {
    cancel: jest.fn(),
    effect: {
      getComputedTiming: () => ({ progress: 0.4 }),
    },
    playState: 'running',
  } as unknown as Animation;
}

function restoreProperty(
  object: object,
  property: string,
  descriptor?: PropertyDescriptor,
) {
  if (descriptor) {
    Object.defineProperty(object, property, descriptor);
  } else {
    Reflect.deleteProperty(object, property);
  }
}
