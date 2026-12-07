import React, { useRef } from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { DictationRecorder, DictationRecording } from '../../agent/helpers/dictationRecorder';

import { pause } from '../../../util/schedulers';
import { waitForCondition } from '../../../../tests/util/async';
import { callApi } from '../../../api';
import { startDictationRecorder } from '../../agent/helpers/dictationRecorder';
import useSearchDictation from './useSearchDictation';

jest.mock('../../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => ({ showToast: jest.fn() }),
}));
jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
jest.mock('../../agent/helpers/dictationRecorder', () => ({
  DICTATION_MAX_DURATION_MS: 60_000,
  DICTATION_MIN_DURATION_MS: 0,
  startDictationRecorder: jest.fn(),
}));

// Teact renders state changes on the next frame, and the effects of that render may change the state for one more
const FRAME_MS = 60;
const RECORDING: DictationRecording = { audio: 'GkXfow==', format: 'webm', hasSpeech: true };
const TRANSCRIPT = 'Toncoin';

const callApiMock = jest.mocked(callApi);
const startRecorderMock = jest.mocked(startDictationRecorder);

let searchDictation: ReturnType<typeof useSearchDictation>;

function Harness({ onStart, onTranscript }: { onStart: NoneToVoidFunction; onTranscript: (text: string) => void }) {
  const inputRef = useRef<HTMLInputElement>();
  searchDictation = useSearchDictation({
    isStartRequested: true, inputRef, onStart, onTranscript,
  });

  return <input ref={inputRef} />;
}

describe('useSearchDictation', () => {
  let root: HTMLDivElement;
  let onStart: jest.Mock;
  let onTranscript: jest.Mock;
  let recorder: { stop: jest.Mock; cancel: jest.Mock; pause: jest.Mock; resume: jest.Mock };
  let resolveTranscription: NoneToVoidFunction;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    onStart = jest.fn();
    onTranscript = jest.fn();
    recorder = {
      stop: jest.fn(() => Promise.resolve(RECORDING)), cancel: jest.fn(), pause: jest.fn(), resume: jest.fn(),
    };
    startRecorderMock.mockReset();
    startRecorderMock.mockResolvedValue(recorder as DictationRecorder);
    callApiMock.mockReset();
    callApiMock.mockImplementation(() => new Promise((resolve) => {
      resolveTranscription = () => resolve({
        ok: true, value: { protocolVersion: 4, outcome: 'transcribed', text: TRANSCRIPT },
      });
    }));
    TeactDOM.render(<Harness onStart={onStart} onTranscript={onTranscript} />, root);
    return waitForCondition(() => searchDictation.dictation.phase === 'recording');
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('records on request and puts the transcript into the field as the query', async () => {
    expect(onStart).toHaveBeenCalledTimes(1);

    searchDictation.dictation.finish();
    await waitForCondition(() => callApiMock.mock.calls.length > 0);
    expect(callApiMock).toHaveBeenCalledWith('transcribeAgentV2Audio', {
      audio: RECORDING.audio, format: RECORDING.format, lang: 'en',
    });
    resolveTranscription();
    await waitForCondition(() => document.activeElement === root.querySelector('input'));

    expect(onTranscript).toHaveBeenCalledWith(TRANSCRIPT);
  });

  it('stops the recording on unmount', async () => {
    TeactDOM.render(undefined, root);
    await pause(FRAME_MS);

    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(callApiMock).not.toHaveBeenCalled();
  });

  it('drops a transcript that comes after unmount', async () => {
    searchDictation.dictation.finish();
    await waitForCondition(() => searchDictation.dictation.phase === 'recognizing');

    TeactDOM.render(undefined, root);
    resolveTranscription();
    await pause(FRAME_MS);

    expect(onTranscript).not.toHaveBeenCalled();
  });
});
