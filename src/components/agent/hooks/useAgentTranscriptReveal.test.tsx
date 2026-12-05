import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import useAgentTranscriptReveal, {
  TRANSCRIPT_CHARACTER_SETTLE_MS,
  TRANSCRIPT_REVEAL_MAX_MS,
} from './useAgentTranscriptReveal';

let mockIsReducedMotion = false;
jest.mock('../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => mockIsReducedMotion }));
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getGlobal: () => ({ settings: { animationLevel: 2 } }),
}));

// Fake timers run `requestAnimationFrame` every 16 ms of the fake clock that `performance.now` reads
const FRAME_MS = 16;

let result: ReturnType<typeof useAgentTranscriptReveal>;

function Harness({ onInput }: { onInput: (value: string) => void }) {
  result = useAgentTranscriptReveal({ inputValue: 'Draft ', onInput });
  return undefined;
}

describe('useAgentTranscriptReveal', () => {
  let root: HTMLDivElement;
  let onInput: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.appendChild(root);
    onInput = jest.fn();
    TeactDOM.render(<Harness onInput={onInput} />, root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    mockIsReducedMotion = false;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('writes a transcript after the draft a character at a time', () => {
    result.revealTranscript(' Hi,  you ');
    expect(onInput.mock.calls).toEqual([['Draft H']]);

    jest.advanceTimersByTime(TRANSCRIPT_REVEAL_MAX_MS);
    expect(onInput).toHaveBeenLastCalledWith('Draft Hi,  you');
    const values = onInput.mock.calls.map(([value]: [string]) => value);
    // Each frame adds what is due, never taking a character back
    values.slice(1).forEach((value, index) => {
      expect(value.startsWith(values[index].trimEnd())).toBe(true);
      expect(value.length).toBeGreaterThan(values[index].length);
    });
    const callCount = onInput.mock.calls.length;
    jest.advanceTimersByTime(TRANSCRIPT_CHARACTER_SETTLE_MS);
    expect(onInput).toHaveBeenCalledTimes(callCount);
  });

  it('brings the characters of a long transcript closer together, to take no longer than a reveal may', () => {
    const text = Array.from({ length: 80 }, (_, index) => `word${index}`).join(' ');
    result.revealTranscript(text);

    jest.advanceTimersByTime(TRANSCRIPT_REVEAL_MAX_MS - 2 * FRAME_MS);
    expect(onInput).not.toHaveBeenLastCalledWith(`Draft ${text}`);
    jest.advanceTimersByTime(2 * FRAME_MS);
    expect(onInput).toHaveBeenLastCalledWith(`Draft ${text}`);
    // It came in over several frames rather than at once
    expect(onInput.mock.calls.length).toBeGreaterThan(5);
  });

  it('writes the rest at once when the user types or sends while the characters come in', () => {
    result.revealTranscript('one two three');

    expect(result.finishReveal()).toBe('Draft one two three');
    expect(onInput).toHaveBeenLastCalledWith('Draft one two three');
    jest.advanceTimersByTime(TRANSCRIPT_REVEAL_MAX_MS + TRANSCRIPT_CHARACTER_SETTLE_MS);
    expect(onInput).toHaveBeenCalledTimes(2);
    // Once every character is in, typing and sending go on as usual
    expect(result.finishReveal()).toBeUndefined();
  });

  it('puts the whole transcript in at once where motion is reduced', () => {
    mockIsReducedMotion = true;
    TeactDOM.render(<Harness onInput={onInput} />, root);

    result.revealTranscript('one two three');
    expect(onInput.mock.calls).toEqual([['Draft one two three']]);
    expect(result.finishReveal()).toBeUndefined();
  });
});
