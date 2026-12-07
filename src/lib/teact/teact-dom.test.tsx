import type { TeactNode } from './teact';

import { pause } from '../../util/schedulers';
import React, { memo, useRef, useState } from './teact';
import TeactDOM from './teact-dom';

const RENDER_WAIT_MS = 50;

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  TeactDOM.render(undefined, root);
  root.remove();
});

describe('controlled inputs', () => {
  it('keeps following the value in one mount of reused JSX while the other composes text', async () => {
    let setValue!: (value: string) => void;

    function TwoMounts() {
      const [value, set] = useState('a');
      setValue = set;
      const input = <input value={value} onInput={() => undefined} />;

      return <div>{input}{input}</div>;
    }

    TeactDOM.render(<TwoMounts />, root);
    const [first, second] = Array.from(root.querySelectorAll('input'));

    second.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    setValue('b');
    await pause(RENDER_WAIT_MS);

    expect(first.value).toBe('b');
    expect(second.value).toBe('a');
  });
});

describe('reused JSX', () => {
  it('keeps its own props in one mount of reused component JSX after the other mount gets new ones', async () => {
    function Label({ text }: { text: string }) {
      return <span>{text}</span>;
    }

    const reused = <Label text="a" />;
    let setFirst!: (first: TeactNode) => void;

    function TwoMounts() {
      const [first, set] = useState<TeactNode>(reused);
      setFirst = set;

      return <div>{first}{reused}</div>;
    }

    TeactDOM.render(<TwoMounts />, root);
    expect(root.textContent).toBe('aa');

    setFirst(<Label text="b" />);
    await pause(RENDER_WAIT_MS);

    expect(root.textContent).toBe('ba');
  });
});

describe('fast lists', () => {
  it('moves a memo item whose props stay the same when the list reorders', async () => {
    const Item = memo(({ label }: { label: string }) => <span>{label}</span>);
    let setIds!: (ids: string[]) => void;

    function List() {
      const [ids, set] = useState(['a', 'b', 'c']);
      setIds = set;

      return <div teactFastList>{ids.map((id) => <Item key={id} label={id} />)}</div>;
    }

    TeactDOM.render(<List />, root);
    setIds(['c', 'a', 'b']);
    await pause(RENDER_WAIT_MS);
    expect(root.textContent).toBe('cab');

    setIds(['b', 'c', 'a']);
    await pause(RENDER_WAIT_MS);
    expect(root.textContent).toBe('bca');
  });
});

describe('refs', () => {
  it('notifies a ref only when it gets another element, not on each update of its element', async () => {
    const handleRefChange = jest.fn();
    let setText!: (text: string) => void;

    function Probe() {
      const [text, set] = useState('a');
      setText = set;
      const ref = useRef<HTMLDivElement>();
      ref.onChange = handleRefChange;

      return <div ref={ref} data-probe>{text}</div>;
    }

    TeactDOM.render(<Probe />, root);
    setText('b');
    await pause(RENDER_WAIT_MS);

    expect(root.textContent).toBe('b');
    expect(handleRefChange).toHaveBeenCalledTimes(1);
  });
});
