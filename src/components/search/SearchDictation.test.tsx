import React, { useRef } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { DictationRecorder, DictationRecording } from '../agent/helpers/dictationRecorder';

import { pause } from '../../util/schedulers';
import { waitForCondition } from '../../../tests/util/async';
import { callApi } from '../../api';
import { startDictationRecorder } from '../agent/helpers/dictationRecorder';

import HomeSearchField from '../main/sections/Header/HomeSearchField';
import SearchDictation from './SearchDictation';

jest.mock('./SearchDictationAsync', () => jest.requireActual('./SearchDictation'));
jest.mock('../agent/helpers/dictationSupport', () => ({ getIsAgentDictationSupported: () => true }));
jest.mock('../agent/AgentFieldGlow', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../agent/AgentVoiceRibbon', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../global', () => ({
  ...jest.requireActual('../../global'),
  getActions: () => ({ showToast: jest.fn(), openSearch: mockOpenSearch }),
}));
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
// Class names are their own keys, so that the hidden elements show it in their classes
jest.mock('./SearchDictation.module.scss', () => new Proxy({}, {
  get: (target, key) => {
    if (key === '__esModule') return false;
    return key;
  },
}));
jest.mock('../agent/helpers/dictationRecorder', () => ({
  DICTATION_MAX_DURATION_MS: 60_000,
  DICTATION_MIN_DURATION_MS: 0,
  startDictationRecorder: jest.fn(),
}));

// Teact renders state changes on the next frame, and the effects of that render may change the state for one more
const FRAME_MS = 60;
const RECORDING: DictationRecording = { audio: 'GkXfow==', format: 'webm', hasSpeech: true };
const HIDDEN_CLASS_NAME = 'hiddenWhileDictating';

const mockOpenSearch = jest.fn();
const callApiMock = jest.mocked(callApi);
const startRecorderMock = jest.mocked(startDictationRecorder);

function Field({ isSearchOpen, value = '', onChange }: {
  isSearchOpen: boolean;
  value?: string;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>();
  return (
    <HomeSearchField
      inputRef={inputRef}
      placeholder="Search"
      value={value}
      resultsId="results"
      isSearchOpen={isSearchOpen}
      onFocus={jest.fn()}
      onChange={onChange}
    />
  );
}

function Harness({ onTranscript = jest.fn() }: { onTranscript?: (text: string) => void } = {}) {
  const inputRef = useRef<HTMLInputElement>();
  const fieldRef = useRef<HTMLDivElement>();

  return (
    <div ref={fieldRef}>
      <input ref={inputRef} />
      <SearchDictation
        isStartRequested
        fieldRef={fieldRef}
        isOverCancel={false}
        getDrag={() => 0}
        inputRef={inputRef}
        onStart={jest.fn()}
        onTranscript={onTranscript}
      />
    </div>
  );
}

describe('SearchDictation', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    mockOpenSearch.mockClear();
    startRecorderMock.mockClear();
    startRecorderMock.mockResolvedValue({
      stop: jest.fn(() => Promise.resolve(RECORDING)), cancel: jest.fn(), pause: jest.fn(), resume: jest.fn(),
    } as DictationRecorder);
    callApiMock.mockResolvedValue({ ok: true, value: { protocolVersion: 4, outcome: 'transcribed', text: 'Toncoin' } });
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('takes the fading microphone out of keyboard navigation and the accessibility tree as text appears', async () => {
    const onChange = jest.fn();
    callApiMock.mockResolvedValueOnce(true);
    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    const microphone = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;
    await waitForCondition(() => microphone.classList.contains('open'));
    expect(microphone.tabIndex).toBe(0);

    TeactDOM.render(<Field isSearchOpen value="t" onChange={onChange} />, root);
    expect(microphone.classList.contains('closing')).toBe(true);
    expect(microphone.tabIndex).toBe(-1);
    expect(microphone.getAttribute('aria-hidden')).toBe('true');

    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    expect(microphone.tabIndex).toBe(0);
    expect(microphone.getAttribute('aria-hidden')).toBe('false');
  });

  it('puts the held recording into the search query without AbortSignal.reason', async () => {
    const reason = jest.spyOn(AbortSignal.prototype, 'reason', 'get').mockReturnValue(undefined);
    const onChange = jest.fn();
    try {
      callApiMock.mockResolvedValueOnce(true);
      TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
      await pause(FRAME_MS * 2);
      const mic = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;
      dispatchPointer(mic, 'pointerdown');
      await waitForCondition(() => startRecorderMock.mock.calls.length === 1);
      dispatchPointer(window, 'pointerup');
      await waitForCondition(() => onChange.mock.calls.length === 1);
      expect(onChange).toHaveBeenCalledWith('Toncoin');
    } finally {
      reason.mockRestore();
    }
  });

  it('finishes the recording when released at the microphone end of a field that moved', async () => {
    const onChange = jest.fn();
    callApiMock.mockResolvedValueOnce(true);
    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    await pause(FRAME_MS * 2);

    const mic = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;
    let fieldLeft = 200;
    jest.spyOn(mic.parentElement!.parentElement!, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(fieldLeft, 0, 300, 44));

    dispatchPointer(mic, 'pointerdown', 478);
    await waitForCondition(() => startRecorderMock.mock.calls.length === 1);
    fieldLeft = 0;
    await pause(FRAME_MS * 2);
    dispatchPointer(window, 'pointerup', 330);
    await waitForCondition(() => onChange.mock.calls.length === 1);
    expect(onChange).toHaveBeenCalledWith('Toncoin');
  });

  it('keeps a short tap recording until the user finishes it', async () => {
    const onChange = jest.fn();
    callApiMock.mockResolvedValueOnce(true);
    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    await pause(FRAME_MS * 2);
    const mic = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;
    dispatchPointer(mic, 'pointerdown');
    dispatchPointer(mic, 'pointerup');
    mic.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    await pause(FRAME_MS * 2);
    root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_finish"]')!.click();
    await waitForCondition(() => onChange.mock.calls.length === 1);
    expect(startRecorderMock).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Toncoin');
  });

  it('moves keyboard focus to Stop and returns it to the search field when dictation ends', async () => {
    const onChange = jest.fn();
    callApiMock.mockResolvedValueOnce(true);
    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    await pause(FRAME_MS * 2);

    const microphone = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;
    microphone.focus();
    microphone.click();

    const getStopButton = () => root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_finish"]');
    await waitForCondition(() => document.activeElement === getStopButton());

    getStopButton()!.click();
    await waitForCondition(() => onChange.mock.calls.length === 1);
    await waitForCondition(() => document.activeElement === root.querySelector('input'));
  });

  it('drops a hold released before the recording controls mount in the open search', async () => {
    const onChange = jest.fn();
    callApiMock.mockResolvedValueOnce(true);
    TeactDOM.render(<Field isSearchOpen={false} onChange={onChange} />, root);
    await pause(FRAME_MS * 2);
    dispatchPointer(root.querySelector('button[aria-label="$agent_dictation_start"]')!, 'pointerdown');
    await waitForCondition(() => mockOpenSearch.mock.calls.length === 1);
    dispatchPointer(window, 'pointerup');

    TeactDOM.render(<Field isSearchOpen onChange={onChange} />, root);
    await pause(FRAME_MS * 2);
    expect(startRecorderMock).not.toHaveBeenCalled();
  });

  it('stands in for the input while recording and gives the input back with the focus', async () => {
    TeactDOM.render(<Harness />, root);
    await pause(FRAME_MS);

    const input = root.querySelector('input')!;
    expect(root.querySelector('button[aria-label="Search"]')).toBeNull();
    expect(input.classList.contains(HIDDEN_CLASS_NAME)).toBe(true);

    let isHiddenOnFocus: boolean | undefined;
    jest.spyOn(input, 'focus').mockImplementation(() => {
      isHiddenOnFocus = input.classList.contains(HIDDEN_CLASS_NAME);
    });
    root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_finish"]')!.click();
    await pause(FRAME_MS * 2);

    expect(isHiddenOnFocus).toBe(false);
  });

  it('keeps the recording cross through the recognition and cancels it on click', async () => {
    const onTranscript = jest.fn();
    // The transcription hangs, so the dictation stays in its recognizing phase
    callApiMock.mockImplementationOnce(() => new Promise(() => undefined));
    TeactDOM.render(<Harness onTranscript={onTranscript} />, root);
    const input = root.querySelector('input')!;
    await waitForCondition(() => Boolean(root.querySelector('button[aria-label="$agent_dictation_finish"]')));
    await pause(FRAME_MS);

    root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_finish"]')!.click();
    await waitForCondition(() => root.textContent!.includes('$agent_dictation_recognizing'));

    const cancel = root.querySelector<HTMLButtonElement>('button[aria-label="Cancel"]')!;
    expect(cancel.getAttribute('aria-hidden')).toBe('false');
    expect(cancel.disabled).toBe(false);

    cancel.click();
    await waitForCondition(() => !input.classList.contains(HIDDEN_CLASS_NAME));
    expect(onTranscript).not.toHaveBeenCalled();
  });
});

function dispatchPointer(target: EventTarget, type: string, clientX = 0) {
  const event = new MouseEvent(type, {
    bubbles: true, cancelable: true, button: 0, clientX,
  });
  target.dispatchEvent(Object.assign(event, { pointerId: 1, isPrimary: true }));
}
