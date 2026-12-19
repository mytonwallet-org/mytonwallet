import { getStandardCardColor } from './standardCardPalette';

// The colors as the video shows them, sampled from its frames
const PINK = '#FD3E76';
const VIOLET = '#6A4BFF';
const GREEN = '#3EFE48';
const MINT = '#52EAD8';

describe('getStandardCardColor', () => {
  it('shows pink on the poster and in the first second of the video', () => {
    expect(getStandardCardColor(0)).toBe(PINK);
    expect(getStandardCardColor(0.9)).toBe(PINK);
  });

  it('changes color every two seconds from the first one', () => {
    expect(getStandardCardColor(1)).toBe(VIOLET);
    expect(getStandardCardColor(2.9)).toBe(VIOLET);
    expect(getStandardCardColor(6)).toBe(GREEN);
    expect(getStandardCardColor(12.5)).toBe(MINT);
    expect(getStandardCardColor(13.5)).toBe(PINK);
  });

  it('starts over after the 14-second loop', () => {
    expect(getStandardCardColor(14.5)).toBe(PINK);
    expect(getStandardCardColor(15)).toBe(VIOLET);
    expect(getStandardCardColor(34)).toBe(GREEN);
  });
});
