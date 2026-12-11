import { getGlobal } from '../global';

import { ANIMATION_LEVEL_MIN } from '../config';

// Larger than half of any capsule height, so the clip keeps the fully rounded ends at every width
const CAPSULE_CLIP_RADIUS = '6.25rem';

// Layout properties are not animated (see `plugin/no-low-performance-animation-properties` and
// `plugin/no-layout-animation-properties` in `.stylelintrc.json`), so the layout jumps to its final state
// and `clip-path` and `transform` play the change out

// A lower height starts with a negative bottom inset, which keeps the old height visible and then cuts it away
export function animateHeightReveal(
  element: HTMLElement, fromHeight: number, toHeight: number, duration?: number, measuredBorderRadius?: string,
) {
  if (getIsAnimationDisabled()) return;

  const borderRadius = measuredBorderRadius ?? getComputedStyle(element).borderRadius;

  element.animate([
    { clipPath: `inset(0 0 ${toHeight - fromHeight}px round ${borderRadius})` },
    { clipPath: `inset(0 round ${borderRadius})` },
  ], getTiming(element, duration));
}

export function animateFadeIn(element: HTMLElement) {
  if (getIsAnimationDisabled()) return;

  element.animate([{ opacity: 0 }, { opacity: 1 }], getSlideTiming(element));
}

export function animateContentShift(element: HTMLElement, scrollContainerSelector: string, offset: number) {
  if (getIsAnimationDisabled()) return;

  // A change above the viewport makes Chrome keep the visible content in place (scroll anchoring),
  // so the content did not move on screen
  const scrollContainer = element.closest<HTMLElement>(scrollContainerSelector)!;
  if (element.getBoundingClientRect().top + offset < scrollContainer.getBoundingClientRect().top) return;

  animateShift(element, 0, offset);
}

// The element has already moved to its new position, and it starts `x` and `y` pixels away from it
export function animateShift(element: HTMLElement, x: number, y: number, duration?: number, easing?: string) {
  if (getIsAnimationDisabled()) return;

  element.animate([
    { transform: `translate(${x}px, ${y}px)` },
    { transform: 'none' },
  ], {
    ...getTiming(element, duration),
    ...(easing && { easing }),
    // A shift that starts while another one runs continues from where the element is, without a jump
    composite: 'add',
    // Chrome may start a composited animation slightly after the frame it was made in, so the element holds its old
    // position until then
    fill: 'backwards',
  });
}

// Plays out a width change of a capsule whose fill is its `::before` layer. The element already has its new width,
// and `startChange` and `endChange` tell how far each of its edges moved outwards. An edge that moved inwards must
// start outside the element's own box, so the layer is extended by that distance for the duration of the animation.
export function animateCapsuleWidth(
  element: HTMLElement,
  startChange: number,
  endChange: number,
  duration: number,
  isRtl?: boolean,
) {
  if (getIsAnimationDisabled()) return;

  const startOverflow = Math.max(0, -startChange);
  const endOverflow = Math.max(0, -endChange);
  const position = { insetInlineStart: `${-startOverflow}px`, insetInlineEnd: `${-endOverflow}px` };

  element.animate([
    { ...position, clipPath: buildCapsuleClipPath(Math.max(0, startChange), Math.max(0, endChange), isRtl) },
    { ...position, clipPath: buildCapsuleClipPath(startOverflow, endOverflow, isRtl) },
  ], { duration, easing: 'ease', pseudoElement: '::before' });
}

// The same change for a capsule whose `::before` layer also draws a shadow, which a clip would cut off. The layer's
// edges move from their old places instead, and the layer has no children, so a frame lays out only the layer.
export function animateCapsuleEdges(element: HTMLElement, startChange: number, endChange: number, duration: number) {
  if (getIsAnimationDisabled()) return;

  element.animate([
    { insetInlineStart: `${startChange}px`, insetInlineEnd: `${endChange}px` },
    { insetInlineStart: '0px', insetInlineEnd: '0px' },
  ], { duration, easing: 'ease', pseudoElement: '::before' });
}

function getIsAnimationDisabled() {
  return getGlobal().settings.animationLevel === ANIMATION_LEVEL_MIN;
}

// Without `duration`, the timing comes from `--slide-transition`. Reading it measures the element,
// so a caller in the mutation phase (a layout effect) passes `duration`.
function getTiming(element: HTMLElement, duration?: number) {
  return duration ? { duration, easing: 'ease' } : getSlideTiming(element);
}

function buildCapsuleClipPath(startInset: number, endInset: number, isRtl?: boolean) {
  const [left, right] = isRtl ? [endInset, startInset] : [startInset, endInset];

  return `inset(0 ${right}px 0 ${left}px round ${CAPSULE_CLIP_RADIUS})`;
}

// Platforms override `--slide-transition`, so the timing is read from it rather than hardcoded
function getSlideTiming(element: HTMLElement) {
  const value = getComputedStyle(element).getPropertyValue('--slide-transition').trim();

  return {
    duration: parseFloat(value),
    easing: value.slice(value.indexOf(' ') + 1),
  };
}
