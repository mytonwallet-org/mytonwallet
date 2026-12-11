import { requestMutation } from '../../../lib/fasterdom/fasterdom';
import { ATTACHMENT_CLASS, SPIN_CARD_CLASS, SPIN_COIN_CLASS } from './spinClasses';
import { copyCanvases } from './transitionParts';

export const FLIGHT_TRAVEL = 620;
export const FLIGHT_STAGGER = 60;
// The toast starts to open this long before the last asset lands
export const TOAST_AHEAD = 340;
// Room around an asset in its still for what is drawn outside its box, such as a chain badge or a ring
const STILL_MARGIN_SHARE = 0.15;
const MIN_STILL_MARGIN = 2;
const PATH_SAMPLES = 24;
const MAX_RISE = 56;
const RISE_SHARE = 0.18;
const CONTROL_SHARE = 0.15;
const PATH_EASING = 'cubic-bezier(0.45, 0, 0.2, 1)';
// Size in px, spin in rad/s
const PIECE_SIZE = 4;
const PIECE_SIZE_VARIANCE = 0.3;
const PIECE_COPIES = 2;
const PIECE_MAX_SPIN = 6;
// Times in seconds, speed in px/s, spread as a share of the picture width, fade as opacity lost per second
const PIECE_BIRTH_SPAN = 0.06;
const PIECE_SPREAD_SHARE = 0.6;
const PIECE_SPEED = 55;
const PIECE_SPEED_VARIANCE = 25;
const PIECE_LIFE = 0.6;
const PIECE_LIFE_VARIANCE = 0.2;
const PIECE_FADE_RATE = 1.2;
const PIECES_PER_ASSET = 5;
const PIECES_ACROSS = 6;
const MIN_PIECE_SIDE = 4;
const PIECE_DISTANCE_SHARE = 0.22;
const PIECE_MIN_DISTANCE = 0.3;
const PIECE_FALLBACK_REACH = 24;
const SCATTER_CANVAS_SIZE = 300;
const MAX_PIXEL_RATIO = 2;
const SCATTER_DURATION = 1000;
// Match the end of the swell and the easing of the shrink in `animateFlight`
const ROW_HOLD = 0.2;
const ROW_EASING = 'cubic-bezier(0.5, 0, 0.25, 1)';
// Share of the toast height, or of the header height when the header is lower
const COLLAPSE_HEIGHT_SHARE = 0.9;
// Keeps every corner arc in the path, so `clip-path` can animate between two paths
const MIN_PATH_CORNER = 0.01;

type Point = { x: number; y: number };

export interface Piece {
  image?: HTMLImageElement;
  color?: string;
  x: number;
  y: number;
  side: number;
}

/** `rect` is relative to the still */
interface RowPart {
  element: HTMLElement;
  rect: DOMRect;
  radius: number;
  ring: number;
}

export interface PictureIcon {
  rect: DOMRect;
  radius: number;
  ring: number;
}

export interface AssetStill {
  element: HTMLElement;
  rect: DOMRect;
  margin: number;
  /** Only for two or more overlapping assets */
  row?: RowPart[];
  source: HTMLElement;
  attachments: HTMLElement[];
  attachmentSources: HTMLElement[];
}

/** Overlapping assets share one still, and each other asset gets its own */
export function makeAssetStills(header: HTMLElement): AssetStill[] {
  const assets = Array.from(header.querySelectorAll<HTMLElement>(`.${SPIN_COIN_CLASS}, .${SPIN_CARD_CLASS}`));
  const groups: { rect: DOMRect; members: HTMLElement[] }[] = [];
  assets.forEach((asset) => {
    const rect = asset.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const last = groups[groups.length - 1];
    if (last && intersects(inset(last.rect, 1), rect)) {
      last.rect = union(last.rect, rect);
      last.members.push(asset);
    } else {
      groups.push({ rect, members: [asset] });
    }
  });

  // The ring style needs the coin as a sibling, which the copy lacks, so the computed `boxShadow` is copied
  const attachments = Array.from(header.querySelectorAll<HTMLElement>(`.${ATTACHMENT_CLASS}`))
    .map((element) => ({
      element, rect: element.getBoundingClientRect(), boxShadow: getComputedStyle(element).boxShadow,
    }))
    .filter(({ rect }) => rect.width && rect.height);

  return groups.map(({ rect, members }) => {
    const margin = Math.max(MIN_STILL_MARGIN, Math.min(rect.width, rect.height) * STILL_MARGIN_SHARE);
    const area = new DOMRect(rect.left - margin, rect.top - margin, rect.width + margin * 2, rect.height + margin * 2);
    const element = document.createElement('div');
    Object.assign(element.style, {
      position: 'fixed',
      left: `${area.left}px`,
      top: `${area.top}px`,
      width: `${area.width}px`,
      height: `${area.height}px`,
      pointerEvents: 'none',
    });
    const copyInto = (source: HTMLElement, sourceRect: DOMRect) => {
      const copy = source.cloneNode(true) as HTMLElement;
      copyCanvases(source, copy);
      Object.assign(copy.style, {
        position: 'absolute',
        left: `${sourceRect.left - area.left}px`,
        top: `${sourceRect.top - area.top}px`,
        width: `${sourceRect.width}px`,
        height: `${sourceRect.height}px`,
        margin: '0',
        rotate: 'none',
        visibility: 'visible',
      });
      element.append(copy);
      return copy;
    };
    const row = members.map((member) => {
      const memberRect = member.getBoundingClientRect();
      const style = getComputedStyle(member);

      return {
        element: copyInto(member, memberRect),
        rect: new DOMRect(memberRect.left - area.left, memberRect.top - area.top, memberRect.width, memberRect.height),
        radius: getCornerRadius(style, memberRect),
        ring: getRingWidth(style),
      };
    });
    const ownAttachments = attachments.filter(({ rect: attachmentRect }) => intersects(rect, attachmentRect));

    return {
      element,
      rect: area,
      margin,
      row: row.length > 1 ? row : undefined,
      source: members[0],
      attachments: ownAttachments.map(({ element: source, rect: sourceRect, boxShadow }) => {
        const copy = copyInto(source, sourceRect);
        copy.style.boxShadow = boxShadow;
        return copy;
      }),
      attachmentSources: ownAttachments.map(({ element: source }) => source),
    };
  });
}

export function getFlyingAssets(header: HTMLElement) {
  return Array.from(header.querySelectorAll<HTMLElement>(`.${SPIN_COIN_CLASS}, .${SPIN_CARD_CLASS}`));
}

export function animateFlight(still: AssetStill, target: DOMRect, delay: number) {
  const { element, rect, margin } = still;
  const start = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const end = { x: target.left + target.width / 2, y: target.top + target.height / 2 };
  const scale = target.height / Math.max(rect.height - margin * 2, 1);
  const rise = Math.min(MAX_RISE, Math.abs(end.y - start.y) * RISE_SHARE);
  const control = { x: start.x + (end.x - start.x) * CONTROL_SHARE, y: Math.min(start.y, end.y) - rise };
  const points = samplePacedQuadratic(start, control, end);
  const timing = { duration: FLIGHT_TRAVEL, delay, fill: 'both' as const };

  return [
    // The points are evenly spaced along the path, so only the easing sets the speed
    element.animate(points.map(({ x, y }) => ({ translate: `${x - start.x}px ${y - start.y}px` })), {
      ...timing, easing: PATH_EASING,
    }),
    element.animate([
      { offset: 0, scale: '1', easing: 'ease-out' },
      { offset: 0.2, scale: '1.06', easing: 'cubic-bezier(0.5, 0, 0.25, 1)' },
      { offset: 1, scale: String(scale) },
    ], timing),
    element.animate([
      { offset: 0, rotate: '0rad', easing: 'ease-in-out' },
      { offset: 0.4, rotate: '-0.2rad', easing: 'ease-in-out' },
      { offset: 0.8, rotate: '0.08rad', easing: 'ease-in-out' },
      { offset: 1, rotate: '0rad' },
    ], timing),
  ];
}

/**
 * Each part is a whole copy of its asset with the next asset and its ring cut out, so the parts can move apart and
 * still show their full pictures
 */
export function animateRow(still: AssetStill, target: DOMRect, icons: PictureIcon[], delay: number) {
  const { row, rect, margin } = still;
  if (!row || icons.length !== row.length) return [];

  // Still pixels per toast pixel
  const scale = Math.max(rect.height - margin * 2, 1) / Math.max(target.height, 1);
  const pictureCenter = { x: target.left + target.width / 2, y: target.top + target.height / 2 };
  // End positions and radii in still coordinates
  const ends = row.map((part, index) => {
    const icon = icons[index].rect;
    const x = rect.width / 2 + (icon.left + icon.width / 2 - pictureCenter.x) * scale - part.rect.width / 2;
    const y = rect.height / 2 + (icon.top + icon.height / 2 - pictureCenter.y) * scale - part.rect.height / 2;

    return { x, y, radius: icons[index].radius * scale };
  });

  const timing = { duration: FLIGHT_TRAVEL, delay, fill: 'both' as const };
  const shrink = <T extends string>(property: string, from: T, to: T): Keyframe[] => [
    { offset: 0, [property]: from },
    { offset: ROW_HOLD, [property]: from, easing: ROW_EASING },
    { offset: 1, [property]: to },
  ];

  return row.flatMap((part, index) => {
    const { element, rect: box } = part;
    const next = row[index + 1];
    const buildClip = (radius: number, hole?: { x: number; y: number; radius: number; ring: number }) => {
      const own = buildRoundedPath(0, 0, box.width, box.height, radius);
      if (!hole || !next) return `path(${JSON.stringify(own)})`;

      const { x, y, ring } = hole;
      const around = buildRoundedPath(
        x - ring, y - ring, next.rect.width + ring * 2, next.rect.height + ring * 2, hole.radius + ring,
      );
      return `path(evenodd, ${JSON.stringify(`${own} ${around}`)})`;
    };
    const startClip = buildClip(part.radius, next && {
      x: next.rect.left - box.left, y: next.rect.top - box.top, radius: next.radius, ring: next.ring,
    });
    const endClip = buildClip(ends[index].radius, next && {
      x: ends[index + 1].x - ends[index].x,
      y: ends[index + 1].y - ends[index].y,
      radius: ends[index + 1].radius,
      ring: icons[index + 1].ring * scale,
    });
    Object.assign(element.style, { boxShadow: 'none', borderRadius: '0' });

    return [
      element.animate(shrink('clipPath', startClip, endClip), timing),
      element.animate(shrink(
        'translate', '0px 0px', `${ends[index].x - box.left}px ${ends[index].y - box.top}px`,
      ), timing),
    ];
  });
}

export function scatter(container: HTMLElement, point: Point, spread: number, pieces: Piece[]) {
  if (!pieces.length) return undefined;

  const pixelRatio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.width = SCATTER_CANVAS_SIZE * pixelRatio;
  canvas.height = SCATTER_CANVAS_SIZE * pixelRatio;
  // Over the toast background and under its content
  Object.assign(canvas.style, {
    position: 'absolute',
    zIndex: '-1',
    left: `${point.x - SCATTER_CANVAS_SIZE / 2}px`,
    top: `${point.y - SCATTER_CANVAS_SIZE / 2}px`,
    width: `${SCATTER_CANVAS_SIZE}px`,
    height: `${SCATTER_CANVAS_SIZE}px`,
    pointerEvents: 'none',
  });
  const context = canvas.getContext('2d');
  if (!context) return undefined;

  context.scale(pixelRatio, pixelRatio);
  const radius = (spread * PIECE_SPREAD_SHARE) / 2;
  const particles = pieces.flatMap((piece) => Array.from({ length: PIECE_COPIES }, () => {
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.sqrt(Math.random()) * radius;
    const direction = Math.random() * Math.PI * 2;
    const speed = PIECE_SPEED + (Math.random() * 2 - 1) * PIECE_SPEED_VARIANCE;
    return {
      piece,
      born: Math.random() * PIECE_BIRTH_SPAN,
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance,
      vx: Math.cos(direction) * speed,
      vy: Math.sin(direction) * speed,
      life: PIECE_LIFE + (Math.random() * 2 - 1) * PIECE_LIFE_VARIANCE,
      size: PIECE_SIZE * (1 + (Math.random() * 2 - 1) * PIECE_SIZE_VARIANCE),
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() * 2 - 1) * PIECE_MAX_SPIN,
    };
  }));
  container.prepend(canvas);

  let isStopped = false;
  const stop = () => {
    if (isStopped) return;
    isStopped = true;
    requestMutation(() => canvas.remove());
  };
  const startedAt = performance.now();
  const draw = (now: number) => {
    if (isStopped) return;

    const time = (now - startedAt) / 1000;
    context.clearRect(0, 0, SCATTER_CANVAS_SIZE, SCATTER_CANVAS_SIZE);
    particles.forEach((particle) => {
      const age = time - particle.born;
      if (age < 0 || age > particle.life) return;

      const size = particle.size * (1 - age / particle.life);
      const alpha = 1 - PIECE_FADE_RATE * age;
      if (size <= 0 || alpha <= 0) return;

      const { piece } = particle;
      context.save();
      context.globalAlpha = alpha;
      context.translate(
        SCATTER_CANVAS_SIZE / 2 + particle.x + particle.vx * age,
        SCATTER_CANVAS_SIZE / 2 + particle.y + particle.vy * age,
      );
      context.rotate(particle.angle + particle.spin * age);
      if (piece.image) {
        context.drawImage(piece.image, piece.x, piece.y, piece.side, piece.side, -size / 2, -size / 2, size, size);
      } else {
        context.fillStyle = piece.color!;
        context.fillRect(-size / 2, -size / 2, size, size);
      }
      context.restore();
    });

    if (now - startedAt < SCATTER_DURATION) {
      requestAnimationFrame(draw);
    } else {
      stop();
    }
  };
  requestAnimationFrame(draw);

  return stop;
}

/** Pieces come from near the middle of the image, where a round icon has color */
export function cutPieces(still: HTMLElement): Piece[] {
  const image = still.querySelector('img');
  const isLoaded = Boolean(image?.complete && image.naturalWidth && image.naturalHeight);
  const width = isLoaded ? image!.naturalWidth : PIECE_FALLBACK_REACH;
  const height = isLoaded ? image!.naturalHeight : PIECE_FALLBACK_REACH;
  const color = isLoaded ? undefined : getFallbackColor(still);
  if (!isLoaded && !color) return [];

  const reach = Math.min(width, height);
  const side = Math.max(MIN_PIECE_SIDE, Math.round(reach / PIECES_ACROSS));
  const turn = Math.random() * Math.PI * 2;

  return Array.from({ length: PIECES_PER_ASSET }, (_, index) => {
    const angle = turn + (index / PIECES_PER_ASSET) * Math.PI * 2;
    const distance = reach * PIECE_DISTANCE_SHARE * (PIECE_MIN_DISTANCE + Math.random() * (1 - PIECE_MIN_DISTANCE));
    return {
      image: isLoaded ? image! : undefined,
      color,
      x: Math.round(width / 2 + Math.cos(angle) * distance - side / 2),
      y: Math.round(height / 2 + Math.sin(angle) * distance - side / 2),
      side,
    };
  });
}

function getFallbackColor(still: HTMLElement) {
  for (const element of Array.from(still.querySelectorAll<HTMLElement>('*'))) {
    const { backgroundColor } = getComputedStyle(element);
    if (backgroundColor && backgroundColor !== 'transparent' && !backgroundColor.endsWith(', 0)')) {
      return backgroundColor;
    }
  }

  return undefined;
}

export function getCornerRadius(style: CSSStyleDeclaration, rect: DOMRect) {
  const value = style.borderTopLeftRadius;
  const radius = parseFloat(value) || 0;

  return value.endsWith('%') ? (radius / 100) * Math.min(rect.width, rect.height) : radius;
}

/** The ring is a `box-shadow` spread, which is its fourth length */
export function getRingWidth(style: CSSStyleDeclaration) {
  const lengths = style.boxShadow.match(/-?[\d.]+px/g);

  return lengths && lengths.length >= 4 ? Math.max(0, parseFloat(lengths[3])) : 0;
}

function buildRoundedPath(x: number, y: number, width: number, height: number, radius: number) {
  const cornerRadius = Math.max(
    MIN_PATH_CORNER, Math.min(radius, width / 2 - MIN_PATH_CORNER, height / 2 - MIN_PATH_CORNER),
  );
  const right = x + width;
  const bottom = y + height;
  const round = (value: number) => Number(value.toFixed(2));
  const arc = `A ${round(cornerRadius)} ${round(cornerRadius)} 0 0 1`;
  const innerLeft = round(x + cornerRadius);
  const innerTop = round(y + cornerRadius);
  const innerRight = round(right - cornerRadius);
  const innerBottom = round(bottom - cornerRadius);

  return `M ${innerLeft} ${round(y)} H ${innerRight} ${arc} ${round(right)} ${innerTop} `
    + `V ${innerBottom} ${arc} ${innerRight} ${round(bottom)} H ${innerLeft} `
    + `${arc} ${round(x)} ${innerBottom} V ${innerTop} ${arc} ${innerLeft} ${round(y)} Z`;
}

/** The flyer scales from its bottom edge, so that edge moves to half the new height below the toast middle */
export function getCollapseKeyframes(header: DOMRect, toast: DOMRect): Keyframe[] {
  const scale = Math.min(1, toast.height / Math.max(header.height, 1)) * COLLAPSE_HEIGHT_SHARE;
  const dx = toast.left + toast.width / 2 - (header.left + header.width / 2);
  const dy = toast.top + toast.height / 2 - header.bottom + (scale * header.height) / 2;

  return [
    { translate: '0 0', scale: '1', opacity: 1 },
    { translate: `${dx}px ${dy}px`, scale: String(scale), opacity: 0 },
  ];
}

function samplePacedQuadratic(start: Point, control: Point, end: Point) {
  const fine = Array.from({ length: PATH_SAMPLES * 8 + 1 }, (_, index) => {
    const t = index / (PATH_SAMPLES * 8);
    const u = 1 - t;
    return {
      x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
      y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
    };
  });
  const lengths = [0];
  for (let index = 1; index < fine.length; index++) {
    lengths.push(lengths[index - 1] + Math.hypot(fine[index].x - fine[index - 1].x, fine[index].y - fine[index - 1].y));
  }
  const total = lengths[lengths.length - 1];
  if (!total) return [start, end];

  let cursor = 0;
  return Array.from({ length: PATH_SAMPLES + 1 }, (_, index) => {
    const target = (total * index) / PATH_SAMPLES;
    while (cursor < lengths.length - 2 && lengths[cursor + 1] < target) cursor++;
    const span = lengths[cursor + 1] - lengths[cursor] || 1;
    const share = (target - lengths[cursor]) / span;
    return {
      x: fine[cursor].x + (fine[cursor + 1].x - fine[cursor].x) * share,
      y: fine[cursor].y + (fine[cursor + 1].y - fine[cursor].y) * share,
    };
  });
}

function intersects(a: DOMRect, b: DOMRect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function inset(rect: DOMRect, amount: number) {
  return new DOMRect(rect.left + amount, rect.top + amount, rect.width - amount * 2, rect.height - amount * 2);
}

function union(a: DOMRect, b: DOMRect) {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return new DOMRect(left, top, Math.max(a.right, b.right) - left, Math.max(a.bottom, b.bottom) - top);
}
