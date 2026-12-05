import React, { useLayoutEffect, useRef } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import Portal from './Portal';

let portals: HTMLDivElement;
let root: HTMLDivElement;

beforeEach(() => {
  portals = document.createElement('div');
  portals.id = 'portals';
  root = document.createElement('div');
  document.body.append(portals, root);
});

afterEach(() => {
  TeactDOM.render(undefined, root);
  portals.remove();
  root.remove();
});

// A child's layout effects run before its parent's, so the content must not wait for the portal's own effect
it('puts its content in the document before the content runs its layout effects', () => {
  const connectedStates: boolean[] = [];

  function Content() {
    const ref = useRef<HTMLDivElement>();
    useLayoutEffect(() => {
      connectedStates.push(ref.current!.isConnected);
    }, []);

    return <div ref={ref}>Amount</div>;
  }

  TeactDOM.render(<Portal><Content /></Portal>, root);

  expect(connectedStates).toEqual([true]);
});

it('takes its content out of the container when it unmounts', () => {
  TeactDOM.render(<Portal><div>Amount</div></Portal>, root);
  expect(portals.textContent).toBe('Amount');

  TeactDOM.render(undefined, root);

  expect(portals.childElementCount).toBe(0);
});
