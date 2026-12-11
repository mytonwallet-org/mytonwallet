import type { SuccessToastTone } from '../../../global/types';

import { requestMutation } from '../../../lib/fasterdom/fasterdom';
import { ROUNDED_RECT_GLSL } from '../../agent/helpers/agentEdgeGlowRenderer';
import linkWebGlProgram from '../../agent/helpers/linkWebGlProgram';

// Each light is drawn once into strips along the edges, and only compositor animations move and fade them, so they
// stay smooth while the main thread is busy

/** How far in from the rounded edge the light reaches, in CSS pixels */
const DEPTH = 32;
const MAX_PIXEL_RATIO = 2;
const COS_45_DEGREES = 0.7071;
const BRIGHT_BOOST = 1.6;
export const CALM_IN_DURATION = 700;
const CALM_OUT_DURATION = 400;
// One spread of the bell, as a share of the height down the sides and of the width along the bottom
const DOWN_SPREAD = 0.08;
const ALONG_SPREAD = 0.12;
// In CSS pixels above the bottom edge, where the bands along the bottom take over from the band down the sides
const HANDOVER = 70;
const WAVE_SAMPLES = 60;
// The band mask is a bell three spreads wide on each side
const BELL_STOPS = 12;

// The same colors as `.glow_*` in `SuccessToast.module.scss`
const TONE_COLORS: Record<SuccessToastTone, [string, string]> = {
  blue: ['#72D5FD', '#2A9EF1'],
  red: ['#FF885E', '#FF516A'],
  green: ['#A0DE7E', '#54CB68'],
  indigo: ['#82B1FF', '#665FFF'],
};

const VERTEX_SHADER = `
attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 u_size;
uniform vec2 u_origin;
uniform vec2 u_stripSize;
uniform float u_pixelRatio;
uniform float u_radius;
uniform float u_boost;
uniform vec3 u_first;
uniform vec3 u_second;

const float DEPTH = ${DEPTH.toFixed(1)};

${ROUNDED_RECT_GLSL}

void main() {
  vec2 xy = vec2(gl_FragCoord.x, u_stripSize.y * u_pixelRatio - gl_FragCoord.y) / u_pixelRatio + u_origin;
  vec2 halfSize = u_size * 0.5;
  float edgeDistance = getRoundedRectDistance(xy - halfSize, halfSize, u_radius);
  float inset = max(-edgeDistance, 0.0);
  if (inset >= DEPTH) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float down = clamp(xy.y / u_size.y, 0.0, 1.0);
  float level = 0.3 + u_boost;
  float first = (1.0 - 0.7 * down) * level;
  float second = (0.3 + 0.7 * down) * level;
  float sum = first + second;

  float fromSide = min(xy.x, u_size.x - xy.x);
  float nearSide = exp(-max(fromSide, 0.0) / 120.0);
  float base = 0.3 + 0.45 * down * down + 0.175 * nearSide;
  float intensity = base * (0.25 + 1.5 * sum);

  vec3 tint = (u_first * first + u_second * second + 0.06 * (u_first + u_second)) / (sum + 0.12);
  float core = exp(-inset * inset / (2.0 * 0.9 * 0.9));
  float bloom = exp(-inset / 4.5);
  float haze = 0.4 * exp(-inset / 13.0);
  float fade = 1.0 - smoothstep(0.6 * DEPTH, DEPTH, inset);
  float glow = (bloom + haze) * intensity;
  float coreAlpha = clamp(core * intensity, 0.0, 1.0);
  float glowAlpha = clamp(glow * fade, 0.0, 0.9);
  vec3 coreColor = mix(tint, vec3(1.0), clamp(0.5 + 0.4 * intensity, 0.0, 0.92));
  vec3 glowColor = mix(tint, vec3(1.0), clamp((glow - 0.9) * 0.5, 0.0, 0.5));
  vec3 color = coreColor * coreAlpha + glowColor * glowAlpha * (1.0 - coreAlpha);
  float alpha = coreAlpha + glowAlpha * (1.0 - coreAlpha);
  // Smooths the rounded edge over one device pixel
  float edge = clamp(0.5 - edgeDistance * u_pixelRatio, 0.0, 1.0);
  gl_FragColor = vec4(color, alpha) * edge;
}
`;

interface Strip {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LightShape {
  width: number;
  height: number;
  radius: number;
  pixelRatio: number;
  colors: [number[], number[]];
}

interface EdgeLight {
  element: HTMLElement;
  /** The element leaves the document once the animations end */
  play: (options: { fadeOutAt: number; waveAt: number; waveDuration: number }) => Animation[];
  /** Stops drawing and releases the GPU context */
  stop: NoneToVoidFunction;
}

interface Painter {
  draw: (shape: LightShape, strip: Strip, boost: number, targets: HTMLCanvasElement[]) => void;
  getIsLost: () => boolean;
  release: NoneToVoidFunction;
}

interface DrawnLight {
  key: string;
  calm: HTMLCanvasElement[];
  bright?: HTMLCanvasElement[];
}

const WARM_UP_SHAPE: LightShape = { width: 1, height: 1, radius: 0, pixelRatio: 1, colors: [[0, 0, 0], [0, 0, 0]] };
const WARM_UP_STRIP: Strip = { x: 0, y: 0, width: 1, height: 1 };

let warmPainter: Painter | undefined;
let warmUpCount = 0;
let lastDrawnLight: DrawnLight | undefined;

/**
 * Sets up the GPU drawing and draws once, so the first light does not wait for the GPU to start. The next light takes
 * the prepared drawing. Returns the function that releases it.
 */
export function warmUpEdgeLight() {
  warmUpCount++;
  if (!warmPainter) {
    warmPainter = createPainter();
    warmPainter?.draw(WARM_UP_SHAPE, WARM_UP_STRIP, 0, [document.createElement('canvas')]);
  }

  return () => {
    warmUpCount--;
    if (warmUpCount || !warmPainter) return;

    warmPainter.release();
    warmPainter = undefined;
  };
}

/** Returns `undefined` where WebGL can't draw the light */
export function createEdgeLight(
  width: number, height: number, radius: number, tone: SuccessToastTone, noWave?: boolean,
): EdgeLight | undefined {
  const pixelRatio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
  const strips = buildStrips(width, height, radius);
  const key = [width, height, radius, pixelRatio, tone].join();
  const drawnLight = lastDrawnLight?.key === key && (noWave || lastDrawnLight.bright) ? lastDrawnLight : undefined;
  const painter = drawnLight ? undefined : takeWarmPainter() ?? createPainter();
  if (!drawnLight && !painter) return undefined;

  const calm = createStripCanvases(strips, pixelRatio);
  const bright = createStripCanvases(strips, pixelRatio);
  const leftCopies = createStripCanvases(strips, pixelRatio);
  const rightCopies = createStripCanvases(strips, pixelRatio);

  const element = document.createElement('div');
  const calmLayer = createLayer(width, height, calm);
  const brightLayer = document.createElement('div');
  setStyle(brightLayer, { position: 'absolute', inset: '0', opacity: '0' });

  // One band moves down the sides and fades out near the bottom, where two bands moving in along the bottom fade in, so
  // the light is never cut off
  const downHeight = height * DOWN_SPREAD * 6;
  const alongWidth = width * ALONG_SPREAD * 6;
  const alongHeight = HANDOVER + 60;
  const downFade = createFade(`linear-gradient(to bottom, #000 0, #000 ${height - HANDOVER - 40}px, `
    + `transparent ${height - HANDOVER + 20}px)`);
  const alongFade = createFade(`linear-gradient(to bottom, transparent 0, transparent ${height - HANDOVER - 60}px, `
    + `#000 ${height - HANDOVER}px)`);
  const downBand = createBand(width, downHeight, 'to bottom', bright, width, height);
  const leftBand = createBand(alongWidth, alongHeight, 'to right', leftCopies, width, height);
  const rightBand = createBand(alongWidth, alongHeight, 'to right', rightCopies, width, height);
  downFade.append(downBand.element);
  alongFade.append(leftBand.element, rightBand.element);
  brightLayer.append(downFade, alongFade);

  setStyle(element, { position: 'absolute', inset: '0', overflow: 'hidden' });
  element.append(calmLayer, brightLayer);

  let frame: number | undefined;
  let timeout: number | undefined;
  if (drawnLight) {
    copyStrips(drawnLight.calm, [calm]);
    if (!noWave) copyStrips(drawnLight.bright!, [bright, leftCopies, rightCopies]);
  } else {
    const shape: LightShape = {
      width, height, radius, pixelRatio, colors: TONE_COLORS[tone].map(parseColor) as [number[], number[]],
    };
    // Reading a drawing back from the GPU blocks the main thread, so one strip is drawn per frame, just after it
    // paints, calm strips first. All of them are ready before the light is seen, as it fades in over
    // `CALM_IN_DURATION`.
    const steps = [
      ...strips.map((strip, index) => () => painter!.draw(shape, strip, 0, [calm[index]])),
      ...(noWave ? [] : strips.map((strip, index) => () => (
        painter!.draw(shape, strip, BRIGHT_BOOST, [bright[index], leftCopies[index], rightCopies[index]])
      ))),
    ];
    const drawNext = () => {
      frame = requestAnimationFrame(() => {
        timeout = window.setTimeout(() => {
          steps.shift()!();
          if (steps.length) {
            drawNext();
          } else {
            painter!.release();
            lastDrawnLight = { key, calm, bright: noWave ? undefined : bright };
          }
        });
      });
    };
    drawNext();
  }

  return {
    element,
    stop() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      painter?.release();
    },
    play({ fadeOutAt, waveAt, waveDuration }) {
      const total = fadeOutAt + CALM_OUT_DURATION;
      const animations = [calmLayer.animate([
        { offset: 0, opacity: 0, easing: 'ease-in-out' },
        { offset: CALM_IN_DURATION / total, opacity: 1, easing: 'ease-in-out' },
        { offset: fadeOutAt / total, opacity: 1, easing: 'ease-in-out' },
        { offset: 1, opacity: 0 },
      ], { duration: total, fill: 'forwards' })];

      if (waveDuration) {
        const states = getWaveStates();
        const timing: KeyframeAnimationOptions = { duration: waveDuration, delay: waveAt, fill: 'both' };
        const distances = states.map(({ share }) => getWaveDistance(share, width, height));
        const bottomTop = height - alongHeight;
        const inwards = distances.map((distance) => distance - (height - HANDOVER));
        animations.push(
          brightLayer.animate(states.map(({ strength }) => ({ opacity: strength })), timing),
          ...downBand.move(distances.map((distance) => [0, distance - downHeight / 2]), timing),
          ...leftBand.move(inwards.map((inward) => [inward - alongWidth / 2, bottomTop]), timing),
          ...rightBand.move(inwards.map((inward) => [width - inward - alongWidth / 2, bottomTop]), timing),
        );
      }

      Promise.all(animations.map((animation) => animation.finished)).then(() => {
        requestMutation(() => element.remove());
      }, () => undefined);

      return animations;
    },
  };
}

/** `share` is the part of the way from above the top edge to the middle of the bottom edge, `strength` the opacity */
export function getWaveStates() {
  return Array.from({ length: WAVE_SAMPLES + 1 }, (_, index) => {
    const progress = index / WAVE_SAMPLES;
    return {
      share: smootherstep(progress / 0.75),
      strength: smootherstep(progress / 0.15) * (1 - smootherstep((progress - 0.75) / 0.25)),
    };
  });
}

// Distance down from the top edge, which past `HANDOVER` goes on as the distance in from the bottom corners
export function getWaveDistance(share: number, width: number, height: number) {
  const start = -height * DOWN_SPREAD * 3;
  const end = height - HANDOVER + width / 2;

  return start + share * (end - start);
}

export function getToneColors(tone: SuccessToastTone) {
  return TONE_COLORS[tone];
}

function smootherstep(value: number) {
  const x = Math.min(Math.max(value, 0), 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

// The strips are deep enough to hold the light where it curves along a rounded corner
function buildStrips(width: number, height: number, radius: number): Strip[] {
  const innerRadius = Math.max(0, radius - DEPTH);
  const depth = Math.ceil(Math.max(DEPTH, radius - innerRadius * COS_45_DEGREES)) + 2;
  const sideHeight = Math.max(0, height - depth * 2);

  return [
    { x: 0, y: 0, width, height: Math.min(depth, height) },
    { x: Math.max(0, width - depth), y: depth, width: Math.min(depth, width), height: sideHeight },
    { x: 0, y: Math.max(0, height - depth), width, height: Math.min(depth, height) },
    { x: 0, y: depth, width: Math.min(depth, width), height: sideHeight },
  ].filter((strip) => strip.width > 0 && strip.height > 0);
}

function takeWarmPainter() {
  const painter = warmPainter;
  warmPainter = undefined;
  if (!painter?.getIsLost()) return painter;

  painter.release();
  return undefined;
}

function createPainter(): Painter | undefined {
  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return undefined;

  const program = linkWebGlProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
  if (!program) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return undefined;
  }

  const buffer = gl.createBuffer();
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const positionLocation = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  gl.clearColor(0, 0, 0, 0);
  let isReleased = false;

  return {
    // Copied in the same task, as WebGL clears the drawing after the frame
    draw({
      width, height, radius, pixelRatio, colors,
    }, strip, boost, targets) {
      if (isReleased) return;

      glCanvas.width = Math.max(1, Math.ceil(strip.width * pixelRatio));
      glCanvas.height = Math.max(1, Math.ceil(strip.height * pixelRatio));
      gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      gl.uniform2f(uniform('u_size'), width, height);
      gl.uniform1f(uniform('u_pixelRatio'), pixelRatio);
      gl.uniform1f(uniform('u_radius'), Math.min(radius, width / 2, height / 2));
      gl.uniform3f(uniform('u_first'), colors[0][0], colors[0][1], colors[0][2]);
      gl.uniform3f(uniform('u_second'), colors[1][0], colors[1][1], colors[1][2]);
      gl.uniform1f(uniform('u_boost'), boost);
      gl.uniform2f(uniform('u_origin'), strip.x, strip.y);
      gl.uniform2f(uniform('u_stripSize'), strip.width, strip.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      targets.forEach((target) => target.getContext('2d')?.drawImage(glCanvas, 0, 0));
    },
    getIsLost() {
      return gl.isContextLost();
    },
    release() {
      if (isReleased) return;

      isReleased = true;
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

function createStripCanvases(strips: Strip[], pixelRatio: number) {
  return strips.map((strip) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(strip.width * pixelRatio));
    canvas.height = Math.max(1, Math.ceil(strip.height * pixelRatio));
    placeStrip(canvas, strip);
    return canvas;
  });
}

function copyStrips(sources: HTMLCanvasElement[], targetSets: HTMLCanvasElement[][]) {
  targetSets.forEach((targets) => targets.forEach((target, index) => {
    target.getContext('2d')?.drawImage(sources[index], 0, 0);
  }));
}

function placeStrip(canvas: HTMLCanvasElement, strip: Strip) {
  setStyle(canvas, {
    position: 'absolute',
    left: `${strip.x}px`,
    top: `${strip.y}px`,
    width: `${strip.width}px`,
    height: `${strip.height}px`,
  });
}

function createLayer(width: number, height: number, canvases: HTMLCanvasElement[]) {
  const layer = document.createElement('div');
  setStyle(layer, {
    position: 'absolute', left: '0', top: '0', width: `${width}px`, height: `${height}px`, opacity: '0',
  });
  layer.append(...canvases);
  return layer;
}

function createFade(mask: string) {
  const fade = document.createElement('div');
  setStyle(fade, { position: 'absolute', inset: '0', maskImage: mask, webkitMaskImage: mask });
  return fade;
}

/** The band moves and its content moves the other way, so the light stays in place and only the bell mask moves */
function createBand(
  bandWidth: number,
  bandHeight: number,
  direction: string,
  canvases: HTMLCanvasElement[],
  width: number,
  height: number,
) {
  const element = document.createElement('div');
  const stops = Array.from({ length: BELL_STOPS + 1 }, (_, index) => {
    const stop = index / BELL_STOPS;
    const distance = (stop - 0.5) * 6;
    return `rgba(0, 0, 0, ${Math.exp((-distance * distance) / 2).toFixed(4)}) ${(stop * 100).toFixed(2)}%`;
  });
  const mask = `linear-gradient(${direction}, ${stops.join(', ')})`;
  setStyle(element, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${bandWidth}px`,
    height: `${bandHeight}px`,
    overflow: 'hidden',
    maskImage: mask,
    webkitMaskImage: mask,
    willChange: 'transform',
  });
  const content = document.createElement('div');
  setStyle(content, {
    position: 'absolute', left: '0', top: '0', width: `${width}px`, height: `${height}px`, willChange: 'transform',
  });
  content.append(...canvases);
  element.append(content);

  return {
    element,
    move(path: [number, number][], timing: KeyframeAnimationOptions) {
      return [
        element.animate(path.map(([x, y]) => ({ transform: `translate(${x}px, ${y}px)` })), timing),
        content.animate(path.map(([x, y]) => ({ transform: `translate(${-x}px, ${-y}px)` })), timing),
      ];
    },
  };
}

function setStyle(element: HTMLElement, style: Partial<CSSStyleDeclaration> & { webkitMaskImage?: string }) {
  Object.assign(element.style, style);
}

function parseColor(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 0xFF) / 255, (value & 0xFF) / 255];
}
