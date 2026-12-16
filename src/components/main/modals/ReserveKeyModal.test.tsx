import type { ElementRef, TeactNode } from '../../../lib/teact/teact';
import React, { useEffect, useRef } from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { ReserveKeyPublicationState } from '../../../global/types';

import { pause } from '../../../util/schedulers';

import ReserveKeyModal from './ReserveKeyModal';

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => new Proxy({}, { get: () => jest.fn() }),
  withGlobal: () => (Component: unknown) => Component,
}));
jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));
jest.mock('../../ui/Modal', () => ({ __esModule: true, default: (props: object) => mockModal(props) }));
jest.mock('../../ui/Transition', () => ({
  __esModule: true,
  default: (props: TransitionProps) => mockTransition(props),
}));

const SCROLLER_CLASS = 'dialog-scroller';
const TALLEST_SLIDE_HEIGHT = 900;
const ROOMY_DIALOG_HEIGHT = 1000;
const LOW_DIALOG_HEIGHT = 600;
// Enough for a render and the reflow it requests
const SETTLE_MS = 600;

const mockModal = ({ children }: { children?: TeactNode }) => <div className={SCROLLER_CLASS}>{children}</div>;

type TransitionProps = {
  ref?: ElementRef<HTMLDivElement>;
  activeKey: number;
  onStart?: NoneToVoidFunction;
};

/** Starts a transition on each new key with its two slides in place */
function mockTransition({ ref, activeKey, onStart }: TransitionProps) {
  return <TransitionStandIn containerRef={ref} activeKey={activeKey} onStart={onStart} />;
}

function TransitionStandIn({ containerRef, activeKey, onStart }: {
  containerRef?: ElementRef<HTMLDivElement>; activeKey: number; onStart?: NoneToVoidFunction;
}) {
  const prevKeyRef = useRef(activeKey);

  useEffect(() => {
    if (prevKeyRef.current === activeKey) return;

    prevKeyRef.current = activeKey;
    onStart?.();
  }, [activeKey, onStart]);

  return (
    <div ref={containerRef} className="Transition">
      <div className="Transition_slide-from" />
      <div className="Transition_slide-to" />
    </div>
  );
}

const ReserveKeyModalWithState = ReserveKeyModal as unknown as (
  props: Record<string, unknown>,
) => ReturnType<typeof ReserveKeyModal>;

describe('ReserveKeyModal on a low screen', () => {
  let root: HTMLDivElement;
  let dialogHeight: number;
  let restoreLayout: NoneToVoidFunction;
  let resizeObservers: Map<Element, Set<NoneToVoidFunction>>;
  const OriginalResizeObserver = window.ResizeObserver;

  beforeEach(() => {
    resizeObservers = new Map();
    window.ResizeObserver = class {
      private elements = new Set<Element>();

      constructor(private callback: NoneToVoidFunction) {}

      observe(element: Element) {
        this.elements.add(element);
        if (!resizeObservers.has(element)) resizeObservers.set(element, new Set());
        resizeObservers.get(element)!.add(this.callback);
      }

      unobserve(element: Element) {
        this.elements.delete(element);
        resizeObservers.get(element)?.delete(this.callback);
      }

      disconnect() {
        this.elements.forEach((element) => this.unobserve(element));
      }
    } as unknown as typeof OriginalResizeObserver;
    root = document.createElement('div');
    document.body.appendChild(root);
    restoreLayout = stubLayout(() => dialogHeight);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await pause(SETTLE_MS);
    root.remove();
    restoreLayout();
    window.ResizeObserver = OriginalResizeObserver;
  });

  it('keeps the height it pins for a transition within the room of the dialog', async () => {
    dialogHeight = LOW_DIALOG_HEIGHT;

    await openAndMoveToPassword();

    expect(getTransition().style.minHeight).toBe(`${LOW_DIALOG_HEIGHT}px`);
  });

  it('lowers the pinned height when the dialog loses room', async () => {
    dialogHeight = ROOMY_DIALOG_HEIGHT;
    await openAndMoveToPassword();
    expect(getTransition().style.minHeight).toBe(`${TALLEST_SLIDE_HEIGHT}px`);

    dialogHeight = LOW_DIALOG_HEIGHT;
    resizeDialog();
    await pause(SETTLE_MS);

    expect(getTransition().style.minHeight).toBe(`${LOW_DIALOG_HEIGHT}px`);
  });

  it('pins no height after it closes on a resize just before', async () => {
    dialogHeight = ROOMY_DIALOG_HEIGHT;
    await openAndMoveToPassword();

    resizeDialog();
    TeactDOM.render(<ReserveKeyModalWithState />, root);
    await pause(SETTLE_MS);

    expect(getTransition().style.minHeight).toBe('');
  });

  function resizeDialog() {
    const callbacks = resizeObservers.get(root.querySelector(`.${SCROLLER_CLASS}`)!);
    expect(callbacks?.size).toBeGreaterThan(0);
    callbacks!.forEach((callback) => callback());
  }

  async function openAndMoveToPassword() {
    renderModal(ReserveKeyPublicationState.Initial);
    await pause(SETTLE_MS);
    renderModal(ReserveKeyPublicationState.Password);
    await pause(SETTLE_MS);
  }

  function renderModal(state: ReserveKeyPublicationState) {
    TeactDOM.render(<ReserveKeyModalWithState flow={{ accountId: '0-ton-mainnet', state }} />, root);
  }

  function getTransition() {
    return root.querySelector<HTMLDivElement>('.Transition')!;
  }
});

/** The dialog scrolls whatever its pinned transition takes beyond its room */
function stubLayout(getDialogHeight: () => number) {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
  const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
  const scrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!;

  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('Transition_slide-to') ? TALLEST_SLIDE_HEIGHT : 0;
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return this.classList.contains(SCROLLER_CLASS) ? getDialogHeight() : 0;
    },
  });
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      if (!this.classList.contains(SCROLLER_CLASS)) return 0;

      const pinnedHeight = parseFloat((this.firstElementChild as HTMLElement).style.minHeight) || 0;
      return Math.max(getDialogHeight(), pinnedHeight);
    },
  });

  return () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
    Object.defineProperty(Element.prototype, 'clientHeight', clientHeight);
    Object.defineProperty(Element.prototype, 'scrollHeight', scrollHeight);
  };
}
