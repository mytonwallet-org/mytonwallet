import getSearchFieldMotion from './getSearchFieldMotion';

const GAP = 8;
const CLOSE_BUTTON_WIDTH = 44;
// The QR scanner capsule
const START_PILL_WIDTH = 44;
// The Back capsule and the QR scanner capsule
const START_GROUP_WITH_BACK_WIDTH = 44 + GAP + 44;
// The lock capsule and the avatar
const PORTRAIT_END_GROUP_WIDTH = 44 + GAP + 44;
// A capsule of three buttons
const WIDE_END_GROUP_WIDTH = 124;

describe('getSearchFieldMotion', () => {
  it('widens the portrait field over the capsules it replaces as the search opens', () => {
    expect(getSearchFieldMotion(true, {
      startGroupWidth: START_PILL_WIDTH,
      endGroupWidth: PORTRAIT_END_GROUP_WIDTH,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    })).toEqual({
      startChange: 52, endChange: 52, startShift: 52, endShift: -52,
    });
  });

  it('narrows the portrait field back as the search closes', () => {
    expect(getSearchFieldMotion(false, {
      startGroupWidth: START_PILL_WIDTH,
      endGroupWidth: PORTRAIT_END_GROUP_WIDTH,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    })).toEqual({
      startChange: -52, endChange: -52, startShift: -52, endShift: 52,
    });
  });

  it('takes the place of the Back capsule along with the start capsule', () => {
    expect(getSearchFieldMotion(true, {
      startGroupWidth: START_GROUP_WITH_BACK_WIDTH,
      endGroupWidth: PORTRAIT_END_GROUP_WIDTH,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    })).toMatchObject({ startChange: 104, startShift: 104 });
  });

  it('keeps the start edge in place without capsules before the field', () => {
    expect(getSearchFieldMotion(true, {
      startGroupWidth: 0,
      endGroupWidth: WIDE_END_GROUP_WIDTH,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    })).toEqual({
      startChange: 0, endChange: 80, startShift: 0, endShift: -80,
    });
  });

  it('narrows the end edge for the close button without capsules after the field', () => {
    expect(getSearchFieldMotion(true, {
      startGroupWidth: 0,
      endGroupWidth: 0,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    })).toMatchObject({ endChange: -52, endShift: 52 });
  });

  it('slides the content the other way in a right-to-left layout', () => {
    expect(getSearchFieldMotion(false, {
      startGroupWidth: START_PILL_WIDTH,
      endGroupWidth: WIDE_END_GROUP_WIDTH,
      closeButtonWidth: CLOSE_BUTTON_WIDTH,
      gap: GAP,
    }, true)).toEqual({
      startChange: -52, endChange: -80, startShift: 52, endShift: -80,
    });
  });
});
