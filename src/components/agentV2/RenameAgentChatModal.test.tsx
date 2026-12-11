import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { AgentThreadSummaryV2 } from '../../api/agentV2/protocol/types';

import { pause } from '../../util/schedulers';

import RenameAgentChatModal from './RenameAgentChatModal';

jest.mock('../../hooks/useLang', () => ({ __esModule: true, default: () => (key: string) => key }));
jest.mock('../../hooks/useFocusAfterAnimation', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, children }: { isOpen: boolean; children: unknown }) => (isOpen ? children : undefined),
}));

describe('RenameAgentChatModal', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  const thread = { id: 'thread-1', title: 'Fees' } as AgentThreadSummaryV2;

  async function renderModal(onSave = jest.fn(), renamedThread = thread) {
    TeactDOM.render(<RenameAgentChatModal thread={renamedThread} onClose={jest.fn()} onSave={onSave} />, root);
    await pause(20);
    return root.querySelector('input')!;
  }

  async function typeTitle(input: HTMLInputElement, title: string) {
    input.value = title;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await pause(20);
  }

  // The field as the browser leaves it after a paste at `position`: the caret stands after the pasted text
  async function pasteText(input: HTMLInputElement, text: string, position: number) {
    input.value = `${input.value.slice(0, position)}${text}${input.value.slice(position)}`;
    input.setSelectionRange(position + text.length, position + text.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await pause(20);
  }

  function submit() {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }

  function getCounterText() {
    return Array.from(root.querySelectorAll('div'), (element) => element.textContent)
      .find((text) => text && /^\d+\/80$/.test(text));
  }

  it('takes no more than 80 characters, counted as the server counts them, and saves them', async () => {
    const onSave = jest.fn();
    const input = await renderModal(onSave);
    // An emoji takes two UTF-16 units and is one character to the server
    await typeTitle(input, '😀'.repeat(100));

    expect(Array.from(input.value)).toHaveLength(80);
    expect(getCounterText()).toBe('80/80');

    submit();

    expect(onSave).toHaveBeenCalledWith(thread, '😀'.repeat(80));
  });

  it('keeps the end of the title when a paste near its start does not fit, with the caret after it', async () => {
    const onSave = jest.fn();
    const title = `Start ${'a'.repeat(64)} the end`;
    const renamedThread = { ...thread, title };
    const input = await renderModal(onSave, renamedThread);
    expect(Array.from(title)).toHaveLength(78);

    await pasteText(input, '1234', 0);

    expect(input.value).toBe(`12${title}`);
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2]);

    submit();

    expect(onSave).toHaveBeenCalledWith(renamedThread, `12${title}`);
  });

  it('leaves the spaces around a title, which are not saved, out of its 80 characters', async () => {
    const onSave = jest.fn();
    const input = await renderModal(onSave);
    await typeTitle(input, `  ${'a'.repeat(81)}  `);

    expect(input.value).toBe(`  ${'a'.repeat(80)}`);
    expect(getCounterText()).toBe('80/80');

    submit();

    expect(onSave).toHaveBeenCalledWith(thread, 'a'.repeat(80));
  });

  it('keeps an emoji of several code points whole or leaves it out at the limit', async () => {
    const title = 'a'.repeat(77);
    const input = await renderModal(jest.fn(), { ...thread, title });

    // A flag is two code points and a family five, each one character that shows
    await pasteText(input, 'xy🇺🇸', 77);
    expect(input.value).toBe(`${title}xy`);

    await pasteText(input, '👨‍👩‍👧', 79);
    expect(input.value).toBe(`${title}xy`);
  });

  it('shows the count of characters once fewer than 20 are left', async () => {
    const input = await renderModal();

    expect(getCounterText()).toBeUndefined();

    await typeTitle(input, 'a'.repeat(60));

    expect(getCounterText()).toBeUndefined();

    await typeTitle(input, 'a'.repeat(61));

    expect(getCounterText()).toBe('61/80');
  });
});
