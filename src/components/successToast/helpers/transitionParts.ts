import type { SuccessToastTone } from '../../../global/types';

import { requestMutation } from '../../../lib/fasterdom/fasterdom';
import { IS_ELECTRON, IS_MAC_OS, IS_WINDOWS } from '../../../util/windowEnvironment';
import { getToneColors, getWaveDistance, getWaveStates } from './edgeLight';
import {
  CANVAS_STAND_IN_CLASS, PASSWORD_ENTRY_ATTRIBUTE, SPIN_CARD_CLASS, SPIN_COIN_CLASS,
} from './spinClasses';

// Milliseconds from the start of the transition
export const WAVE_START = 350;
export const WAVE_DURATION = 1300;
// `SWEEP_WIDTH` and `SWEEP_HEIGHT` are shares of the cover size
const SWEEP_WIDTH = 3;
const SWEEP_HEIGHT = 0.9;
const SWEEP_ALPHA = 0.08;
const SWEEP_FALLOFF = 4;
const SWEEP_STOPS = 10;
const SPIN_END = WAVE_START + WAVE_DURATION - 20;
const SPIN_WAVE_STEP = 100;
const SPIN_EASING = 'cubic-bezier(0.45, 0, 0.25, 1)';
const SPIN_COIN_TURNS = 3;
const SPIN_CARD_TURNS = 1;
const SPIN_PERSPECTIVE = '10rem';
const MAC_WINDOW_CORNER_RADIUS = 10;
const WINDOWS_WINDOW_CORNER_RADIUS = 8;

export function cloneHeader(header: HTMLElement) {
  const clone = cloneWithoutIds(header);
  clone.style.margin = '0';

  return clone;
}

/** An entry in a slide moved out of the dialog's frame does not count */
export function getIsPasswordScreen(dialog: HTMLElement, frameRect: DOMRect) {
  return Array.from(dialog.querySelectorAll(`[${PASSWORD_ENTRY_ATTRIBUTE}]`)).some((entry) => {
    const rect = entry.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left < frameRect.right && rect.right > frameRect.left;
  });
}

export function cloneScreenParts(
  dialog: HTMLElement, header: HTMLElement, frameRect: DOMRect, headerRect: DOMRect, dialogStyle: CSSStyleDeclaration,
) {
  const headerBottom = Math.min(Math.max(headerRect.bottom, frameRect.top), frameRect.bottom) - frameRect.top;
  const makePart = (clipPath: string) => cloneScreenWithoutHeader(dialog, header, frameRect, dialogStyle, clipPath);

  return {
    elements: [
      makePart(`inset(0 0 ${frameRect.height - headerBottom}px 0)`),
      makePart(`inset(${headerBottom}px 0 0 0)`),
    ],
    pinpadHeight: frameRect.height - headerBottom,
  };
}

export function cloneScreenWithoutHeader(
  dialog: HTMLElement, header: HTMLElement, frameRect: DOMRect, dialogStyle: CSSStyleDeclaration, clipPath?: string,
) {
  const copy = cloneScreen(dialog, frameRect, dialogStyle, clipPath);
  const hiddenHeader = getChildPath(dialog, header)
    ?.reduce<Element | undefined>((element, index) => element?.children[index], copy);
  if (hiddenHeader instanceof HTMLElement) hiddenHeader.style.visibility = 'hidden';

  return copy;
}

export function cloneScreen(
  dialog: HTMLElement, frameRect: DOMRect, dialogStyle: CSSStyleDeclaration, clipPath = 'none',
) {
  const copy = cloneWithoutIds(dialog);
  Object.assign(copy.style, {
    position: 'fixed',
    left: `${frameRect.left}px`,
    top: `${frameRect.top}px`,
    width: `${frameRect.width}px`,
    height: `${frameRect.height}px`,
    maxWidth: 'none',
    maxHeight: 'none',
    margin: '0',
    transform: 'none',
    opacity: '1',
    transition: 'none',
    animation: 'none',
    boxShadow: 'none',
    pointerEvents: 'none',
    overflow: 'hidden',
    backgroundColor: dialogStyle.backgroundColor,
    borderRadius: dialogStyle.borderRadius,
    clipPath,
  });

  return copy;
}

function getChildPath(root: HTMLElement, element: HTMLElement) {
  const path: number[] = [];
  for (let current: Element = element; current !== root; current = current.parentElement!) {
    if (!current.parentElement) return undefined;
    path.unshift(Array.prototype.indexOf.call(current.parentElement.children, current));
  }

  return path;
}

function cloneWithoutIds(source: HTMLElement) {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[id], [data-testid]').forEach((element) => {
    element.removeAttribute('id');
    element.removeAttribute('data-testid');
  });

  // The copy shows one dot per typed character but never holds the typed password
  const inputs = source.querySelectorAll('input');
  clone.querySelectorAll('input').forEach((input, index) => {
    const original = inputs[index];
    input.removeAttribute('value');
    input.removeAttribute('name');
    input.setAttribute('autocomplete', 'off');
    if (original.type === 'password' || original.closest(`[${PASSWORD_ENTRY_ATTRIBUTE}]`)) {
      input.type = 'password';
      input.value = '•'.repeat(original.value.length);
    }
  });

  copyCanvases(source, clone);

  return clone;
}

/**
 * `cloneNode` copies a canvas without its picture, so each copy is drawn again. A WebGL canvas keeps no picture between
 * frames, so its stand-in image shows instead.
 */
export function copyCanvases(source: Element, clone: Element) {
  const canvases = source.querySelectorAll('canvas');
  clone.querySelectorAll('canvas').forEach((canvas, index) => {
    const standIn = canvas.parentElement?.querySelector<HTMLElement>(`:scope > .${CANVAS_STAND_IN_CLASS}`);
    if (standIn) {
      standIn.style.opacity = '1';
      canvas.style.visibility = 'hidden';
      return;
    }

    const original = canvases[index];
    if (original.width && original.height) canvas.getContext('2d')?.drawImage(original, 0, 0);
  });
}

export function getCornerRadii(style: CSSStyleDeclaration) {
  return [
    style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius,
  ].map((radius) => parseFloat(radius) || 0);
}

export function buildInsetClip(rect: DOMRect, windowRect: DOMRect, radii: number[]) {
  const [topLeft, topRight, bottomRight, bottomLeft] = radii;

  return `inset(${rect.top}px ${windowRect.width - rect.right}px ${windowRect.height - rect.bottom}px ${rect.left}px `
    + `round ${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px)`;
}

export function getWindowCornerRadius() {
  if (!IS_ELECTRON) return 0;

  return IS_MAC_OS ? MAC_WINDOW_CORNER_RADIUS : IS_WINDOWS ? WINDOWS_WINDOW_CORNER_RADIUS : 0;
}

/**
 * The band is as wide as the cover, and its gradient is sized as if the band were `SWEEP_WIDTH` covers wide, so only
 * the visible part is drawn. The band leaves the document once the animations end.
 */
export function runSweep(sweep: HTMLElement, coverRect: DOMRect, tone: SuccessToastTone) {
  const [first] = getToneColors(tone);
  const band = document.createElement('div');
  const gradientWidth = coverRect.width * SWEEP_WIDTH;
  const bandHeight = coverRect.height * SWEEP_HEIGHT;
  const stops = Array.from({ length: SWEEP_STOPS + 1 }, (_, index) => {
    const stop = index / SWEEP_STOPS;
    const alpha = Math.round(SWEEP_ALPHA * Math.exp(-SWEEP_FALLOFF * stop * stop) * 255).toString(16).padStart(2, '0');
    return `${first}${alpha} ${stop * 100}%`;
  });
  Object.assign(sweep.style, {
    left: `${coverRect.left}px`,
    top: `${coverRect.top}px`,
    width: `${coverRect.width}px`,
    height: `${coverRect.height}px`,
  });
  Object.assign(band.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${coverRect.width}px`,
    height: `${bandHeight}px`,
    opacity: '0',
    background: `radial-gradient(${gradientWidth / 2}px ${bandHeight / 2}px at 50% 50%, ${stops.join(', ')})`,
    willChange: 'transform, opacity',
  });
  sweep.replaceChildren(band);

  const states = getWaveStates();
  const timing: KeyframeAnimationOptions = { duration: WAVE_DURATION, delay: WAVE_START, fill: 'both' };
  const animations = [
    band.animate(states.map(({ share }) => {
      const center = Math.min(Math.max(getWaveDistance(share, coverRect.width, coverRect.height), 0), coverRect.height);
      return { transform: `translateY(${center - bandHeight / 2}px)` };
    }), timing),
    band.animate(states.map(({ strength }) => ({ opacity: strength })), timing),
  ];
  Promise.all(animations.map((animation) => animation.finished)).then(() => {
    requestMutation(() => band.remove());
  }, () => undefined);

  return animations;
}

export function spinAssets(header: HTMLElement) {
  return Array.from(header.querySelectorAll<HTMLElement>(`.${SPIN_COIN_CLASS}, .${SPIN_CARD_CLASS}`))
    .map((asset, index) => {
      const turns = asset.classList.contains(SPIN_COIN_CLASS) ? SPIN_COIN_TURNS : SPIN_CARD_TURNS;
      const delay = index * SPIN_WAVE_STEP;
      if (asset.parentElement) asset.parentElement.style.perspective = SPIN_PERSPECTIVE;

      return asset.animate([{ rotate: 'y 0deg' }, { rotate: `y ${turns * 360}deg` }], {
        duration: Math.max(SPIN_END - delay, 0), delay, easing: SPIN_EASING,
      });
    });
}
