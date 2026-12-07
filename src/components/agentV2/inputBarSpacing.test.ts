import { animateShift } from '../../util/layoutChangeAnimation';
import { updateAgentV2InputBarSpacing } from './inputBarSpacing';

jest.mock('../../lib/fasterdom/fasterdom', () => ({
  requestMeasure: (callback: NoneToVoidFunction) => callback(),
  requestMutation: (callback: NoneToVoidFunction) => callback(),
  requestForcedReflow: (callback: () => NoneToVoidFunction | undefined) => callback()?.(),
}));
jest.mock('../../util/layoutChangeAnimation', () => ({ animateShift: jest.fn() }));

describe('Agent V2 input bar spacing', () => {
  let frameCallback: FrameRequestCallback | undefined;

  beforeEach(() => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frameCallback = callback;
      return 1;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(animateShift).mockClear();
    frameCallback = undefined;
  });

  it('keeps a bottom-pinned conversation visible without smooth layout corrections', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    const scrollTo = jest.fn(({ top }: ScrollToOptions) => {
      element.scrollTop = top ?? element.scrollTop;
    });
    Object.defineProperty(element, 'scrollTo', { configurable: true, value: scrollTo });
    document.body.appendChild(element);

    updateAgentV2InputBarSpacing(element, 132, true);
    frameCallback?.(0);
    element.remove();

    expect(element.style.getPropertyValue('--agent-input-bar-height')).toBe('132px');
    expect(element.scrollTop).toBe(200);
    expect(scrollTo).toHaveBeenNthCalledWith(1, { top: 200, behavior: 'instant' });
    expect(scrollTo).toHaveBeenNthCalledWith(2, { top: 200, behavior: 'instant' });
  });

  it('keeps the end where the rows are laid out while a rising message reaches past it', () => {
    // The rows end at 260, and a message rising in is drawn 120 lower for a moment
    const element = createScrollElement({ scrollHeight: 380, clientHeight: 100, scrollTop: 160 });
    const row = document.createElement('div');
    Object.defineProperties(row, {
      offsetTop: { configurable: true, value: 0 },
      offsetHeight: { configurable: true, value: 260 },
    });
    element.appendChild(row);

    updateAgentV2InputBarSpacing(element, 64, true);

    expect(element.scrollTop).toBe(160);
  });

  it('keeps the space a pinned question holds for its answer in sight', () => {
    // The rows end at 260, and the space under the pinned question, laid out over them, takes the list to 400
    const element = createScrollElement({ scrollHeight: 400, clientHeight: 100, scrollTop: 300 });
    const reserve = document.createElement('div');
    reserve.setAttribute('data-agent-live-tail-reserve', '');
    Object.defineProperties(reserve, {
      offsetParent: { configurable: true, value: element },
      offsetTop: { configurable: true, value: 100 },
      offsetHeight: { configurable: true, value: 300 },
    });
    const turn = createRow({ offsetTop: 0, offsetHeight: 260 });
    turn.appendChild(reserve);
    element.appendChild(turn);

    updateAgentV2InputBarSpacing(element, 64, true);

    expect(element.scrollTop).toBe(300);
  });

  it('glides the rows in sight down after files leave the field, instead of their jumping there', () => {
    // The rows end at 260 under a field 64 px shorter than it was, so the list moves 40 px up its scroll
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    const inSight = createRow({ offsetTop: 200, offsetHeight: 60 });
    const outOfSight = createRow({ offsetTop: 0, offsetHeight: 60 });
    element.append(outOfSight, inSight);
    jest.spyOn(element, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 100 } as DOMRect);
    jest.spyOn(inSight, 'getBoundingClientRect').mockReturnValue({ top: 40, bottom: 100 } as DOMRect);
    jest.spyOn(outOfSight, 'getBoundingClientRect').mockReturnValue({ top: -160, bottom: -100 } as DOMRect);

    updateAgentV2InputBarSpacing(element, 64, true, element, undefined, true);

    expect(element.scrollTop).toBe(160);
    expect(animateShift).toHaveBeenCalledTimes(1);
    expect(animateShift).toHaveBeenCalledWith(inSight, 0, -40, expect.any(Number));
  });

  it('does not glide the rows as the field changes for typing', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    element.append(createRow({ offsetTop: 200, offsetHeight: 60 }));

    updateAgentV2InputBarSpacing(element, 64, true);

    expect(animateShift).not.toHaveBeenCalled();
  });

  it('does not move a conversation that the user scrolled up', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 80 });

    updateAgentV2InputBarSpacing(element, 132, false);

    expect(element.scrollTop).toBe(80);
  });

  it('shares the input height with sibling overlays through the layout container', () => {
    const layout = document.createElement('div');
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 80 });
    layout.appendChild(element);

    updateAgentV2InputBarSpacing(element, 132, false, layout);

    expect(layout.style.getPropertyValue('--agent-input-bar-height')).toBe('132px');
  });

  it('does not infer bottom state from a large input height increase', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 150 });

    updateAgentV2InputBarSpacing(element, 120, false);

    expect(element.scrollTop).toBe(150);
  });

  it('does not re-snap after the user scrolls up before the next frame', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    document.body.appendChild(element);
    updateAgentV2InputBarSpacing(element, 132, true);
    element.scrollTop = 120;

    frameCallback?.(0);

    expect(element.scrollTop).toBe(120);
    element.remove();
  });

  it('does not mutate a detached conversation on the next frame', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    updateAgentV2InputBarSpacing(element, 132, true);
    element.scrollTop = 120;

    frameCallback?.(0);

    expect(element.scrollTop).toBe(120);
  });

  it('rechecks scroll ownership before applying a queued bottom snap', () => {
    const element = createScrollElement({ scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
    let canStickToBottom = true;

    updateAgentV2InputBarSpacing(element, 132, () => canStickToBottom);
    canStickToBottom = false;
    element.scrollTop = 120;

    frameCallback?.(0);

    expect(element.scrollTop).toBe(120);
  });
});

function createRow({ offsetTop, offsetHeight }: { offsetTop: number; offsetHeight: number }) {
  const row = document.createElement('div');
  Object.defineProperties(row, {
    offsetTop: { configurable: true, value: offsetTop },
    offsetHeight: { configurable: true, value: offsetHeight },
  });
  return row;
}

function createScrollElement({
  scrollHeight, clientHeight, scrollTop,
}: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  const element = document.createElement('div');
  Object.defineProperties(element, {
    scrollHeight: { configurable: true, value: scrollHeight },
    clientHeight: { configurable: true, value: clientHeight },
    scrollTo: {
      configurable: true,
      value: ({ top }: ScrollToOptions) => {
        element.scrollTop = top ?? element.scrollTop;
      },
    },
  });
  element.scrollTop = scrollTop;
  return element;
}
