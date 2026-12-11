import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { setPhase } from '../../lib/fasterdom/fasterdom';

import Input from './Input';

const MEASURED_HEIGHT = 63;
// Longer than the timeout that stands in for an animation frame
const NEXT_FRAME_MS = 50;

let root: HTMLDivElement;
let scrollHeight: number;

// Teact renders in the mutation phase
beforeEach(() => {
  setPhase('mutate');
  root = document.createElement('div');
  document.body.append(root);
  jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => scrollHeight);
});

afterEach(() => {
  TeactDOM.render(undefined, root);
  root.remove();
  setPhase('measure');
  jest.restoreAllMocks();
});

// A field in a `display: none` slide of `Transition` measures zero
it('keeps the stylesheet height of a multiline field that mounts where it measures zero', () => {
  scrollHeight = 0;

  renderComment('');

  expect(getComment().style.height).toBe('');
});

it('keeps the measured height of a multiline field whose value changes where it measures zero', () => {
  scrollHeight = MEASURED_HEIGHT;
  renderComment('Invoice 42');
  expect(getComment().style.height).toBe(`${MEASURED_HEIGHT}px`);

  scrollHeight = 0;
  renderComment('Invoice 43');

  expect(getComment().style.height).toBe(`${MEASURED_HEIGHT}px`);
});

it('measures a multiline field that mounts where it measures zero again once it is shown', async () => {
  let showField: ResizeObserverCallback | undefined;
  jest.spyOn(window, 'ResizeObserver').mockImplementation((callback) => {
    showField = callback;
    return { observe() {}, unobserve() {}, disconnect() {} };
  });
  scrollHeight = 0;
  renderComment('Invoice 42\nfor the October rent');

  scrollHeight = MEASURED_HEIGHT;
  showField!([{ contentRect: { width: 300 } } as ResizeObserverEntry], {} as ResizeObserver);
  // The field is measured in the next mutation pass
  await new Promise((resolve) => {
    setTimeout(resolve, NEXT_FRAME_MS);
  });
  setPhase('mutate');

  expect(getComment().style.height).toBe(`${MEASURED_HEIGHT}px`);
});

function renderComment(value: string) {
  TeactDOM.render(
    <Input isMultiline value={value} placeholder="Optional" testId="comment" onInput={() => undefined} />,
    root,
  );
}

function getComment() {
  return root.querySelector<HTMLTextAreaElement>('[data-testid="comment"]')!;
}
