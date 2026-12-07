import { getGlobal } from '../global';

import { ANIMATION_LEVEL_MAX, ANIMATION_LEVEL_MIN } from '../config';
import {
  animateCapsuleEdges, animateCapsuleWidth, animateHeightReveal, animateShift,
} from './layoutChangeAnimation';

jest.mock('../global', () => ({ ...jest.requireActual('../global'), getGlobal: jest.fn() }));

const DURATION_MS = 250;
const CAPSULE_TIMING = { duration: DURATION_MS, easing: 'ease', pseudoElement: '::before' };

describe('animateCapsuleEdges', () => {
  it('moves the edges of the layer from their old places, with no clip to cut its shadow off', () => {
    setAnimationLevel(ANIMATION_LEVEL_MAX);
    const element = document.createElement('div');
    const animate = jest.fn();
    element.animate = animate;

    animateCapsuleEdges(element, 60, -20, DURATION_MS);

    expect(animate).toHaveBeenCalledWith([
      { insetInlineStart: '60px', insetInlineEnd: '-20px' },
      { insetInlineStart: '0px', insetInlineEnd: '0px' },
    ], CAPSULE_TIMING);
  });
});

describe('animateCapsuleWidth', () => {
  let element: HTMLElement;
  let animate: jest.Mock;

  beforeEach(() => {
    setAnimationLevel(ANIMATION_LEVEL_MAX);
    element = document.createElement('div');
    animate = jest.fn();
    element.animate = animate;
  });

  it('clips both edges of a grown capsule in from its old width', () => {
    animateCapsuleWidth(element, 60, 20, DURATION_MS);

    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledWith([
      { insetInlineStart: '0px', insetInlineEnd: '0px', clipPath: 'inset(0 20px 0 60px round 6.25rem)' },
      { insetInlineStart: '0px', insetInlineEnd: '0px', clipPath: 'inset(0 0px 0 0px round 6.25rem)' },
    ], CAPSULE_TIMING);
  });

  it('extends the layer of a shrunk capsule to its old width and clips it in', () => {
    animateCapsuleWidth(element, -60, -20, DURATION_MS);

    expect(animate).toHaveBeenCalledWith([
      { insetInlineStart: '-60px', insetInlineEnd: '-20px', clipPath: 'inset(0 0px 0 0px round 6.25rem)' },
      { insetInlineStart: '-60px', insetInlineEnd: '-20px', clipPath: 'inset(0 20px 0 60px round 6.25rem)' },
    ], CAPSULE_TIMING);
  });

  it('plays out one edge that moved outwards and the other one that moved inwards', () => {
    animateCapsuleWidth(element, 60, -20, DURATION_MS);

    expect(animate).toHaveBeenCalledWith([
      { insetInlineStart: '0px', insetInlineEnd: '-20px', clipPath: 'inset(0 0px 0 60px round 6.25rem)' },
      { insetInlineStart: '0px', insetInlineEnd: '-20px', clipPath: 'inset(0 20px 0 0px round 6.25rem)' },
    ], CAPSULE_TIMING);
  });

  it('puts the start edge on the right in a right-to-left layout', () => {
    animateCapsuleWidth(element, 60, -20, DURATION_MS, true);

    expect(animate).toHaveBeenCalledWith([
      { insetInlineStart: '0px', insetInlineEnd: '-20px', clipPath: 'inset(0 60px 0 0px round 6.25rem)' },
      { insetInlineStart: '0px', insetInlineEnd: '-20px', clipPath: 'inset(0 0px 0 20px round 6.25rem)' },
    ], CAPSULE_TIMING);
  });

  it('does nothing with the animations off', () => {
    setAnimationLevel(ANIMATION_LEVEL_MIN);

    animateCapsuleWidth(element, 60, 20, DURATION_MS);

    expect(animate).not.toHaveBeenCalled();
  });
});

describe('animateHeightReveal', () => {
  it('plays out the given duration', () => {
    setAnimationLevel(ANIMATION_LEVEL_MAX);
    const element = document.createElement('div');
    element.style.borderRadius = '4px';
    const animate = jest.fn();
    element.animate = animate;

    animateHeightReveal(element, 100, 40, DURATION_MS);

    expect(animate).toHaveBeenCalledWith([
      { clipPath: 'inset(0 0 -60px round 4px)' },
      { clipPath: 'inset(0 round 4px)' },
    ], { duration: DURATION_MS, easing: 'ease' });
  });

  it('reveals with a previously measured radius without reading styles again', () => {
    setAnimationLevel(ANIMATION_LEVEL_MAX);
    const element = document.createElement('div');
    const animate = jest.fn();
    element.animate = animate;
    const readStyles = jest.spyOn(window, 'getComputedStyle');

    try {
      animateHeightReveal(element, 0, 40, DURATION_MS, '8px');

      expect(readStyles).not.toHaveBeenCalled();
      expect(animate).toHaveBeenCalledWith([
        { clipPath: 'inset(0 0 40px round 8px)' },
        { clipPath: 'inset(0 round 8px)' },
      ], { duration: DURATION_MS, easing: 'ease' });
    } finally {
      readStyles.mockRestore();
    }
  });
});

describe('animateShift', () => {
  it('holds the element at its old position until the shift starts', () => {
    setAnimationLevel(ANIMATION_LEVEL_MAX);
    const element = document.createElement('div');
    const animate = jest.fn();
    element.animate = animate;

    animateShift(element, 0, 82, DURATION_MS);

    expect(animate).toHaveBeenCalledWith([
      { transform: 'translate(0px, 82px)' },
      { transform: 'none' },
    ], {
      duration: DURATION_MS, easing: 'ease', composite: 'add', fill: 'backwards',
    });
  });
});

function setAnimationLevel(animationLevel: number) {
  jest.mocked(getGlobal).mockReturnValue({ settings: { animationLevel } } as ReturnType<typeof getGlobal>);
}
