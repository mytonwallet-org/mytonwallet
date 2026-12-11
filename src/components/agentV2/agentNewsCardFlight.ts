import { addExtraClass, removeExtraClass } from '../../lib/teact/teact-dom';

import type { MotionPoint } from '../agent/helpers/agentMotion';

import { requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import { animate } from '../../util/animation';
import { clamp } from '../../util/math';
import { TEXT_STYLE_PROPERTIES } from '../agent/helpers/agentMotion';
import getAgentHeaderBottom from '../agent/helpers/getAgentHeaderBottom';

import styles from './AgentNews.module.scss';
import streamStyles from './AgentNewsStream.module.scss';

interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A part of the post that flies on its own: the avatar or the digest's target, the time, "News", the headline, the
 * body, the picture or a digest's headline. It holds a copy of the feed's part and one of the discussion's, which
 * cross-fade as it moves from the one's place to the other's. The picture and the avatar take the size of the place
 * they pass; text keeps its own size, as the feed and the discussion wrap it at their own widths.
 */
interface FlightPart {
  key: string;
  element: HTMLElement;
  sourceCopy?: HTMLElement;
  targetCopy?: HTMLElement;
  from?: Frame;
  to?: Frame;
  isScaled: boolean;
}

/** The picture of a post that its copy draws, with the size the post shows it at */
interface Picture {
  /** A loaded picture of the same address, which is the post's own or the feed's */
  source: HTMLImageElement;
  width: number;
  height: number;
}

/** The window's height and the edges of the Agent's header and composer, which the flight passes under */
interface ChromeEdges {
  top: number;
  bottom: number;
  viewportHeight: number;
}

/** The edges the flight is clipped to, which are written again only when they change */
interface ChromeClip {
  edges?: ChromeEdges;
}

/** A part of a post found in it */
interface FoundPart {
  key: string;
  element: HTMLElement;
}

/** What a copy of a part is drawn with: the `COPIED_STYLES` values where it stands, and its pictures */
interface CopyLook {
  styles: string[];
  pictures: (Picture | undefined)[];
}

/** A part of a post with its frame in the window, and its look unless a copy of it is already drawn */
interface MeasuredPart extends FoundPart {
  frame: Frame;
  look?: CopyLook;
}

// The card waits where it was until the chat lays out the post, and dissolves if the post never shows
const HOLD_TIMEOUT = 2000;
// A post whose row reloads keeps its last place as the target for a while
const LOST_TARGET_TIMEOUT = 500;
const DISSOLVE_DURATION = 250;
// The card turns into the post over 0.42 s
const TURN_DURATION = 0.42;
// Shares of the turn: each part's copy from the feed fades into the discussion's over its middle, which shows from
// early on
const SOURCE_FADE_START = 0.3;
const SOURCE_FADE_END = 0.7;
const TARGET_FADE_START = 0.05;
const TARGET_FADE_END = 0.4;
// `GlassSpring(dampingRatio: 0.7, response: 0.55)` of the mobile app
const SPRING_DAMPING_RATIO = 0.7;
const SPRING_RESPONSE = 0.55;
const SPRING_ANGULAR_FREQUENCY = (2 * Math.PI) / SPRING_RESPONSE;
const SPRING_DECAY = SPRING_DAMPING_RATIO * SPRING_ANGULAR_FREQUENCY;
const SPRING_DAMPED_FREQUENCY = SPRING_ANGULAR_FREQUENCY * Math.sqrt(1 - SPRING_DAMPING_RATIO ** 2);
// How far past its place the spring carries the post at most, as a share of its way
const SPRING_PEAK_OVERSHOOT = Math.exp(-SPRING_DECAY * (Math.PI / SPRING_DAMPED_FREQUENCY));
// The post goes this far past its place at most, however long its way, as on a phone's short one
const MAX_OVERSHOOT_DISTANCE = 8;
// The post lands once it stands this close to its place, so it does not jump onto it
const LANDING_DISTANCE = 0.5;
// The post lands by then whatever the spring does
const MAX_FLIGHT_DURATION = 1.5;
const NO_SHIFT: MotionPoint = { x: 0, y: 0 };
// The parts that fade where they stand rather than fly: the time, which would cross the post from under the avatar to
// the header's end
const FADING_PART_KEYS = new Set(['time']);
// The flying card fades out over these distances, in px, as it passes under the header and over the composer
const HEADER_FADE_DISTANCE = 18;
const COMPOSER_FADE_DISTANCE = 28;
// What a copy of a part takes from where the part stands, as it lies outside the post: the look of its text, as the
// answer's flights take it, and the custom properties the post sets for what lies in it, such as a digest's insets.
const COPIED_STYLES = [...TEXT_STYLE_PROPERTIES, '--digest-row-inset', '--digest-text-start', '--avatar-size'];

// The posts whose cards are on their way, with what waits for them to land
const landingWaitersByPostKey = new Map<string, Set<NoneToVoidFunction>>();

/** Names a discussion's post, the news item's or the digest's, which its card in the feed flies into */
export function getAgentNewsPostKey(post: { eventId: number } | { id: string }) {
  return 'eventId' in post ? `news-${post.eventId}` : `digest-${post.id}`;
}

/**
 * Telegram's message flight: the post of a news item or a digest lifts off the feed and lands at the top of the chat
 * that opens to discuss it, turning into the discussion's post on the way, while the chat slides in. Neither has a
 * bubble, so the flight keeps their look, each part of the post flying on its own from its place in the feed to its
 * place in the discussion. The post's suggestions then come in, as an answer's do.
 */
export function startAgentNewsCardFlight(card: HTMLElement, postKey: string) {
  // A card still on its way lands in the post of the chat that opened last, so the same post does not fly twice
  if (landingWaitersByPostKey.has(postKey)) return;

  landingWaitersByPostKey.set(postKey, new Set());
  requestMeasure(() => {
    const rect = card.getBoundingClientRect();
    const chromeEdges = measureChromeEdges(rect.left, rect.right);
    const sourceParts = measureParts(findParts(card), card);

    requestMutation(() => {
      const root = document.createElement('div');
      root.className = styles.flight;
      root.setAttribute('aria-hidden', 'true');
      const parts = sourceParts.map((measured) => {
        const part = createPart(measured.key, measured.frame);
        part.sourceCopy = createCopy(measured, measured.look!);
        part.from = measured.frame;
        part.element.appendChild(part.sourceCopy);
        root.appendChild(part.element);
        return part;
      });
      const clip: ChromeClip = {};
      clipUnderChrome(root, clip, chromeEdges);
      document.body.appendChild(root);
      parts.forEach((part) => applyPart(part, 0, 0, NO_SHIFT));
      addExtraClass(card, styles.flightSource);

      fly({
        card, postKey, root, parts, clip, left: rect.left, right: rect.right,
      });
    });
  });
}

function fly({
  card, postKey, root, parts, clip, left, right,
}: {
  card: HTMLElement;
  postKey: string;
  root: HTMLElement;
  parts: FlightPart[];
  clip: ChromeClip;
  left: number;
  right: number;
}) {
  const startedAt = Date.now();
  let takeoffAt: number | undefined;
  let postMessage: HTMLElement | undefined;
  // The composer of the chat the card flies to, which the card goes under. The chat that opens may give way to another
  // copy of it, so it is found again for each copy of the post.
  let composer: HTMLElement | undefined;
  let composerPostMessage: HTMLElement | undefined;
  let targetSeenAt = startedAt;
  let isTakingOff = false;
  // The spring has carried the post to its place once; from then on only its swing around the place moves the parts
  let hasReached = false;
  // The discussion's parts, found again only once its post is another or a part has left the document
  let targetContent: HTMLElement | undefined;
  let targetFound: FoundPart[] = [];
  const copiedTargetKeys = new Set<string>();

  animate(() => {
    const now = Date.now();
    const found = findPost(postKey);
    let targetParts: MeasuredPart[] | undefined;
    if (found) {
      if (found.message !== composerPostMessage || !composer?.isConnected) {
        composerPostMessage = found.message;
        composer = found.message.closest('[data-agent-conversation]')
          ?.querySelector<HTMLElement>('[data-agent-composer]') ?? undefined;
      }
      const rect = found.content.getBoundingClientRect();
      if (rect.width && rect.height) {
        targetSeenAt = now;
        if (found.content !== targetContent || targetFound.some(({ element }) => !element.isConnected)) {
          targetContent = found.content;
          targetFound = findParts(found.content);
          copiedTargetKeys.clear();
        }
        targetParts = measureParts(targetFound, card, copiedTargetKeys);
        targetParts.forEach(({ key }) => copiedTargetKeys.add(key));
        if (!postMessage) {
          postMessage = found.message;
          takeoffAt = now;
          isTakingOff = true;
        }
      }
    }

    if (takeoffAt === undefined || !targetParts) {
      if (takeoffAt === undefined && now - startedAt < HOLD_TIMEOUT) {
        const chromeEdges = measureChromeEdges(left, right, composer);
        requestMutation(() => clipUnderChrome(root, clip, chromeEdges));
        return true;
      }
      if (takeoffAt === undefined || now - targetSeenAt > LOST_TARGET_TIMEOUT) {
        dissolve(postKey, root, card, postMessage);
        return false;
      }
    }

    const time = (now - takeoffAt) / 1000;
    const progress = getSpringProgress(time);
    hasReached ||= progress >= 1;
    const turn = Math.min(1, time / TURN_DURATION);
    const chromeEdges = measureChromeEdges(left, right, composer);
    const swing = getSwing(parts);
    const swingDistance = Math.abs(progress - 1) * Math.hypot(swing.x, swing.y);
    const isLanded = time >= MAX_FLIGHT_DURATION
      || (hasReached && time >= TURN_DURATION && swingDistance < LANDING_DISTANCE);
    const pathProgress = hasReached ? 1 : progress;
    const offset = hasReached ? { x: swing.x * (progress - 1), y: swing.y * (progress - 1) } : NO_SHIFT;
    const measuredTargets = targetParts;
    const shouldHideTarget = isTakingOff;
    isTakingOff = false;

    requestMutation(() => {
      if (shouldHideTarget) addExtraClass(postMessage!, styles.flightTarget);
      if (isLanded) {
        land(postKey, root, card, postMessage!);
        return;
      }

      if (measuredTargets) updateTargets(root, parts, measuredTargets);
      clipUnderChrome(root, clip, chromeEdges);
      parts.forEach((part) => applyPart(part, pathProgress, turn, offset));
    });

    return !isLanded;
  }, requestMeasure);
}

// Gives each part its place in the discussion's post, with a copy of the discussion's part. A part only the
// discussion has comes in at its place, and one only the feed's post has fades out at its own, as both copies of a
// part that fades do.
function updateTargets(root: HTMLElement, parts: FlightPart[], targets: MeasuredPart[]) {
  targets.forEach((measured) => {
    const key = FADING_PART_KEYS.has(measured.key) ? `${measured.key}-arriving` : measured.key;
    let part = parts.find((candidate) => candidate.key === key);
    if (!part) {
      part = createPart(key, measured.frame);
      parts.push(part);
      root.appendChild(part.element);
    }
    part.to = measured.frame;
    if (!part.targetCopy && measured.look) {
      part.targetCopy = createCopy(measured, measured.look);
      part.targetCopy.style.opacity = '0';
      part.element.appendChild(part.targetCopy);
    }
  });
}

/**
 * The part's place by the share of its way `progress`, moved by the post's swing around its place `offset`, the size its
 * copies are scaled to, and their cross-fade by the share of the `turn`
 */
function applyPart(part: FlightPart, progress: number, turn: number, offset: MotionPoint) {
  const from = part.from ?? part.to!;
  const to = part.to ?? part.from!;
  const frame = interpolateFrame(from, to, progress);
  frame.left += offset.x;
  frame.top += offset.y;
  part.element.style.transform = `translate3d(${frame.left}px, ${frame.top}px, 0)`;
  const sourceOpacity = part.targetCopy || !part.to
    ? 1 - interpolateSmoothly(SOURCE_FADE_START, SOURCE_FADE_END, part.to ? turn : turn * 2)
    : 1;
  if (part.sourceCopy) {
    part.sourceCopy.style.opacity = String(part.from ? sourceOpacity : 0);
    if (part.isScaled) part.sourceCopy.style.transform = `scale(${frame.width / from.width})`;
  }
  if (part.targetCopy) {
    part.targetCopy.style.opacity = String(interpolateSmoothly(TARGET_FADE_START, TARGET_FADE_END, turn));
    if (part.isScaled) part.targetCopy.style.transform = `scale(${frame.width / to.width})`;
  }
}

/**
 * The post's swing past its place for the whole of its way: the way its headline, or the first part both posts have,
 * goes, shortened so the spring carries the post no further than `MAX_OVERSHOOT_DISTANCE`. Every part swings by it, so a
 * part with a longer way, as the time from under the avatar to the post's edge, does not swing further than the rest.
 */
function getSwing(parts: FlightPart[]): MotionPoint {
  const reference = parts.find(({ key, from, to }) => key === 'headline' && from && to)
    ?? parts.find(({ from, to }) => from && to);
  if (!reference) return NO_SHIFT;

  const x = reference.to!.left - reference.from!.left;
  const y = reference.to!.top - reference.from!.top;
  const scale = Math.min(1, MAX_OVERSHOOT_DISTANCE / (Math.hypot(x, y) * SPRING_PEAK_OVERSHOOT));
  return { x: x * scale, y: y * scale };
}

function createPart(key: string, frame: Frame): FlightPart {
  const element = document.createElement('div');
  element.className = styles.flightPart;
  // The avatar and the picture take the size of the place they pass through their copies' scale. Their box keeps the
  // size they start with, which a post that never shows shrinks them around.
  const isScaled = key === 'avatar' || key === 'picture';
  if (isScaled) {
    element.style.width = `${frame.width}px`;
    element.style.height = `${frame.height}px`;
  }
  return { key, element, isScaled };
}

function findParts(post: HTMLElement): FoundPart[] {
  const found: FoundPart[] = [];
  function add(key: string, element?: HTMLElement | null) {
    if (element) found.push({ key, element });
  }
  add('avatar', post.querySelector<HTMLElement>(`.${streamStyles.avatar}, .${streamStyles.digestTarget}`));
  add('time', post.querySelector<HTMLElement>('time'));
  add('author', post.querySelector<HTMLElement>(`.${styles.postAuthor}`));
  add('headline', post.querySelector<HTMLElement>('h3'));
  add('body', post.querySelector<HTMLElement>(`.${streamStyles.bodyFrame}`));
  add('picture', post.querySelector<HTMLElement>(`.${streamStyles.pictureFrame}`));
  post.querySelectorAll<HTMLElement>('[data-agent-news-digest-headline]').forEach((headline) => {
    add(`row-${headline.dataset.agentNewsDigestHeadline}`, headline.closest<HTMLElement>('[role="listitem"]'));
  });
  add('actions', post.querySelector<HTMLElement>(`.${streamStyles.actions}`));
  return found;
}

/**
 * Runs in a measure phase. The frames of the parts that show, with the look of those whose key `copiedKeys` lacks,
 * which is read once since it does not change on the way.
 */
function measureParts(found: FoundPart[], card: HTMLElement, copiedKeys?: Set<string>): MeasuredPart[] {
  return found.flatMap(({ key, element }) => {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return [];

    const frame = {
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    };
    if (copiedKeys?.has(key)) return [{ key, element, frame }];

    const style = getComputedStyle(element);
    return [{
      key,
      element,
      frame,
      look: {
        styles: COPIED_STYLES.map((property) => style.getPropertyValue(property)),
        pictures: Array.from(element.querySelectorAll('img'), (image) => measurePicture(image, card)),
      },
    }];
  });
}

/**
 * A copy of a part, in its own box, with the type it has where it stands. The box clips what the post folds away
 * around the part, such as a folded body's rest. Its pictures are drawn from ones already shown, since a new `img` may
 * load and decode the picture again first, with the placeholder in its place.
 */
function createCopy({ element, frame }: MeasuredPart, { styles: values, pictures }: CopyLook) {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[data-agent-news-digest-headline]').forEach((headline) => {
    headline.removeAttribute('data-agent-news-digest-headline');
  });
  copy.classList.add(styles.flightLayer);
  copy.style.width = `${frame.width}px`;
  copy.style.height = `${frame.height}px`;
  COPIED_STYLES.forEach((property, index) => copy.style.setProperty(property, values[index]));
  Array.from(copy.querySelectorAll('img')).forEach((image, index) => {
    const picture = pictures[index];
    const canvas = picture ? drawPicture(picture, image.className) : undefined;
    if (canvas) image.replaceWith(canvas);
  });
  return copy;
}

// The flight is clipped in window coordinates, so the clip stays put while both screens slide underneath it
function clipUnderChrome(root: HTMLElement, clip: ChromeClip, edges: ChromeEdges) {
  const { top, bottom, viewportHeight } = edges;
  if (
    clip.edges?.top === top && clip.edges.bottom === bottom && clip.edges.viewportHeight === viewportHeight
  ) {
    return;
  }

  clip.edges = edges;
  const headerFadeEnd = top + HEADER_FADE_DISTANCE;
  root.style.clipPath = `inset(${top}px 0 ${Math.max(0, viewportHeight - bottom)}px 0)`;
  root.style.maskImage = `linear-gradient(to bottom, transparent ${top}px, black ${headerFadeEnd}px,`
    + ` black ${Math.max(headerFadeEnd, bottom - COMPOSER_FADE_DISTANCE)}px, transparent ${bottom}px)`;
}

// Runs in a measure phase. The card goes under the composer of the chat it flies to, where that stands under the card.
function measureChromeEdges(left: number, right: number, composer?: HTMLElement): ChromeEdges {
  const viewportHeight = window.innerHeight;
  const composerRect = composer?.getBoundingClientRect();
  const isComposerUnder = composerRect && composerRect.width > 0 && composerRect.top < viewportHeight
    && composerRect.left < right && composerRect.right > left;

  return {
    top: getAgentHeaderBottom(left, right) ?? 0,
    bottom: isComposerUnder ? Math.max(0, composerRect.top) : viewportHeight,
    viewportHeight,
  };
}

// Runs in a measure phase. A picture may still be loading in the discussion while the card shows the same one.
function measurePicture(image: HTMLImageElement, card: HTMLElement): Picture | undefined {
  const source = [image, ...Array.from(card.querySelectorAll('img'))].find((candidate) => (
    candidate.src === image.src && candidate.complete && candidate.naturalWidth > 0
  ));
  if (!source || image.clientWidth <= 0 || image.clientHeight <= 0) return undefined;

  return { source, width: image.clientWidth, height: image.clientHeight };
}

// The loaded picture, drawn at once, as `object-fit: cover` lays it out; without a 2D context the copy keeps its `img`
function drawPicture({ source, width, height }: Picture, className: string) {
  const canvas = document.createElement('canvas');
  canvas.className = className;
  canvas.width = Math.round(width * window.devicePixelRatio);
  canvas.height = Math.round(height * window.devicePixelRatio);
  const scale = Math.max(canvas.width / source.naturalWidth, canvas.height / source.naturalHeight);
  const drawnWidth = source.naturalWidth * scale;
  const drawnHeight = source.naturalHeight * scale;
  const context = canvas.getContext('2d');
  if (!context) return undefined;

  context.imageSmoothingQuality = 'high';
  context.drawImage(
    source, (canvas.width - drawnWidth) / 2, (canvas.height - drawnHeight) / 2, drawnWidth, drawnHeight,
  );
  return canvas;
}

/** Calls `onLanded` once the card flying to the post has turned into it, or at once when none is flying */
export function waitForAgentNewsCardLanding(postKey: string, onLanded: NoneToVoidFunction) {
  const waiters = landingWaitersByPostKey.get(postKey);
  if (!waiters) {
    onLanded();
    return undefined;
  }

  waiters.add(onLanded);
  return () => {
    waiters.delete(onLanded);
  };
}

export function getIsAgentNewsCardFlying(postKey: string) {
  return landingWaitersByPostKey.has(postKey);
}

// The post shows at once under the card that turned into it
function land(postKey: string, root: HTMLElement, card: HTMLElement, postMessage: HTMLElement) {
  root.remove();
  removeExtraClass(postMessage, styles.flightTarget);
  removeExtraClass(card, styles.flightSource);
  finishFlight(postKey);
}

function dissolve(postKey: string, root: HTMLElement, card: HTMLElement, postMessage?: HTMLElement) {
  requestMutation(() => {
    addExtraClass(root, styles.flightDissolving);
    if (postMessage) removeExtraClass(postMessage, styles.flightTarget);
    finishFlight(postKey);
  });
  window.setTimeout(() => {
    requestMutation(() => {
      root.remove();
      removeExtraClass(card, styles.flightSource);
    });
  }, DISSOLVE_DURATION);
}

function finishFlight(postKey: string) {
  const waiters = landingWaitersByPostKey.get(postKey);
  landingWaitersByPostKey.delete(postKey);
  waiters?.forEach((onLanded) => onLanded());
}

// The last copy is the chat coming in, should the one going out still show the same post
function findPost(postKey: string) {
  const messages = document.querySelectorAll<HTMLElement>(`[data-agent-news-post-key="${CSS.escape(postKey)}"]`);
  const message = messages[messages.length - 1];
  const content = message?.querySelector<HTMLElement>('[data-agent-news-post-content]');
  return message && content ? { message, content } : undefined;
}

function getSpringProgress(time: number) {
  const oscillation = Math.cos(SPRING_DAMPED_FREQUENCY * time)
    + (SPRING_DECAY / SPRING_DAMPED_FREQUENCY) * Math.sin(SPRING_DAMPED_FREQUENCY * time);
  return 1 - Math.exp(-SPRING_DECAY * time) * oscillation;
}

function interpolateFrame(from: Frame, to: Frame, progress: number): Frame {
  return {
    left: from.left + (to.left - from.left) * progress,
    top: from.top + (to.top - from.top) * progress,
    width: from.width + (to.width - from.width) * progress,
    height: from.height + (to.height - from.height) * progress,
  };
}

function interpolateSmoothly(edgeStart: number, edgeEnd: number, value: number) {
  const progress = clamp((value - edgeStart) / (edgeEnd - edgeStart), 0, 1);
  return progress * progress * (3 - 2 * progress);
}
