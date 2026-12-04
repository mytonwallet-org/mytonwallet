import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { pause } from '../../../util/schedulers';

import ChangePasscodeFlow, { ChangePasscodeSlide } from './ChangePasscodeFlow';

const mockChangePasscode = jest.fn();
const mockPendingWaits: Array<() => void> = [];

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => ({
    changePasscode: mockChangePasscode,
    setIsPinAccepted: jest.fn(),
    clearIsPinAccepted: jest.fn(),
  }),
}));

jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));

jest.mock('../../../util/biometrics', () => ({
  ...jest.requireActual('../../../util/biometrics'),
  getDoesUsePinPad: () => true,
}));

jest.mock('../../../util/haptics', () => ({
  vibrateOnSuccess: () => Promise.resolve(),
}));

jest.mock('../../../util/schedulers', () => {
  const actual = jest.requireActual('../../../util/schedulers');
  return {
    ...actual,
    pause: (ms: number) => (
      ms === 500 || ms === 1500 ? new Promise<void>((resolve) => mockPendingWaits.push(resolve)) : actual.pause(ms)
    ),
  };
});

jest.mock('../../ui/AnimatedIconWithPreview', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../../ui/PinPad', () => ({
  __esModule: true,
  default: ({ onSubmit }: { onSubmit: (value: string) => void }) => {
    const teact = jest.requireActual('../../../lib/teact/teact');
    return teact.createElement('button', {
      type: 'button',
      className: 'test-pin-submit',
      onClick: () => onSubmit('111111'),
    }, 'Submit artificial sample');
  },
}));

describe('ChangePasscodeFlow presentation lifetime', () => {
  let root: HTMLDivElement;
  const onSlideChange = jest.fn();
  const onComplete = jest.fn();
  const onCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockPendingWaits.length = 0;
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    mockPendingWaits.splice(0).forEach((resolve) => resolve());
  });

  function renderSlide(currentSlide: ChangePasscodeSlide, isActive = true) {
    TeactDOM.render(
      <ChangePasscodeFlow
        isActive={isActive}
        isSlideActive={isActive}
        currentSlide={currentSlide}
        onSlideChange={onSlideChange}
        onComplete={onComplete}
        onCancel={onCancel}
      />,
      root,
    );
  }

  async function waitFor(condition: () => boolean) {
    for (let attempt = 0; attempt < 80 && !condition(); attempt++) {
      await pause(25);
    }
    expect(condition()).toBe(true);
  }

  async function submitSample() {
    root.querySelector<HTMLButtonElement>('.test-pin-submit')!.click();
    await waitFor(() => mockPendingWaits.length === 1);
  }

  async function advanceToConfirm() {
    renderSlide(ChangePasscodeSlide.CreateNewPin);
    await submitSample();
    mockPendingWaits.shift()!();
    await waitFor(() => onSlideChange.mock.calls.length === 1);
    expect(onSlideChange).toHaveBeenCalledWith(ChangePasscodeSlide.ConfirmNewPin);
    renderSlide(ChangePasscodeSlide.ConfirmNewPin);
  }

  it('does not navigate on a delayed presentation after cancellation', async () => {
    renderSlide(ChangePasscodeSlide.CreateNewPin);
    await submitSample();
    [...root.querySelectorAll('button')].find((button) => button.textContent === 'Back')!.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    mockPendingWaits.shift()!();
    await pause(50);
    expect(onSlideChange).not.toHaveBeenCalled();
    expect(mockChangePasscode).not.toHaveBeenCalled();
  });

  it('keeps the normal presentation transition and ignores an inactive confirmation delay', async () => {
    await advanceToConfirm();
    await submitSample();
    renderSlide(ChangePasscodeSlide.ConfirmNewPin, false);
    mockPendingWaits.shift()!();
    await pause(50);
    expect(mockChangePasscode).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('does not apply an already completed mock action to an inactive view', async () => {
    await advanceToConfirm();
    await submitSample();
    mockPendingWaits.shift()!();
    await waitFor(() => mockChangePasscode.mock.calls.length === 1);
    const { onSuccess } = mockChangePasscode.mock.calls[0][0];
    renderSlide(ChangePasscodeSlide.ConfirmNewPin, false);
    await pause(25);
    onSuccess();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('keeps the normal completed mock action on the still active view', async () => {
    await advanceToConfirm();
    await submitSample();
    mockPendingWaits.shift()!();
    await waitFor(() => mockChangePasscode.mock.calls.length === 1);
    mockChangePasscode.mock.calls[0][0].onSuccess();
    mockChangePasscode.mock.calls[0][0].onSuccess();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
