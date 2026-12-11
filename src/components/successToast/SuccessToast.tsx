import React, { memo, useEffect, useRef } from '../../lib/teact/teact';
import { getActions, getPromiseActions, withGlobal } from '../../global';

import type {
  AnimationLevel, GlobalState, SuccessToastAsset, SuccessToastTarget,
} from '../../global/types';
import type { AssetStill, PictureIcon, Piece } from './helpers/flyIntoToast';

import { requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import { selectCurrentAccountId } from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import getTestId from '../../util/getTestId';
import { getUiAddon } from '../../addons';
import buildFlightKeyframes, { FALL_DURATION, FALL_EASING, SWELL_KEYFRAMES } from './helpers/buildFlightKeyframes';
import { CALM_IN_DURATION, createEdgeLight } from './helpers/edgeLight';
import {
  animateFlight, animateRow, cutPieces, FLIGHT_STAGGER, FLIGHT_TRAVEL, getCollapseKeyframes, getCornerRadius,
  getFlyingAssets, getRingWidth, makeAssetStills, scatter, TOAST_AHEAD,
} from './helpers/flyIntoToast';
import {
  buildInsetClip, cloneHeader, cloneScreen, cloneScreenParts, cloneScreenWithoutHeader, getCornerRadii,
  getIsPasswordScreen, getWindowCornerRadius, runSweep, spinAssets, WAVE_DURATION, WAVE_START,
} from './helpers/transitionParts';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useFlag from '../../hooks/useFlag';
import useForceUpdate from '../../hooks/useForceUpdate';
import useIsMotionDisabled from '../../hooks/useIsMotionDisabled';
import useLastCallback from '../../hooks/useLastCallback';
import usePrevious2 from '../../hooks/usePrevious2';
import { CLOSE_DURATION } from '../../hooks/useShowTransition';
import useTimeout from '../../hooks/useTimeout';
import { getSuccessToastSource } from './hooks/useSuccessToastSource';

import NftImage from '../common/NftImage';
import TokenIcon from '../common/TokenIcon';
import Portal from '../ui/Portal';
import Toast from '../ui/Toast';

import modalStyles from '../ui/Modal.module.scss';
import styles from './SuccessToast.module.scss';

interface StateProps {
  toast?: GlobalState['successToast'];
  currentAccountId?: string;
  animationLevel: AnimationLevel;
  isSensitiveDataHidden?: true;
  endedPerpsOperationId?: string;
}

// Milliseconds from the start of the transition. The styles use the same timeline for the drop and the toast content.
const VEIL_OUT_START = 1700;
const VEIL_IN_DURATION = 300;
const VEIL_OUT_DURATION = 300;
const REDUCED_VEIL_IN_DURATION = 120;
const REDUCED_VEIL_OUT_START = 350;
// The backdrop starts to fade out this long before the veil does
const BACKDROP_OUT_AHEAD = 150;
const BACKDROP_OUT_DURATION = 300;
const BAR_FADE_DURATION = 180;
const SHEET_OPENING_DURATION = 550;
const SHEET_OPENING_EASING = 'cubic-bezier(0.2, 0.9, 0.3, 1)';
const PINPAD_FADE_DURATION = 350;
// Share of the pinpad height
const PINPAD_EXTRA_SLIDE_SHARE = 0.35;
const GLOW_OUT = 1650;
const GLOW_DURATION = 2100;
const LIGHT_DELAY = 32;
// The sweep band is added this long before the wave, so the first frame of the transition does not draw it
const SWEEP_AHEAD = 100;
const WIND_UP = 1400;
// Just after the spin and the wave end
const LIFT = 1660;
const HEADER_FADE_DURATION = 220;
const SETTLE_AFTER_LANDING = 300;
const TOAST_SETTLED = LIFT + FLIGHT_TRAVEL + FLIGHT_STAGGER + SETTLE_AFTER_LANDING;
const SHINE_AFTER_SETTLING = 100;
const COLLAPSE_DURATION = 450;
const COLLAPSE_EASING = 'cubic-bezier(0.5, 0, 0.75, 0.4)';
const COLLAPSE_TOAST_DELAY = 200;
// From the start of the toast opening
const COLLAPSE_TEXT_DELAY = 180;
const COLLAPSE_SETTLE_DELAY = 550;
const DROP_DIAMETER = 40;
const OPEN_DURATION = 600;
const OPEN_EASING = 'cubic-bezier(0.3, 1.18, 0.55, 1)';
const SHADOW_DELAY = 350;
const SHADOW_DURATION = OPEN_DURATION - SHADOW_DELAY;
const TEXT_DURATION = 300;
// The text starts to come this long before the assets land
const TEXT_AHEAD = 60;
const ATTACHMENT_FADE_DELAY = 50;
const ATTACHMENT_FADE_DURATION = 250;
// Lets the picture draw under the stills before they fade
const STILLS_LINGER = 50;
const STILLS_FADE_DURATION = 150;
const GIVE_DISTANCE = 3;
const GIVE_DURATION = 400;
const TOAST_FADE_END = 900;
const TOAST_LIFE = 4000;
// The fallback where WebGL can't draw the edge light
const GLOW_KEYFRAMES: Keyframe[] = [
  { offset: 0, opacity: 0 },
  { offset: 0.27, opacity: 1 },
  { offset: 0.45, opacity: 0.82 },
  { offset: 0.6, opacity: 1 },
  { offset: 0.72, opacity: 0.9 },
  { offset: 1, opacity: 0 },
];
const CALM_GLOW_KEYFRAMES: Keyframe[] = [
  { offset: 0, opacity: 0 },
  { offset: CALM_IN_DURATION / GLOW_DURATION, opacity: 1 },
  { offset: GLOW_OUT / GLOW_DURATION, opacity: 1 },
  { offset: 1, opacity: 0 },
];
const MAX_PICTURE_ASSETS = 3;
// A dialog this close to both sides of the window is a full-width sheet
const EDGE_TOLERANCE = 0.5;
const BACKDROP_CLASS = 'with-modal-backdrop';
// `Modal.module.scss` hides the modal backdrop at once under this class
const BACKDROP_TAKEN_OVER_CLASS = 'with-modal-backdrop-taken-over';
const HAS_INDIVIDUAL_TRANSFORMS = globalThis.CSS?.supports?.('translate', '0px');

function SuccessToast({
  toast, currentAccountId, animationLevel, isSensitiveDataHidden, endedPerpsOperationId,
}: StateProps) {
  const { dismissSuccessToast } = getActions();

  const veilRef = useRef<HTMLDivElement>();
  const backdropRef = useRef<HTMLDivElement>();
  const shadowRef = useRef<HTMLDivElement>();
  const hitAreaRef = useRef<HTMLDivElement>();
  const glowRef = useRef<HTMLDivElement>();
  const lightRef = useRef<HTMLDivElement>();
  const sweepRef = useRef<HTMLDivElement>();
  const partsRef = useRef<HTMLDivElement>();
  const flyerRef = useRef<HTMLDivElement>();
  const stillsRef = useRef<HTMLDivElement>();
  const toastRef = useRef<HTMLDivElement>();

  const isMotionDisabled = useIsMotionDisabled(animationLevel) || !HAS_INDIVIDUAL_TRANSFORMS;
  const renderedToast = useCurrentOrPrev(toast, true);
  const prevToast = usePrevious2(toast);
  const leavingToastRef = useRef<StateProps['toast']>();
  if (toast && prevToast && prevToast.id !== toast.id) leavingToastRef.current = prevToast;
  const leavingToast = leavingToastRef.current;
  const forceUpdate = useForceUpdate();
  useTimeout(() => {
    leavingToastRef.current = undefined;
    forceUpdate();
  }, leavingToast ? CLOSE_DURATION : undefined, [leavingToast]);
  const toastId = toast?.id;
  const [isPlaying, markPlaying, unmarkPlaying] = useFlag();

  // If the order ends while its start toast shows, the start toast leaves once settled, for the toast of the end
  const target = toast?.target;
  const isStartEnded = target?.type === 'perpsOperation' && target.operationId === endedPerpsOperationId;
  const playedToastIdRef = useRef<number>();
  useEffect(() => {
    if (isStartEnded && !isPlaying && playedToastIdRef.current === toastId) dismissSuccessToast();
  }, [isStartEnded, isPlaying, toastId, dismissSuccessToast]);

  const settledAt = isMotionDisabled ? TOAST_FADE_END : TOAST_SETTLED;
  useTimeout(dismissSuccessToast, toast ? settledAt + TOAST_LIFE : undefined, [toastId]);
  useTimeout(unmarkPlaying, isPlaying ? settledAt : undefined, [toastId]);

  useEffect(() => {
    if (!toastId) return undefined;

    markPlaying();
    playedToastIdRef.current = toastId;

    const isReduced = isMotionDisabled;
    const veilInDuration = isReduced ? REDUCED_VEIL_IN_DURATION : VEIL_IN_DURATION;
    const veilOutStart = isReduced ? REDUCED_VEIL_OUT_START : VEIL_OUT_START;
    const veilDuration = veilOutStart + VEIL_OUT_DURATION;
    const startedAt = document.timeline.currentTime;
    const veil = veilRef.current!;
    const backdrop = backdropRef.current!;
    const shadow = shadowRef.current!;
    const hitArea = hitAreaRef.current!;
    const glow = glowRef.current!;
    const light = lightRef.current!;
    const sweep = sweepRef.current!;
    const parts = partsRef.current!;
    const flyer = flyerRef.current!;
    const tone = renderedToast!.tone;
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    const windowRect = new DOMRect(0, 0, windowWidth, windowHeight);
    const header = getSuccessToastSource();
    const toastRect = toastRef.current?.getBoundingClientRect();
    const headerRect = header?.getBoundingClientRect();
    const isFlying = !isReduced && Boolean(toastRect && headerRect?.width && headerRect.height);
    const dialog = header?.closest<HTMLElement>(`.${modalStyles.dialog}`);
    const frameRect = dialog?.getBoundingClientRect() ?? windowRect;
    const dialogStyle = dialog && getComputedStyle(dialog);
    const cornerRadius = getWindowCornerRadius();
    const shouldOpenUp = !isReduced && Boolean(dialog) && frameRect.left <= EDGE_TOLERANCE
      && frameRect.right >= windowWidth - EDGE_TOLERANCE;
    const coverRect = shouldOpenUp ? windowRect : frameRect;
    const coverRadius = shouldOpenUp || !dialogStyle ? cornerRadius : parseFloat(dialogStyle.borderTopLeftRadius) || 0;
    const flight = isFlying ? buildFlightKeyframes(headerRect!, coverRect) : undefined;
    const direction = header && getComputedStyle(header).direction;
    const clone = isFlying ? cloneHeader(header!) : undefined;
    // The bar above the header and the pinpad below it. They are copied before the overlay shows anything, so no frame
    // shows the screen without its header.
    const screenParts = isFlying && dialog && dialogStyle && getIsPasswordScreen(dialog, frameRect)
      ? cloneScreenParts(dialog, header!, frameRect, headerRect!, dialogStyle) : undefined;
    const screenStill = !screenParts && dialog && dialogStyle
      ? (isFlying
        ? cloneScreenWithoutHeader(dialog, header!, frameRect, dialogStyle)
        : cloneScreen(dialog, frameRect, dialogStyle))
      : undefined;
    const isVeilAtOnce = Boolean(screenParts || screenStill);
    const animations: Animation[] = [];
    let flightAnimation: Animation | undefined;
    let veilAnimation: Animation | undefined;
    let stopScatter: NoneToVoidFunction | undefined;
    let landingTimeout: number | undefined;
    let isEnded = false;
    let lightTimeout: number | undefined;
    let sweepTimeout: number | undefined;
    let stopLight: NoneToVoidFunction | undefined;
    let windUpTimeout: number | undefined;
    const root = document.documentElement;
    const isBackdropTakenOver = Boolean(dialog) && root.classList.contains(BACKDROP_CLASS);
    const stillsLayer = stillsRef.current!;
    let isRelayoutScheduled = false;

    requestMutation(() => {
      if (isBackdropTakenOver) animations.push(takeOverBackdrop());
      if (!isReduced) {
        sweepTimeout = window.setTimeout(() => {
          requestMutation(() => {
            if (isEnded) return;

            const sweepAnimations = runSweep(sweep, coverRect, tone);
            sweepAnimations.forEach((animation) => {
              animation.startTime = startedAt;
            });
            animations.push(...sweepAnimations);
          });
        }, WAVE_START - SWEEP_AHEAD);
      }
      // Reading the light back from the GPU is slow, so it starts after the first frame of the transition. Its
      // animations still use the start time of the transition.
      lightTimeout = window.setTimeout(() => {
        const edgeLight = createEdgeLight(coverRect.width, coverRect.height, coverRadius, tone, isReduced);
        stopLight = edgeLight?.stop;
        requestMutation(() => {
          const lightAnimations = edgeLight ? [] : [glow.animate(isReduced ? CALM_GLOW_KEYFRAMES : GLOW_KEYFRAMES, {
            duration: GLOW_DURATION, easing: 'ease-in-out',
          })];
          if (edgeLight) {
            Object.assign(edgeLight.element.style, {
              inset: 'auto',
              left: `${coverRect.left}px`,
              top: `${coverRect.top}px`,
              width: `${coverRect.width}px`,
              height: `${coverRect.height}px`,
            });
            light.replaceChildren(edgeLight.element);
            lightAnimations.push(...edgeLight.play({
              fadeOutAt: GLOW_OUT, waveAt: WAVE_START, waveDuration: isReduced ? 0 : WAVE_DURATION,
            }));
          }
          lightAnimations.forEach((animation) => {
            animation.startTime = startedAt;
          });
          animations.push(...lightAnimations);
        });
      }, LIGHT_DELAY);

      if (dialogStyle) {
        const frameClip = buildInsetClip(frameRect, windowRect, getCornerRadii(dialogStyle));
        Object.assign(veil.style, { backgroundColor: dialogStyle.backgroundColor, clipPath: frameClip });
        veilAnimation = veil.animate([
          { offset: 0, opacity: isVeilAtOnce ? 1 : 0, easing: 'ease-in-out' },
          { offset: (isVeilAtOnce ? 0 : veilInDuration) / veilDuration, opacity: 1 },
          { offset: veilOutStart / veilDuration, opacity: 1, easing: 'ease-in-out' },
          { offset: 1, opacity: 0 },
        ], { duration: veilDuration });
        animations.push(veilAnimation);

        if (shouldOpenUp) {
          const fullClip = buildInsetClip(windowRect, windowRect, Array(4).fill(cornerRadius));
          veil.style.clipPath = fullClip;
          animations.push(veil.animate([{ clipPath: frameClip }, { clipPath: fullClip }], {
            duration: SHEET_OPENING_DURATION,
            delay: BAR_FADE_DURATION,
            easing: SHEET_OPENING_EASING,
            fill: 'backwards',
          }));
        }
      }

      if (screenStill) {
        parts.replaceChildren(screenStill);
        const fade = screenStill.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: veilInDuration, easing: 'ease-in-out', fill: 'forwards',
        });
        fade.finished.then(() => {
          requestMutation(() => parts.replaceChildren());
        }, () => undefined);
        animations.push(fade);
      }

      if (screenParts && flight) {
        const [bar, pinpad] = screenParts.elements;
        parts.replaceChildren(bar, pinpad);
        animations.push(bar.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: BAR_FADE_DURATION, easing: 'ease-in-out', fill: 'forwards',
        }));
        // The pinpad slides further than the header falls, so the header never covers it
        const headerTravel = flight.fallDistance;
        const slide = Math.max(headerTravel, 0) + screenParts.pinpadHeight * PINPAD_EXTRA_SLIDE_SHARE;
        const pinpadSlide = pinpad.animate([{ transform: 'none' }, { transform: `translateY(${slide}px)` }], {
          duration: FALL_DURATION, easing: FALL_EASING, fill: 'forwards',
        });
        pinpadSlide.finished.then(() => {
          requestMutation(() => parts.replaceChildren());
        }, () => undefined);
        animations.push(
          pinpadSlide,
          pinpad.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: PINPAD_FADE_DURATION, easing: 'ease-in-out', fill: 'forwards',
          }),
        );
      }

      if (flight && clone) {
        Object.assign(flyer.style, {
          left: `${headerRect!.left}px`,
          top: `${headerRect!.top}px`,
          width: `${headerRect!.width}px`,
          height: `${headerRect!.height}px`,
          transformOrigin: flight.transformOrigin,
        });
        flyer.dir = direction!;
        if (dialogStyle) flyer.style.setProperty('--success-toast-ring-color', dialogStyle.backgroundColor);
        flyer.replaceChildren(clone);
        flightAnimation = flyer.animate(flight.keyframes, { duration: FALL_DURATION, fill: 'forwards' });
        animations.push(flightAnimation, flyer.animate(SWELL_KEYFRAMES, { duration: FALL_DURATION }));
        animations.push(...spinAssets(clone));
      }
    });

    // The toast place takes clicks before the toast shows there
    if (!isReduced) {
      windUpTimeout = window.setTimeout(() => {
        requestMeasure(() => {
          const rect = !isEnded ? toastRef.current?.getBoundingClientRect() : undefined;
          if (!rect) return;

          requestMutation(() => {
            if (isEnded) return;

            Object.assign(hitArea.style, {
              display: 'block',
              left: `${rect.left}px`,
              top: `${rect.top}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
            });
          });
        });
      }, WIND_UP);
    }

    const liftTimeout = isReduced ? undefined : window.setTimeout(() => {
      requestMeasure(() => {
        const toastElement = toastRef.current;
        if (!toastElement || isEnded) return;

        const toastBox = toastElement.getBoundingClientRect();
        const picture = toastElement.querySelector<HTMLElement>(`.${styles.picture}`);
        const pictureRect = picture?.getBoundingClientRect();
        // The asset is measured, not its slot, as it overflows the slot when assets overlap
        const slotRects = Array.from(toastElement.querySelectorAll(`.${styles.pictureSlot}`))
          .map((slot) => (slot.firstElementChild ?? slot).getBoundingClientRect());
        const pictureIcons = Array.from(
          toastElement.querySelectorAll<HTMLElement>(`.${styles.tokenIcon}, .${styles.image}`),
        ).map((icon): PictureIcon => {
          const rect = icon.getBoundingClientRect();
          const style = getComputedStyle(icon);
          return { rect, radius: getCornerRadius(style, rect), ring: getRingWidth(style) };
        });
        const stills = clone && flight ? makeAssetStills(clone) : [];
        // Cut from the header assets, as their images are already loaded
        const pieces = stills.flatMap(({ source }) => cutPieces(source));
        const flyerRect = flyer.getBoundingClientRect();
        const toastStyle = getComputedStyle(toastElement);
        const radius = parseFloat(toastStyle.borderTopLeftRadius) || 0;
        const { boxShadow } = toastStyle;
        const text = toastElement.querySelector<HTMLElement>(`.${styles.text}`);
        // The chevron fades in with the text, up to its own opacity
        const extras = Array.from(toastElement.children)
          .filter((child) => (!text || !child.contains(text)) && child.tagName === 'BUTTON')
          .map((element) => ({ element, opacity: Number(getComputedStyle(element).opacity) || 1 }));

        requestMutation(() => {
          if (isEnded) return;

          // Animations on the toast are not canceled with the transition, so the toast keeps their end state
          animations.push(...flyIntoToast({
            toastElement,
            toastBox,
            picture,
            pictureRect,
            slotRects,
            pictureIcons,
            stills,
            pieces,
            flyerRect,
            radius,
            boxShadow,
            text,
            extras,
          }).filter((animation) => !isToastAnimation(animation, toastElement)));
        });
      });
    }, LIFT);

    function flyIntoToast({
      toastElement, toastBox, picture, pictureRect, slotRects, pictureIcons, stills, pieces, flyerRect, radius,
      boxShadow, text, extras,
    }: {
      toastElement: HTMLElement;
      toastBox: DOMRect;
      picture?: HTMLElement | null;
      pictureRect?: DOMRect;
      slotRects: DOMRect[];
      pictureIcons: PictureIcon[];
      stills: AssetStill[];
      pieces: Piece[];
      flyerRect: DOMRect;
      radius: number;
      boxShadow: string;
      text?: HTMLElement | null;
      extras: { element: Element; opacity: number }[];
    }) {
      const result: Animation[] = [];
      const fadeIn = (element: Element | null | undefined, delay: number, duration: number, opacity = 1) => {
        if (!element) return;
        result.push(element.animate([{ opacity: 0 }, { opacity }], {
          duration, delay, easing: 'ease-out', fill: 'both',
        }));
      };
      const fadeInText = (delay: number) => {
        fadeIn(text, delay, TEXT_DURATION);
        extras.forEach(({ element, opacity }) => fadeIn(element, delay, TEXT_DURATION, opacity));
      };
      const openToast = (center: { x: number; y: number }, delay: number) => {
        const drop = DROP_DIAMETER / 2;
        const x = center.x - toastBox.left;
        const y = center.y - toastBox.top;
        const dropClip = `inset(${y - drop}px ${toastBox.width - x - drop}px ${toastBox.height - y - drop}px `
          + `${x - drop}px round ${drop}px)`;
        const panelClip = `inset(0px round ${radius}px)`;
        Object.assign(shadow.style, {
          left: `${toastBox.left}px`,
          top: `${toastBox.top}px`,
          width: `${toastBox.width}px`,
          height: `${toastBox.height}px`,
          borderRadius: `${radius}px`,
          boxShadow,
        });
        result.push(
          toastElement.animate([
            { offset: 0, clipPath: dropClip, opacity: 0 },
            { offset: 0.35, opacity: 1 },
            { offset: 1, clipPath: panelClip, opacity: 1 },
          ], { duration: OPEN_DURATION, delay, easing: OPEN_EASING, fill: 'both' }),
          shadow.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: SHADOW_DURATION, delay: delay + SHADOW_DELAY, easing: 'ease-in-out',
          }),
          // Once open, the clip stops cutting, so the toast's own shadow and the scattered pieces show
          toastElement.animate([{ clipPath: 'inset(-100vmax)' }, { clipPath: 'inset(-100vmax)' }], {
            duration: 1, delay: delay + OPEN_DURATION, fill: 'forwards',
          }),
        );
      };
      const settle = (settledAt: number) => {
        toastElement.style.setProperty('--toast-shine-delay', `${LIFT + settledAt + SHINE_AFTER_SETTLING}ms`);
      };

      if (!stills.length || !pictureRect) {
        fadeIn(picture, 0, 0);
        const hasFlyer = Boolean(clone && flight);
        if (hasFlyer) {
          result.push(flyer.animate(getCollapseKeyframes(flyerRect, toastBox), {
            duration: COLLAPSE_DURATION, easing: COLLAPSE_EASING, fill: 'forwards',
          }));
        }
        const delay = hasFlyer ? COLLAPSE_TOAST_DELAY : 0;
        openToast({ x: toastBox.left + toastBox.width / 2, y: toastBox.top + toastBox.height / 2 }, delay);
        fadeInText(delay + COLLAPSE_TEXT_DELAY);
        settle(delay + COLLAPSE_SETTLE_DELAY);
        return result;
      }

      const targets = stills.map((_, index) => (
        stills.length > 1 && slotRects.length >= stills.length ? slotRects[index] : pictureRect
      ));
      stillsLayer.replaceChildren(...stills.map(({ element }) => element));
      getFlyingAssets(clone!).forEach((asset) => {
        asset.style.visibility = 'hidden';
      });
      stills.forEach(({ attachments, attachmentSources }) => {
        attachmentSources.forEach((source) => {
          source.style.visibility = 'hidden';
        });
        attachments.forEach((attachment) => {
          result.push(attachment.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: ATTACHMENT_FADE_DURATION, delay: ATTACHMENT_FADE_DELAY, fill: 'both',
          }));
        });
      });
      result.push(flyer.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: HEADER_FADE_DURATION, easing: 'ease-out', fill: 'forwards',
      }));
      stills.forEach((still, index) => {
        const delay = index * FLIGHT_STAGGER;
        result.push(...animateFlight(still, targets[index], delay));
        // A single still can be a row of overlapping assets, which close up into the picture's row on the way
        if (stills.length === 1) result.push(...animateRow(still, targets[index], pictureIcons, delay));
      });

      const landing = FLIGHT_TRAVEL + (stills.length - 1) * FLIGHT_STAGGER;
      openToast({ x: pictureRect.left + pictureRect.width / 2, y: pictureRect.top + pictureRect.height / 2 },
        landing - TOAST_AHEAD);
      fadeInText(landing - TEXT_AHEAD);
      fadeIn(picture, landing, 0);
      stills.forEach(({ element }) => {
        result.push(element.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: STILLS_FADE_DURATION, delay: landing + STILLS_LINGER, easing: 'ease-out', fill: 'forwards',
        }));
      });
      // Created now with a delay, not at landing, so it starts in the same frame as the landing
      const give: Keyframe[] = [
        { offset: 0, transform: 'none', easing: 'ease-out' },
        { offset: 0.35, transform: `translateY(${GIVE_DISTANCE}px)`, easing: 'ease-in-out' },
        { offset: 1, transform: 'none' },
      ];
      [toastElement, shadow, ...stills.map(({ element }) => element)].forEach((element) => {
        result.push(element.animate(give, { duration: GIVE_DURATION, delay: landing }));
      });
      const area = targets.reduce((all, rect) => new DOMRect(
        Math.min(all.left, rect.left),
        Math.min(all.top, rect.top),
        Math.max(all.right, rect.right) - Math.min(all.left, rect.left),
        Math.max(all.bottom, rect.bottom) - Math.min(all.top, rect.top),
      ));
      landingTimeout = window.setTimeout(() => {
        requestMutation(() => {
          if (isEnded) return;

          stopScatter = scatter(toastElement, {
            x: area.left + area.width / 2 - toastBox.left, y: area.top + area.height / 2 - toastBox.top,
          }, area.width, pieces);
        });
      }, landing);
      settle(landing + SETTLE_AFTER_LANDING);

      return result;
    }

    // Both backdrops swap in the same frame so the dimming stays constant until it fades out
    function takeOverBackdrop() {
      const outStart = shouldOpenUp ? BAR_FADE_DURATION + SHEET_OPENING_DURATION : veilOutStart - BACKDROP_OUT_AHEAD;
      const outDuration = shouldOpenUp ? 1 : BACKDROP_OUT_DURATION;
      const duration = outStart + outDuration;
      root.classList.add(BACKDROP_TAKEN_OVER_CLASS);
      const level = backdrop.animate([
        { offset: 0, opacity: 1 },
        { offset: outStart / duration, opacity: 1, easing: 'ease-in-out' },
        { offset: 1, opacity: 0 },
      ], { duration, fill: 'forwards' });
      level.startTime = startedAt;
      // The modal backdrop comes back only if the flow keeps its dialog open
      level.finished.then(() => {
        requestMutation(() => root.classList.remove(BACKDROP_TAKEN_OVER_CLASS));
      }, () => {
        requestMutation(() => root.classList.remove(BACKDROP_TAKEN_OVER_CLASS));
      });

      return level;
    }

    // The veil, the screen copies and the light are sized to the old window, so a resize removes them
    function relayout() {
      isRelayoutScheduled = false;
      const newFlight = flightAnimation
        && buildFlightKeyframes(headerRect!, new DOMRect(0, 0, window.innerWidth, window.innerHeight));

      requestMutation(() => {
        if (veilAnimation?.playState === 'running') veilAnimation.cancel();
        parts.replaceChildren();
        light.replaceChildren();
        sweep.replaceChildren();
        if (newFlight && flightAnimation?.playState === 'running') {
          (flightAnimation.effect as KeyframeEffect).setKeyframes(newFlight.keyframes);
          flyer.style.transformOrigin = newFlight.transformOrigin;
        }
      });
    }

    function handleResize() {
      if (isRelayoutScheduled) return;

      isRelayoutScheduled = true;
      requestMeasure(relayout);
    }

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.clearTimeout(windUpTimeout);
      window.clearTimeout(liftTimeout);
      window.clearTimeout(landingTimeout);
      isEnded = true;
      window.clearTimeout(lightTimeout);
      window.clearTimeout(sweepTimeout);
      stopLight?.();
      stopScatter?.();
      unmarkPlaying();
      requestMutation(() => {
        animations.forEach((animation) => animation.cancel());
        flyer.replaceChildren();
        stillsLayer.replaceChildren();
        parts.replaceChildren();
        light.replaceChildren();
        sweep.replaceChildren();
        hitArea.style.display = 'none';
      });
    };
    // The toast tone is read only when the transition starts
    // eslint-disable-next-line react-hooks-static-deps/exhaustive-deps
  }, [toastId, isMotionDisabled, markPlaying, unmarkPlaying]);

  const handleClick = useLastCallback(async () => {
    if (!renderedToast?.target) return;

    const { target, accountId } = renderedToast;
    if (accountId && accountId !== currentAccountId) {
      await getPromiseActions().switchAccount({ accountId });
    }
    openTarget(target);
  });

  const handleHitAreaClick = useLastCallback(() => {
    void handleClick();
    dismissSuccessToast();
  });

  if (!renderedToast || (isSensitiveDataHidden && !renderedToast.isSensitiveDataHidden)) return undefined;

  function renderToast(shown: NonNullable<StateProps['toast']>, isCurrent: boolean) {
    if (isSensitiveDataHidden && !shown.isSensitiveDataHidden) return undefined;

    const { title, detail, assets } = shown;

    return (
      <Toast
        key={shown.id}
        ref={isCurrent ? toastRef : undefined}
        isOpen={isCurrent && Boolean(toast)}
        canOpenDetails={Boolean(shown.target)}
        isPersistent
        className={isMotionDisabled ? styles.toast_fade : styles.toast_flight}
        testId={isCurrent ? getTestId('success_toast') : undefined}
        message={(
          <span className={styles.summary}>
            {assets.length > 0 && renderPicture(assets, !isMotionDisabled)}
            <span className={buildClassName(styles.text, !isMotionDisabled && styles.hiddenBeforeLanding)}>
              {title && <span className={styles.title}>{title}</span>}
              <span className={buildClassName(styles.detail, !title && styles.detail_twoLines)}>{detail}</span>
            </span>
          </span>
        )}
        onClick={isCurrent ? handleClick : undefined}
        onDismiss={dismissSuccessToast}
      />
    );
  }

  return (
    <>
      <Portal>
        <div aria-hidden>
          <div className={buildClassName(styles.layer, isPlaying && styles.layer_blocking)}>
            <div ref={backdropRef} className={styles.backdrop} />
            <div ref={veilRef} className={styles.veil} />
            <div ref={partsRef} />
            <div ref={sweepRef} className={styles.sweep} />
            <div ref={lightRef} className={styles.light} />
            <div ref={glowRef} className={buildClassName(styles.glow, styles[`glow_${renderedToast.tone}`])}>
              <div className={styles.glowLight} />
              <div className={buildClassName(styles.glowLight, styles.glowLight_end)} />
            </div>
            <div ref={shadowRef} className={styles.shadow} />
            <div ref={hitAreaRef} className={styles.hitArea} onClick={handleHitAreaClick} />
          </div>
          <div ref={flyerRef} className={styles.flyer} />
          <div ref={stillsRef} className={styles.stills} />
        </div>
      </Portal>
      {/* Both in one keyed list, so the one that leaves keeps its element */}
      {[leavingToast, renderedToast].map((shown) => shown && renderToast(shown, shown === renderedToast))}
    </>
  );
}

export default memo(withGlobal((global): StateProps => {
  return {
    toast: global.successToast,
    currentAccountId: selectCurrentAccountId(global),
    animationLevel: global.settings.animationLevel,
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    endedPerpsOperationId: global.perps.feedback?.phase === 'done' || global.perps.feedback?.phase === 'failed'
      ? global.perps.feedback.operationId
      : undefined,
  };
})(SuccessToast));

function renderPicture(assets: SuccessToastAsset[], isHiddenBeforeLanding: boolean) {
  return (
    <span className={buildClassName(styles.picture, isHiddenBeforeLanding && styles.hiddenBeforeLanding)}>
      {assets.slice(0, MAX_PICTURE_ASSETS).map((asset, index) => (
        <span key={index} className={styles.pictureSlot}>
          {asset.type === 'token' ? (
            <TokenIcon
              token={asset.token}
              iconClassName={buildClassName(styles.tokenIcon, index > 0 && styles.ringed)}
            />
          ) : (
            <NftImage url={asset.url} className={buildClassName(styles.image, index > 0 && styles.ringed)} />
          )}
        </span>
      ))}
    </span>
  );
}

function openTarget(target: SuccessToastTarget) {
  const actions = getActions();

  switch (target.type) {
    case 'activity':
      actions.showActivityInfo({ id: target.id });
      break;
    case 'staking':
      actions.openStakingInfo();
      break;
    case 'perpsOperation':
      actions.openPerpsOperation({ operationId: target.operationId });
      break;
    case 'addon':
      getUiAddon()?.openToastTarget?.(target.data);
      break;
  }
}

function isToastAnimation(animation: Animation, toastElement: HTMLElement) {
  const target = (animation.effect as KeyframeEffect | null)?.target;

  return Boolean(target && toastElement.contains(target));
}
