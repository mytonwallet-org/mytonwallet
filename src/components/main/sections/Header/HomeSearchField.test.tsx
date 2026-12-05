import React, { useRef, useState } from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { SearchAutocomplete } from '../../../search/types';

import { pause } from '../../../../util/schedulers';

import HomeSearchField from './HomeSearchField';

jest.mock('../../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
let mockIsDictationAvailable = false;

jest.mock('../../../search/hooks/useSearchDictationRequest', () => ({
  __esModule: true,
  default: () => ({
    isAvailable: mockIsDictationAvailable,
    isStartRequested: false,
    requestStart: jest.fn(),
    clearStartRequest: jest.fn(),
  }),
}));
// Class names are their own keys, so that the test finds the completion by them
jest.mock('./HomeSearchField.module.scss', () => new Proxy({}, {
  get: (target, key) => {
    if (key === '__esModule') return false;
    return key;
  },
}));

// Teact renders state changes on the next frame
const FRAME_MS = 60;
// The completion that the results found for `to`: the best match `Toncoin`
const AUTOCOMPLETE: SearchAutocomplete = { query: 'to', rest: 'ncoin', label: 'Open Token' };

function Harness({
  initialValue = '',
  selectedResultId,
  isClosed,
  isCollapsed,
}: { initialValue?: string; selectedResultId?: string; isClosed?: boolean; isCollapsed?: boolean }) {
  const inputRef = useRef<HTMLInputElement>();
  const [value, setValue] = useState(initialValue);

  return (
    <HomeSearchField
      inputRef={inputRef}
      placeholder="Search"
      value={value}
      autocomplete={AUTOCOMPLETE}
      resultsId="results"
      selectedResultId={selectedResultId}
      isSearchOpen={!isClosed}
      isCollapsed={isCollapsed}
      onChange={setValue}
      onFocus={jest.fn()}
    />
  );
}

describe('HomeSearchField combobox', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    mockIsDictationAvailable = false;
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('keeps the microphone of the field folded into a circle out of reach', async () => {
    mockIsDictationAvailable = true;
    TeactDOM.render(<Harness isClosed />, root);
    await pause(FRAME_MS);
    const microphone = root.querySelector<HTMLButtonElement>('button[aria-label="$agent_dictation_start"]')!;

    expect(microphone.tabIndex).toBe(0);

    TeactDOM.render(<Harness isClosed isCollapsed />, root);
    await pause(FRAME_MS);

    expect(microphone.tabIndex).toBe(-1);
    expect(microphone.getAttribute('aria-hidden')).toBe('true');
  });

  it('points at the open list of results and the row selected in it', async () => {
    TeactDOM.render(<Harness selectedResultId="results-2" />, root);
    await pause(FRAME_MS);
    const input = root.querySelector('input')!;

    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe('results');
    expect(input.getAttribute('aria-activedescendant')).toBe('results-2');

    TeactDOM.render(<Harness isClosed />, root);
    await pause(FRAME_MS);

    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-controls')).toBe(false);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });
});

describe('HomeSearchField autocomplete', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('draws the rest of the best match after the typed text, and follows further typing at once', async () => {
    TeactDOM.render(<Harness />, root);
    await pause(FRAME_MS);

    await type('to');
    expect(getAutocompleteText()).toEqual({ typed: 'to', tail: 'ncoin — Open Token' });

    // The results are still those of `to`, and the typed `c` continues their best match
    await type('tonc');
    expect(getAutocompleteText()).toEqual({ typed: 'tonc', tail: 'oin — Open Token' });

    await type('tonx');
    expect(getAutocompleteText()).toBeUndefined();
  });

  it('appears only while the text grows', async () => {
    TeactDOM.render(<Harness initialValue="to" />, root);
    await pause(FRAME_MS);
    expect(getAutocompleteText()).toBeUndefined();

    await type('ton');
    expect(getAutocompleteText()?.tail).toBe('coin — Open Token');

    await type('to', 'deleteContentBackward');
    expect(getAutocompleteText()).toBeUndefined();

    await type('ton');
    expect(getAutocompleteText()?.tail).toBe('coin — Open Token');
  });

  it('allows the first deletion to remove a typed character and hides the completion', async () => {
    TeactDOM.render(<Harness />, root);
    await pause(FRAME_MS);
    await type('ton');

    expect(getAutocompleteText()?.tail).toBe('coin — Open Token');
    expect(deleteBackward()).toBe(true);
    await type('to', 'deleteContentBackward');

    expect(getInput().value).toBe('to');
    expect(getAutocompleteText()).toBeUndefined();
  });

  it('hides when the caret moves, until the next typed character', async () => {
    TeactDOM.render(<Harness />, root);
    await pause(FRAME_MS);
    await type('ton');

    getInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await pause(FRAME_MS);
    expect(getAutocompleteText()).toBeUndefined();

    await type('tonc');
    expect(getAutocompleteText()?.tail).toBe('oin — Open Token');

    getInput().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await pause(FRAME_MS);
    expect(getAutocompleteText()).toBeUndefined();

    await type('tonco');
    expect(getAutocompleteText()?.tail).toBe('in — Open Token');

    getInput().dispatchEvent(new Event('select', { bubbles: true }));
    await pause(FRAME_MS);
    expect(getAutocompleteText()).toBeUndefined();
  });

  function getInput() {
    return root.querySelector('input')!;
  }

  async function type(value: string, inputType = 'insertText') {
    // Setting the value puts the caret at its end, as typing does
    const input = getInput();
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }));
    await pause(FRAME_MS);
  }

  // Whether the browser may delete the character, as `dispatchEvent` reports for a cancelable event
  function deleteBackward() {
    return getInput().dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }),
    );
  }

  function getAutocompleteText() {
    const autocomplete = root.querySelector('.autocomplete');
    if (!autocomplete) return undefined;

    return {
      typed: autocomplete.querySelector('.autocompleteTypedText')!.textContent,
      tail: autocomplete.querySelector('.autocompleteTail')!.textContent,
    };
  }
});
