import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { setNativeDigitsLang } from '../../util/nativeDigits';

import AvailabilityIndicator from './AvailabilityIndicator';

// Translates a key to itself, with its placeholders filled in
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => (key: string, values?: Record<string, string>) => (
    key.replace(/%(\w+)%/g, (placeholder, name: string) => values?.[name] ?? placeholder)
  ),
}));

describe('AvailabilityIndicator', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    setNativeDigitsLang(undefined);
  });

  // English groups thousands with a narrow no-break space
  it.each([
    ['en', 1000, '1\u202F000 unique cards total', '1\u202F000 left', '11\u202F345 sold'],
    ['en', 12345, '12\u202F345 unique cards total', '12\u202F345 left', '0 sold'],
    ['fa', 1000, '۱۰۰۰ unique cards total', '۱۰۰۰ left', '۱۱۳۴۵ sold'],
    ['fa', 12345, '۱۲۳۴۵ unique cards total', '۱۲۳۴۵ left', '۰ sold'],
    ['ar', 1000, '١٠٠٠ unique cards total', '١٠٠٠ left', '١١٣٤٥ sold'],
    ['ar', 12345, '١٢٣٤٥ unique cards total', '١٢٣٤٥ left', '٠ sold'],
  ])('writes the counts in %s for %d', (langCode, count, total, left, sold) => {
    setNativeDigitsLang(langCode);

    expect(renderText({ cardInfo: { all: count, notMinted: 0, price: 10 }, isMintScheduled: true })).toBe(total);
    // The bar repeats both counts inside it
    expect(renderText({ cardInfo: { all: 12345, notMinted: count, price: 10 } })).toContain(`${left}${sold}`);
  });

  it.each([['en', '0 left'], ['fa', '۰ left'], ['ar', '٠ left']])('shows 0 left in %s', (langCode, noneLeft) => {
    setNativeDigitsLang(langCode);

    expect(renderText({ cardInfo: { all: 1000, notMinted: 0, price: 10, isAwaitingWave: true } })).toBe(noneLeft);
  });

  it('does not turn an undisclosed supply into a sold-out tier', () => {
    expect(renderText({})).toBe('');
    const cardInfo = { all: 0, notMinted: 0, price: 0 };
    expect(renderText({ cardInfo, isMintScheduled: true })).toBe('');
    expect(renderText({ cardInfo: { ...cardInfo, all: 10 } })).toBe('This card has been sold out');
  });

  function renderText(props: React.ComponentProps<typeof AvailabilityIndicator>) {
    TeactDOM.render(<AvailabilityIndicator {...props} />, root);

    return root.textContent;
  }
});
