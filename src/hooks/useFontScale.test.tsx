import type { TeactNode } from '../lib/teact/teact';
import React, { useLayoutEffect, useRef } from '../lib/teact/teact';
import TeactDOM from '../lib/teact/teact-dom';

import useFontScale from './useFontScale';

const AMOUNT_WIDTH_PX = 100;
const FULL_SCALE_TEXT_WIDTH_PX = 200;

let root: HTMLDivElement;

function Amount() {
  const amountRef = useRef<HTMLDivElement>();
  const { updateFontScale } = useFontScale(amountRef);

  useLayoutEffect(updateFontScale, [updateFontScale]);

  return <div ref={amountRef} data-amount>123 456 789</div>;
}

// Shows its content in its own layout effect, as `Transition` shows a slide
function RevealingSlide({ children }: { children: TeactNode }) {
  const slideRef = useRef<HTMLDivElement>();

  useLayoutEffect(() => {
    slideRef.current!.classList.remove('hidden');
  }, []);

  return <div ref={slideRef} className="hidden">{children}</div>;
}

beforeEach(() => {
  jest.useFakeTimers();
  // jsdom has no layout: text inside `.hidden` is not rendered, and the text is twice as wide as its box at full size
  jest.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function getOffsetParent(
    this: HTMLElement,
  ) {
    // eslint-disable-next-line no-null/no-null
    return this.closest('.hidden') ? null : document.body;
  });
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(AMOUNT_WIDTH_PX);
  jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function getScrollWidth(
    this: HTMLElement,
  ) {
    return FULL_SCALE_TEXT_WIDTH_PX * Number(this.style.getPropertyValue('--font-size-scale') || 1);
  });
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(async () => {
  TeactDOM.render(undefined, root);
  await jest.advanceTimersByTimeAsync(50);
  root.remove();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('fits the text that an ancestor shows in its own layout effect of the same render', async () => {
  TeactDOM.render(<RevealingSlide><Amount /></RevealingSlide>, root);
  await jest.advanceTimersByTimeAsync(50);

  expect(root.querySelector<HTMLElement>('[data-amount]')!.style.getPropertyValue('--font-size-scale')).toBe('0.5');
});
