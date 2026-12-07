import React, { useRef } from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { pause } from '../../../util/schedulers';
import { waitForCondition } from '../../../../tests/util/async';
import { callApi } from '../../../api';
import useSearchDictationRequest from './useSearchDictationRequest';

jest.mock('../../../api', () => ({ callApi: jest.fn() }));
const mockOpenSearch = jest.fn();
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => ({ openSearch: mockOpenSearch }),
}));
jest.mock('../../agent/helpers/dictationSupport', () => ({
  getIsAgentDictationSupported: () => true,
}));

// Teact renders state changes on the next frame, and the effects of that render may change the state for one more
const FRAME_MS = 60;

const callApiMock = jest.mocked(callApi);

let request: ReturnType<typeof useSearchDictationRequest>;

function Harness({ isSearchOpen }: { isSearchOpen: boolean }) {
  const fieldRef = useRef<HTMLDivElement>();
  request = useSearchDictationRequest(isSearchOpen, fieldRef);
  return (
    <div ref={fieldRef}>
      <button type="button" onPointerDown={request.startPress} />
    </div>
  );
}

describe('useSearchDictationRequest', () => {
  let root: HTMLDivElement;

  function renderHarness(isSearchOpen: boolean) {
    TeactDOM.render(<Harness isSearchOpen={isSearchOpen} />, root);
    return pause(FRAME_MS);
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    mockOpenSearch.mockReset();
    callApiMock.mockReset();
    callApiMock.mockResolvedValue(true);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('shows the microphone only after the consent to the Agent', async () => {
    callApiMock.mockResolvedValue(false);
    await renderHarness(false);
    expect(callApiMock).toHaveBeenCalledWith('getAgentV2Consent');
    expect(request.isAvailable).toBe(false);

    callApiMock.mockResolvedValue(true);
    await renderHarness(true);
    expect(request.isAvailable).toBe(true);
  });

  it('opens the closed search and keeps the request for the recording', async () => {
    await renderHarness(false);

    request.requestStart();
    await renderHarness(true);

    expect(mockOpenSearch).toHaveBeenCalledTimes(1);
    expect(request.isStartRequested).toBe(true);
  });

  it('drops a request that is left when the search closes', async () => {
    await renderHarness(true);
    request.requestStart();
    await pause(FRAME_MS);
    expect(request.isStartRequested).toBe(true);

    await renderHarness(false);

    expect(mockOpenSearch).not.toHaveBeenCalled();
    expect(request.isStartRequested).toBe(false);
  });

  it('follows a field that moves with the viewport during a hold', async () => {
    await renderHarness(true);

    const field = root.firstElementChild as HTMLDivElement;
    const microphone = root.querySelector<HTMLButtonElement>('button')!;
    let fieldLeft = 200;
    jest.spyOn(field, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(fieldLeft, 0, 300, 44));

    dispatchPointer(microphone, 'pointerdown', 478);
    await waitForCondition(() => Boolean(request.hold));
    // The follow loop of the search opening has ended, so only the viewport change can move the drag zones
    await pause(600);

    fieldLeft = 0;
    window.dispatchEvent(new Event('resize'));
    await pause(FRAME_MS * 2);

    dispatchPointer(window, 'pointermove', 250);
    await pause(FRAME_MS * 2);

    // The finger stays over the moved field, 28 px short of its microphone slot, and lands in no other zone
    expect(request.isOverCancel).toBe(false);
    expect(request.getDrag()).toBe(-28);
  });
});

function dispatchPointer(target: EventTarget, type: string, clientX = 0) {
  const event = new MouseEvent(type, {
    bubbles: true, cancelable: true, button: 0, clientX,
  });
  target.dispatchEvent(Object.assign(event, { pointerId: 1, isPrimary: true }));
}
