import getLandscapeSearchFieldMotion from './getLandscapeSearchFieldMotion';

const WIDTHS = {
  contentWidth: 800,
  maxRowWidth: 604,
  closeButtonWidth: 44,
  gap: 8,
  circleInset: 20,
  circleSize: 44,
};
const FIELD = { look: 'field', isSearchOpen: false } as const;
const OPEN_FIELD = { look: 'field', isSearchOpen: true } as const;
const CIRCLE = { look: 'circle', isSearchOpen: false } as const;

describe('getLandscapeSearchFieldMotion', () => {
  it('folds the centered field into the circle at the start of the Agent\'s field', () => {
    expect(getLandscapeSearchFieldMotion(FIELD, CIRCLE, WIDTHS)).toEqual({
      startChange: 78, endChange: -638, startShift: 78, endShift: 638, raiseShift: 20,
    });
  });

  it('unfolds the circle into the open search, which leaves room for the close button', () => {
    expect(getLandscapeSearchFieldMotion(CIRCLE, OPEN_FIELD, WIDTHS)).toEqual({
      startChange: -78, endChange: 586, startShift: -78, endShift: -586, raiseShift: 0,
    });
  });

  it('narrows the field\'s end for the close button and raises it to the Agent\'s field as the search opens', () => {
    expect(getLandscapeSearchFieldMotion(FIELD, OPEN_FIELD, WIDTHS)).toEqual({
      startChange: 0, endChange: -52, startShift: 0, endShift: 52, raiseShift: 20,
    });
  });

  it('slides the content the other way in a right-to-left layout', () => {
    expect(getLandscapeSearchFieldMotion(FIELD, CIRCLE, WIDTHS, true)).toMatchObject({
      startShift: -78, endShift: -638,
    });
  });
});
