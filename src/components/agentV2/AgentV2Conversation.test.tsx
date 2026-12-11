import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { APP_NAME } from '../../config';

import { AgentV2AssistantText, AgentV2ConsentSheet } from './AgentV2Conversation';

const mockLang = jest.fn((key: string) => key);

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => mockLang,
}));
// The sheet's content shows in place, without the modal's portal and gestures
jest.mock('../ui/Modal', () => {
  const { createElement } = jest.requireActual('../../lib/teact/teact');
  return {
    __esModule: true,
    default: ({ isOpen, children }: { isOpen?: boolean; children: unknown }) => (
      isOpen ? createElement('div', undefined, children) : undefined
    ),
  };
});

let nextAnimationFrameId = 0;
let pendingAnimationFrames = new Map<number, FrameRequestCallback>();

describe('AgentV2AssistantText', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    jest.useFakeTimers();
    mockLang.mockClear();
    pendingAnimationFrames = new Map();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = ++nextAnimationFrameId;
      pendingAnimationFrames.set(id, callback);
      return id;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      pendingAnimationFrames.delete(id);
    });
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await flushUi();
    root.remove();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('uses the shared V1 streaming renderer and settles its reveal session', async () => {
    const onConsumed = jest.fn();
    const onSettled = jest.fn();
    const onComplete = jest.fn();

    TeactDOM.render(
      <AgentV2AssistantText
        messageId={7}
        text="Shared response"
        isStreaming={false}
        shouldAnimate={false}
        shouldCommitMarkdownTail
        textRevealPresentation={{
          key: 'v2:7:1',
          status: 'active',
          shouldRevealFromStart: true,
        }}
        onTextRevealSessionConsumed={onConsumed}
        onTextRevealSessionSettled={onSettled}
        onRevealComplete={onComplete}
      />,
      root,
    );
    await flushUi();

    expect(root.querySelector('[data-agent-streaming-container]')?.textContent).toBe('Shared response');
    expect(onConsumed).toHaveBeenCalledWith(7, 'v2:7:1');
    expect(onSettled).toHaveBeenCalledWith(7, 'v2:7:1');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('keeps each table at its horizontal scroll position when the answer settles', async () => {
    const text = '| Asset | Price |\n| --- | --- |\n| TON | 2 |\n';
    const answer = [text, text, text].join('\n');
    const onSettled = jest.fn();
    function renderAnswer(status: 'active' | 'settled', isStreaming: boolean) {
      TeactDOM.render(
        <AgentV2AssistantText
          messageId={7}
          text={answer}
          isStreaming={isStreaming}
          shouldAnimate={false}
          shouldCommitMarkdownTail={!isStreaming}
          textRevealPresentation={{ key: 'v2:7:1', status, shouldRevealFromStart: false }}
          onTextRevealSessionSettled={onSettled}
        />,
        root,
      );
    }
    renderAnswer('active', true);
    await flushUi();
    expect(onSettled).not.toHaveBeenCalled();
    const tables = root.querySelectorAll('table');
    tables[0].scrollLeft = 75;
    tables[2].scrollLeft = 140;

    renderAnswer('active', false);
    await flushUi();
    expect(onSettled).toHaveBeenCalledWith(7, 'v2:7:1');
    renderAnswer('settled', false);
    await flushUi();
    const finishedTables = root.querySelectorAll('[data-agent-static-text] table');
    finishedTables.forEach((table, index) => expect(table).toBe(tables[index]));
    expect(Array.from(finishedTables, (table) => table.scrollLeft)).toEqual([75, 0, 140]);
  });

  it.each(['active', 'settled'] as const)('renders clickable V2 Markdown with a %s reveal session', async (status) => {
    TeactDOM.render(
      <AgentV2AssistantText
        messageId={8}
        text="[Source](https://example.com) [Receive](mtw://receive)"
        isStreaming={false}
        shouldAnimate={false}
        shouldCommitMarkdownTail
        textRevealPresentation={{
          key: 'v2:8:1',
          status,
          shouldRevealFromStart: false,
        }}
      />,
      root,
    );
    await flushUi();

    expect(root.textContent).toBe('Source Receive');
    expect(root.querySelectorAll('a')).toHaveLength(1);
    expect(root.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
  });

  it('renders branded consent copy in its sheet and forwards the allow action', async () => {
    const onAccept = jest.fn();
    TeactDOM.render(<AgentV2ConsentSheet isOpen onAllow={onAccept} onClose={jest.fn()} />, root);
    await flushUi();

    expect(mockLang).toHaveBeenCalledWith('$agent_consent_feature_answers', { app_name: APP_NAME });
    expect(mockLang).toHaveBeenCalledWith('$agent_consent_disclosure_text', { app_name: APP_NAME });

    const allowButton = Array.from(root.querySelectorAll('button'))
      .find((button) => button.textContent === '$agent_consent_allow_button');
    allowButton!.click();
    await flushUi();

    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('renders settled answers fully without an expansion toggle', async () => {
    const text = 'A long settled answer '.repeat(20);
    TeactDOM.render(
      <AgentV2AssistantText
        messageId={9}
        text={text}
        isStreaming={false}
        shouldAnimate={false}
      />,
      root,
    );
    await flushUi();

    expect(root.querySelector('[data-agent-static-text]')?.textContent).toBe(text);
    expect(root.querySelector('button[aria-expanded]')).toBeNull();
  });
});

async function flushUi() {
  for (let i = 0; i < 20; i++) {
    await jest.advanceTimersByTimeAsync(20);
    const callbacks = Array.from(pendingAnimationFrames.values());
    pendingAnimationFrames.clear();
    callbacks.forEach((callback) => callback(i * 16));
    await Promise.resolve();
  }
}
