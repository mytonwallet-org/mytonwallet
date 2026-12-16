import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { pause } from '../../util/schedulers';

import useHistoryBack from '../../hooks/useHistoryBack';

import Modal from './Modal';

jest.mock('../../config', () => ({ ...jest.requireActual('../../config'), IS_TELEGRAM_APP: true }));
jest.mock('../../util/telegram', () => ({
  ...jest.requireActual('../../util/telegram'),
  getTelegramApp: () => ({ BackButton: mockBackButton }),
  disableTelegramMiniAppSwipeToClose: jest.fn(),
  enableTelegramMiniAppSwipeToClose: jest.fn(),
}));
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));

// Enough for a render, the history operations it defers, a traversal and the debounced Telegram button
const SETTLE_MS = 500;
const TRAVERSAL_MS = 100;

let mockTelegramBack: NoneToVoidFunction | undefined;
const mockBackButton = {
  show: jest.fn(),
  hide: jest.fn(),
  onClick: (handler: NoneToVoidFunction) => {
    mockTelegramBack = handler;
  },
  offClick: () => {
    mockTelegramBack = undefined;
  },
};

const onClose = jest.fn();
const onScreenBack = jest.fn();

/** A screen with a Back record of its own under the modal */
function Host({ isOpen, noClose }: { isOpen?: boolean; noClose?: boolean }) {
  useHistoryBack({ isActive: true, onBack: onScreenBack });

  return (
    <Modal isOpen={isOpen} noClose={noClose} title="Title" hasCloseButton onClose={onClose}>
      Body
    </Modal>
  );
}

describe('Modal held open', () => {
  let root: HTMLDivElement;
  let portals: HTMLDivElement;
  let states: unknown[];
  let position: number;

  function goBack() {
    setTimeout(() => {
      position -= 1;
      window.dispatchEvent(new PopStateEvent('popstate', { state: states[position] }));
    }, TRAVERSAL_MS);
  }

  beforeAll(() => {
    states = [window.history.state];
    position = 0;
    jest.spyOn(window.history, 'go').mockImplementation((delta) => {
      setTimeout(() => {
        position += delta!;
        window.dispatchEvent(new PopStateEvent('popstate', { state: states[position] }));
      }, TRAVERSAL_MS);
    });
    jest.spyOn(window.history, 'pushState').mockImplementation((state) => {
      states = [...states.slice(0, ++position), state];
    });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    portals = document.createElement('div');
    portals.id = 'portals';
    root = document.createElement('div');
    document.body.append(portals, root);
    TeactDOM.render(<Host />, root);
    await pause(SETTLE_MS);
    TeactDOM.render(<Host isOpen noClose />, root);
    await pause(SETTLE_MS);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await pause(SETTLE_MS);
    root.remove();
    portals.remove();
  });

  it('closes on the browser Back that comes after the hold ends', async () => {
    goBack();
    await pause(SETTLE_MS);

    expect(onClose).not.toHaveBeenCalled();

    TeactDOM.render(<Host isOpen />, root);
    await pause(SETTLE_MS);
    goBack();
    await pause(SETTLE_MS);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onScreenBack).not.toHaveBeenCalled();
  });

  it('closes on the Telegram Back that comes after the hold ends', async () => {
    mockTelegramBack!();
    await pause(SETTLE_MS);

    expect(onClose).not.toHaveBeenCalled();

    TeactDOM.render(<Host isOpen />, root);
    await pause(SETTLE_MS);
    mockTelegramBack!();
    await pause(SETTLE_MS);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onScreenBack).not.toHaveBeenCalled();
  });

  it('shows the cross only once the hold ends', async () => {
    expect(portals.querySelector('[role="dialog"]')).not.toBeNull();
    expect(portals.querySelector('[aria-label="Close"]')).toBeNull();

    TeactDOM.render(<Host isOpen />, root);
    await pause(SETTLE_MS);

    expect(portals.querySelector('[aria-label="Close"]')).not.toBeNull();
  });
});
