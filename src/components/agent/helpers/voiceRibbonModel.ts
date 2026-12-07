import type { RGBColor } from '../../../util/colors';

import { clamp, lerp } from '../../../util/math';
import { DESIGN_PIXEL, FIELD_BUTTON_SIZE, FIELD_BUTTON_STEP } from './agentFieldMetrics';

/** The look and feel of the voice ribbon, as on iOS and Android. Lengths are in CSS pixels and times in seconds. */
const VOICE_RIBBON_PARAMETERS = {
  /** From 1 to 3 */
  strandCount: 2,
  /** Half the braid's height in silence, and what full voice adds to it */
  braidRadiusAtRest: 1.2,
  braidRadiusGrowth: 10,
  /** Strands bend softly towards this distance from the field's middle and never pass it */
  heightLimit: 21,
  /** How much thinner the braid gets towards the far end, from 0 to 1 */
  taper: 0.45,
  /** Half a strand's width in silence, and what full voice adds to it */
  strandWidthAtRest: 0.5,
  strandWidthGrowth: 1.15,
  /** Radians per pixel */
  braidTwist: 0.055,
  braidIrregularity: 1.2,
  /** How much the strands' heights differ */
  strandSpread: 0.12,
  /** How far the braid's axis bends, and over what length */
  bend: 2.2,
  bendLength: 25,
  /** Radians per pixel; at 0 each silk strand turns as a whole */
  silkTwist: 0,
  /** How wide the braid opens where it leaves the Stop circle, its extra turns there and the birth zone's length */
  flare: 2.5,
  curl: 1.2,
  flareLength: 6,
  /** How long the ribbon takes to fade out towards the ✕ button and towards the Stop circle */
  fadeLength: 56,
  /** How long a syllable takes to travel from the Stop circle to the far end, and to fade on the ribbon */
  syllableDelay: 1,
  syllableRelease: 0.15,
  /** Radians per second, and what full voice adds to it */
  braidSpeedAtRest: 1.7,
  braidSpeedGrowth: 9,
  /** Radians per second; full voice triples it */
  silkSpeed: 4,
  bendSpeed: 0.5,
  /** How much the braid swells and dims in silence */
  breath: 0.25,
  coreBrightness: 0.65,
  /** A share of the braid's radius */
  coreWidth: 0.4,
  glowWidth: 1.8,
  glowStrength: 0.64,
  /** The glint on the crest nearest to the viewer */
  glint: 1.7,
  /** How bright the farthest strands are */
  farStrandBrightness: 0.18,
  /** Degrees from the accent's hue to the deep colour; the glow and the highlights turn the other way */
  hueSpread: 40,
  chroma: 1.3,
  /** How far glints turn white */
  whitening: 0.86,
  gain: 1.75,
  /** Levels below it are silence */
  gate: 0.02,
  /** Below 1 it makes quiet speech show more */
  gamma: 0.55,
  attack: 0.04,
  release: 0.3,
  slowAttack: 0.25,
  slowRelease: 0.9,
  startDuration: 0.5,
  stopDuration: 0.5,
  cancelDuration: 0.35,
  sendDuration: 0.16,
};

export type VoiceRibbonEnding = 'stop' | 'cancel' | 'send';

/**
 * A cancelled thread has faded out within this long, in milliseconds. Its spring falls below what is drawn within
 * twice its duration.
 */
export const VOICE_RIBBON_CANCEL_FADE_MS = VOICE_RIBBON_PARAMETERS.cancelDuration * 2 * 1000;

interface VoiceRibbonTransition {
  /** How far the thread is drawn out of the Stop circle */
  reveal: number;
  opacity: number;
  /** How far the thread has slid into Send */
  slide: number;
}

/** The thread's cross-section at a ribbon x, as the shader's `Section` */
interface VoiceRibbonSection {
  /** The braid's axis, from the field's middle */
  center: number;
  radius: number;
  /** How far into the zone where the braid opens out of the Stop circle, 0 to 1 */
  flare: number;
  opacity: number;
}

/** The Stop circle is as wide as the field's buttons */
export const VOICE_RIBBON_STOP_RADIUS = FIELD_BUTTON_SIZE / 2;
/**
 * The view's leading edge: the strip starts 8 px after the ✕ button, whose trailing edge is a button step into the
 * field, as `$dictationInset` in `AgentInputBar.module.scss`
 */
export const VOICE_RIBBON_VIEW_ORIGIN = FIELD_BUTTON_STEP + 8 * DESIGN_PIXEL;
/** Ribbon x of the far end, 12 px after the ✕ button */
export const VOICE_RIBBON_FAR_END = FIELD_BUTTON_STEP + 12 * DESIGN_PIXEL;
/** The thread fades out this far before the Stop circle, as far as it starts after the ✕ button */
export const VOICE_RIBBON_STOP_GAP = VOICE_RIBBON_FAR_END - FIELD_BUTTON_STEP;
/** How many syllable levels the history keeps, and how many it takes a second */
export const VOICE_RIBBON_HISTORY_COUNT = 64;
export const VOICE_RIBBON_SAMPLE_RATE = 60;
/** The history is read as the mean of five samples this many seconds apart, so fast attacks bend without kinks */
export const VOICE_RIBBON_HISTORY_SPACING = 1.6 / VOICE_RIBBON_SAMPLE_RATE;
/** The most strands the thread is drawn with */
export const VOICE_RIBBON_MAX_STRAND_COUNT = 3;
/** How far sending slides the thread on into Send */
export const VOICE_RIBBON_SEND_SLIDE = 90;
/** A longer frame, such as after a stall, moves the thread on by this many seconds only */
export const VOICE_RIBBON_MAX_FRAME_STEP = 0.05;
/**
 * The thread's shape, which the shader and the lines drawn without it share. Lengths are in CSS pixels from the Stop
 * circle's rim, inwards where negative.
 */
export const VOICE_RIBBON_SHAPE = {
  /** A whole reveal draws the tip this far past the ribbon's length, and none leaves it this far inside Stop */
  revealOvershoot: 30,
  revealInset: 8,
  /** The thread fades in over this length behind its tip */
  tipFadeLength: 24,
  /** The braid opens from this point, over this many flare lengths */
  flareStart: -6,
  flareLengths: 3,
  /** As much as this share of the braid's growth stands still where motion is reduced */
  reducedMotionGrowth: 0.25,
  /** Radians per second of the breath's clock, and radians of the breath along the ribbon */
  breathSpeed: 1.1,
  breathSpread: 5,
  /** The level swells the braid by this power */
  levelExponent: 0.8,
  /** The open braid's radius over its flare, in silence and what full voice adds to it */
  flareRadiusAtRest: 0.35,
  flareRadiusGrowth: 0.65,
  /** How far the open braid takes the flare's radius */
  flareShare: 0.85,
  /** The thinning towards the far end starts this share along */
  taperStart: 0.1,
  /** The share of the radius left where the thread has faded out */
  fadedRadius: 0.25,
  /** How much the slow level adds to the bend */
  bendGrowth: 1.5,
  /** The axis bends in over this length out of Stop */
  bendStart: 40,
  /** The strands' radii wobble by this share, along this length, apart by this phase, at this share of the bend */
  wobble: 0.1,
  wobbleLength: 37,
  wobbleStrandPhase: 2,
  wobbleSpeed: 1.3,
  /** The braid's twist is irregular along this length, at this share of the bend */
  irregularityLength: 53,
  irregularitySpeed: 0.7,
};
/** The axis's bend as a sum of sines, a smooth wave from −1 to 1 */
export const VOICE_RIBBON_BEND_WAVES = [
  { amplitude: 0.55, frequency: 1, phase: 0.3 },
  { amplitude: 0.3, frequency: 2.13, phase: 1.1 },
  { amplitude: 0.15, frequency: 3.71, phase: 2 },
] as const;

const SAMPLE_INTERVAL = 1 / VOICE_RIBBON_SAMPLE_RATE;
// Where the Stop circle stands before the field is measured
const DEFAULT_STOP_CENTER = 236;
const SYLLABLE_ATTACK = 0.025;
// Where motion is reduced, the brightness follows the voice this slowly up and down, and the syllable level as slowly
const REDUCED_MOTION_ATTACK = 0.15;
const REDUCED_MOTION_RELEASE = 0.45;
const REDUCED_MOTION_SYLLABLE_TIME = 0.3;
const FULL_TURN = 2 * Math.PI;
// A critically damped spring whose angular frequency is this over its duration has come within 1 % of its target by then
const SPRING_SETTLING = 4.6;
// Cancelled, the thread turns grey within this share of its fade, and no faster than in the shortest time
const DESATURATION_SHARE = 0.3;
const MIN_DESATURATION_TIME = 0.03;
// An accent with less chroma is grey, and its palette stays grey
const GREY_CHROMA = 0.025;
const FINISHED_PRESENCE = 0.002;
// A recording that starts while the previous one fades out above this presence keeps its thread
const COLD_START_PRESENCE = 0.05;

/**
 * Everything the voice ribbon keeps from frame to frame, as `AgentVoiceRibbonModel` on iOS: the levels, the clocks,
 * the history of syllables and the start and end transitions. The host calls `step` once a frame.
 *
 * Ribbon x, which the shader uses, starts `VOICE_RIBBON_VIEW_ORIGIN` pixels before the view's leading
 * edge, at the field's leading edge.
 */
export class VoiceRibbonModel {
  parameters = VOICE_RIBBON_PARAMETERS;

  /** Holds the ribbon still: only its brightness follows the voice */
  isReducedMotion = false;

  /** From the view's leading edge to the Stop circle's centre */
  stopCenter = DEFAULT_STOP_CENTER;

  isRecording = false;

  fastLevel = 0;

  slowLevel = 0;

  braidPhase = 0;

  silkPhase = 0;

  bendPhase = 0;

  breathTime = 0;

  desaturation = 0;

  /** The syllable level at 60 Hz, newest first; `history[0]` is the current level */
  readonly history = new Float32Array(VOICE_RIBBON_HISTORY_COUNT);

  /** How long ago `history[1]` was recorded */
  historyAge = 0;

  private ending: VoiceRibbonEnding = 'stop';

  private presence = 0;

  private presenceVelocity = 0;

  private syllableLevel = 0;

  /** The recording has ended and its transition is over, so nothing is drawn */
  get isFinished() {
    return !this.isRecording && this.presence < FINISHED_PRESENCE;
  }

  get transition(): VoiceRibbonTransition {
    const { presence } = this;
    if (this.isReducedMotion) return { reveal: 1, opacity: presence, slide: 0 };
    if (this.isRecording || this.ending === 'stop') {
      return { reveal: presence, opacity: Math.min(1, presence * 2.5), slide: 0 };
    }
    if (this.ending === 'cancel') return { reveal: 1, opacity: presence, slide: 0 };
    return { reveal: 1, opacity: presence ** 0.7, slide: 1 - presence };
  }

  /** Ribbon x of the Stop circle's centre */
  get stopCenterX() {
    return VOICE_RIBBON_VIEW_ORIGIN + this.stopCenter;
  }

  start() {
    this.isRecording = true;
    this.ending = 'stop';
    this.desaturation = 0;
    if (this.presence >= COLD_START_PRESENCE) return;
    this.history.fill(0);
    this.fastLevel = 0;
    this.syllableLevel = 0;
    this.slowLevel = 0;
  }

  /** Gathers the thread back into the Stop circle, fades it out in grey, or slides it into Send */
  end(ending: VoiceRibbonEnding) {
    this.isRecording = false;
    this.ending = ending;
  }

  /** `rawLevel` is the latest peak of the microphone's signal, from 0 to 1 */
  step(deltaTime: number, rawLevel: number) {
    const delta = clamp(deltaTime, 0, VOICE_RIBBON_MAX_FRAME_STEP);
    const level = this.isRecording ? clamp(rawLevel * this.parameters.gain, 0, 1) : 0;
    this.updateLevels(level, delta);
    this.advanceClocks(delta);
    this.updatePresence(delta);
    this.recordHistory(delta);
  }

  private updateLevels(level: number, deltaTime: number) {
    const { gate, gamma } = this.parameters;
    const target = (Math.max(0, level - gate) / (1 - gate)) ** gamma;
    const fastTime = this.isReducedMotion
      ? (target > this.fastLevel ? REDUCED_MOTION_ATTACK : REDUCED_MOTION_RELEASE)
      : (target > this.fastLevel ? this.parameters.attack : this.parameters.release);
    this.fastLevel += (target - this.fastLevel) * (1 - Math.exp(-deltaTime / fastTime));
    // A sharper level than the fast one, so separate syllables travel along the ribbon
    const syllableTime = this.isReducedMotion
      ? REDUCED_MOTION_SYLLABLE_TIME
      : (target > this.syllableLevel ? SYLLABLE_ATTACK : this.parameters.syllableRelease);
    this.syllableLevel += (target - this.syllableLevel) * (1 - Math.exp(-deltaTime / syllableTime));
    const slowTime = this.fastLevel > this.slowLevel ? this.parameters.slowAttack : this.parameters.slowRelease;
    this.slowLevel += (this.fastLevel - this.slowLevel) * (1 - Math.exp(-deltaTime / slowTime));
  }

  // Phases are integrated rather than computed from time, so a change of speed never makes them jump
  private advanceClocks(deltaTime: number) {
    if (this.isReducedMotion) return;
    const { parameters } = this;
    const braidSpeed = parameters.braidSpeedAtRest + parameters.braidSpeedGrowth * this.fastLevel;
    this.braidPhase = (this.braidPhase + deltaTime * braidSpeed) % FULL_TURN;
    this.silkPhase = (this.silkPhase + deltaTime * parameters.silkSpeed * (1 + 2 * this.fastLevel)) % FULL_TURN;
    this.bendPhase += deltaTime * parameters.bendSpeed * (1 + 3 * this.slowLevel);
    this.breathTime += deltaTime;
  }

  // A critically damped spring that settles within the transition's duration. Without motion the thread shows and
  // goes at once.
  private updatePresence(deltaTime: number) {
    const desaturationTarget = !this.isRecording && this.ending === 'cancel' ? 1 : 0;
    if (this.isReducedMotion) {
      this.presence = this.isRecording ? 1 : 0;
      this.presenceVelocity = 0;
      this.desaturation = desaturationTarget;
      return;
    }
    const { parameters } = this;
    const duration = this.isRecording
      ? parameters.startDuration
      : this.ending === 'stop'
        ? parameters.stopDuration
        : this.ending === 'cancel' ? parameters.cancelDuration : parameters.sendDuration;
    const frequency = SPRING_SETTLING / duration;
    const offset = this.presence - (this.isRecording ? 1 : 0);
    const acceleration = -frequency * frequency * offset - 2 * frequency * this.presenceVelocity;
    this.presenceVelocity += acceleration * deltaTime;
    this.presence = clamp(this.presence + this.presenceVelocity * deltaTime, 0, 1);
    const desaturationTime = Math.max(MIN_DESATURATION_TIME, parameters.cancelDuration * DESATURATION_SHARE);
    this.desaturation += (desaturationTarget - this.desaturation) * (1 - Math.exp(-deltaTime / desaturationTime));
  }

  private recordHistory(deltaTime: number) {
    this.historyAge += deltaTime;
    while (this.historyAge >= SAMPLE_INTERVAL) {
      this.historyAge -= SAMPLE_INTERVAL;
      this.history.copyWithin(1, 0, VOICE_RIBBON_HISTORY_COUNT - 1);
    }
    this.history[0] = this.syllableLevel;
  }

  /**
   * Where strand `index` of the thread passes ribbon x, for a canvas without WebGL 2 that draws the strands as lines,
   * as Android's fallback does: its y, and how much of the thread shows there, 0 to 1
   */
  getStrandPoint(x: number, index: number) {
    const section = this.makeSection(x, this.transition);
    return { y: this.getStrandY(section, x, index), opacity: section.opacity };
  }

  // The shader's section at ribbon x, which the fallback's lines pass
  private makeSection(x: number, transition: VoiceRibbonTransition): VoiceRibbonSection {
    const { parameters } = this;
    const shape = VOICE_RIBBON_SHAPE;
    const stopRim = this.stopCenterX - VOICE_RIBBON_STOP_RADIUS;
    const ribbonLength = stopRim - VOICE_RIBBON_FAR_END;
    const fromStop = stopRim - x;
    const along = clamp(fromStop / ribbonLength, 0, 1);
    const level = this.isReducedMotion ? 0 : this.readHistory(along * parameters.syllableDelay);
    const nearEnd = stopRim - VOICE_RIBBON_STOP_GAP;
    const fade = smoothStep(VOICE_RIBBON_FAR_END, VOICE_RIBBON_FAR_END + parameters.fadeLength, x)
      * (1 - smoothStep(nearEnd - parameters.fadeLength, nearEnd, x));
    const tip = transition.reveal * (ribbonLength + shape.revealOvershoot) - shape.revealInset;
    const visibility = 1 - smoothStep(tip - shape.tipFadeLength, tip, fromStop);
    const flare = 1 - smoothStep(shape.flareStart, shape.flareLengths * parameters.flareLength, fromStop);
    let radius = this.isReducedMotion
      ? parameters.braidRadiusAtRest + shape.reducedMotionGrowth * parameters.braidRadiusGrowth
      : parameters.braidRadiusAtRest
        * (1 + parameters.breath * Math.sin(this.breathTime * shape.breathSpeed - along * shape.breathSpread))
        + parameters.braidRadiusGrowth * Math.max(level, 0) ** shape.levelExponent;
    const flareRadius = parameters.braidRadiusAtRest
      + parameters.flare * (shape.flareRadiusAtRest + shape.flareRadiusGrowth * this.fastLevel);
    radius = lerp(radius, flareRadius, flare * shape.flareShare);
    radius *= lerp(1, 1 - parameters.taper, smoothStep(shape.taperStart, 1, along))
      * lerp(shape.fadedRadius, 1, fade) * visibility * (1 - transition.slide);
    const bend = parameters.bend * (1 + shape.bendGrowth * this.slowLevel)
      * getWave(x / parameters.bendLength + this.bendPhase);
    return {
      center: bend * smoothStep(0, shape.bendStart, fromStop) * fade, radius, flare, opacity: fade * visibility,
    };
  }

  private getStrandY({ center, radius, flare }: VoiceRibbonSection, x: number, index: number) {
    const { parameters } = this;
    const shape = VOICE_RIBBON_SHAPE;
    const count = clamp(parameters.strandCount, 1, VOICE_RIBBON_MAX_STRAND_COUNT);
    const offset = index - (count - 1) / 2;
    const wobble = shape.wobble
      * Math.sin(x / shape.wobbleLength + index * shape.wobbleStrandPhase + this.bendPhase * shape.wobbleSpeed);
    const strandRadius = radius * (1 + parameters.strandSpread * offset + wobble);
    const phase = parameters.braidTwist * x
      + parameters.braidIrregularity * Math.sin(x / shape.irregularityLength + this.bendPhase * shape.irregularitySpeed)
      + parameters.curl * flare + this.braidPhase + (index * FULL_TURN) / count;
    const y = center + strandRadius * Math.sin(phase);
    return parameters.heightLimit * Math.tanh(y / parameters.heightLimit);
  }

  // The syllable level `age` seconds ago, smoothed over neighbouring samples
  private readHistory(age: number) {
    const spacing = VOICE_RIBBON_HISTORY_SPACING;
    return (this.readHistorySample(Math.max(age - 2 * spacing, 0))
      + 4 * this.readHistorySample(Math.max(age - spacing, 0))
      + 6 * this.readHistorySample(age)
      + 4 * this.readHistorySample(age + spacing)
      + this.readHistorySample(age + 2 * spacing)) / 16;
  }

  private readHistorySample(age: number) {
    const position = clamp(
      age >= this.historyAge
        ? (age - this.historyAge) * VOICE_RIBBON_SAMPLE_RATE + 1
        : age / Math.max(this.historyAge, 0.0001),
      0,
      VOICE_RIBBON_HISTORY_COUNT - 1.001,
    );
    const index = Math.floor(position);
    return lerp(this.history[index], this.history[index + 1], position - index);
  }
}

/** sRGB colours of the ribbon, 0 to 1, derived from the accent in OKLCH */
export interface VoiceRibbonPalette {
  deep: RGBColor;
  core: RGBColor;
  glow: RGBColor;
  hot: RGBColor;
}

/** The ribbon's colours from the accent, as sRGB from 0 to 1 */
export function makeVoiceRibbonPalette(accent: RGBColor, isDark: boolean): VoiceRibbonPalette {
  const { chroma, hueSpread } = VOICE_RIBBON_PARAMETERS;
  const [lightness, accentChroma, hue] = convertRgbToOklch(accent);
  const isGrey = accentChroma < GREY_CHROMA;
  const getChroma = (share: number) => (
    isGrey ? accentChroma : Math.min(accentChroma * share * chroma, accentChroma + 0.04 * chroma)
  );
  if (isDark) {
    return {
      deep: convertOklchToRgb(clamp(lightness - 0.06, 0.42, 0.62), getChroma(1), hue - hueSpread),
      core: convertOklchToRgb(clamp(lightness + 0.075, 0.6, 0.76), getChroma(1), hue),
      glow: convertOklchToRgb(clamp(lightness + 0.225, 0.75, 0.9), getChroma(0.87), hue + 0.6 * hueSpread),
      hot: convertOklchToRgb(0.96, Math.min(accentChroma * 0.3, 0.05), hue + 1.2 * hueSpread),
    };
  }
  return {
    deep: convertOklchToRgb(clamp(lightness - 0.07, 0.38, 0.56), getChroma(1.05), hue - hueSpread),
    core: convertOklchToRgb(clamp(lightness + 0.02, 0.5, 0.66), getChroma(1.05), hue),
    glow: convertOklchToRgb(clamp(lightness + 0.17, 0.68, 0.84), getChroma(0.9), hue + 0.6 * hueSpread),
    hot: convertOklchToRgb(0.985, Math.min(accentChroma * 0.2, 0.03), hue + 1.2 * hueSpread),
  };
}

function convertToLinear(channel: number) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function convertToGamma(channel: number) {
  return channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
}

// The cones' responses are OKLab's long, medium and short; its axes run from green to red and from blue to yellow
function convertRgbToOklch(rgb: RGBColor) {
  const [red, green, blue] = rgb.map(convertToLinear);
  const longCone = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const mediumCone = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const shortCone = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  const lightness = 0.2104542553 * longCone + 0.793617785 * mediumCone - 0.0040720468 * shortCone;
  const greenRed = 1.9779984951 * longCone - 2.428592205 * mediumCone + 0.4505937099 * shortCone;
  const blueYellow = 0.0259040371 * longCone + 0.7827717662 * mediumCone - 0.808675766 * shortCone;
  return [lightness, Math.hypot(greenRed, blueYellow), (Math.atan2(blueYellow, greenRed) * 180) / Math.PI];
}

function convertOklchToLinearRgb(lightness: number, chroma: number, hue: number) {
  const greenRed = chroma * Math.cos((hue * Math.PI) / 180);
  const blueYellow = chroma * Math.sin((hue * Math.PI) / 180);
  const longCone = (lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3;
  const mediumCone = (lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3;
  const shortCone = (lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3;
  return [
    4.0767416621 * longCone - 3.3077115913 * mediumCone + 0.2309699292 * shortCone,
    -1.2684380046 * longCone + 2.6097574011 * mediumCone - 0.3413193965 * shortCone,
    -0.0041960863 * longCone - 0.7034186147 * mediumCone + 1.707614701 * shortCone,
  ];
}

// Gamut-safe: the chroma shrinks until the colour fits sRGB
function convertOklchToRgb(lightness: number, chroma: number, hue: number): RGBColor {
  let fittingChroma = chroma;
  for (let attempt = 0; attempt < 30; attempt++) {
    const rgb = convertOklchToLinearRgb(lightness, fittingChroma, hue);
    if (rgb.every((channel) => channel >= -0.001 && channel <= 1.001)) {
      return rgb.map((channel) => convertToGamma(clamp(channel, 0, 1))) as RGBColor;
    }
    fittingChroma *= 0.92;
  }
  return convertOklchToLinearRgb(lightness, 0, hue)
    .map((channel) => convertToGamma(clamp(channel, 0, 1))) as RGBColor;
}

function smoothStep(edge0: number, edge1: number, x: number) {
  const progress = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return progress * progress * (3 - 2 * progress);
}

function getWave(phase: number) {
  let wave = 0;
  for (const { amplitude, frequency, phase: offset } of VOICE_RIBBON_BEND_WAVES) {
    wave += amplitude * Math.sin(frequency * phase + offset);
  }
  return wave;
}
