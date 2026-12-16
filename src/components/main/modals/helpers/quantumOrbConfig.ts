import type { RGBColor } from '../../../../util/colors';

export type QuantumOrbMood = 'calm' | 'busy' | 'ready' | 'failed';

// All lengths are scene units: one unit is one CSS pixel, the origin is the orb's center and Y grows downwards

export const SPHERE_RADIUS = 44;
export const LATTICE_CELL = 14;
// The lattice fades out downwards between these heights, so it stays clear of the text under the orb
export const LATTICE_FADE = [48, 190] as const;
// The whole picture fades out between these heights, so nothing is cut by the lower edge of the canvas
export const FRAME_FADE = [170, 224] as const;
// The haze and dust pass renders at this share of the canvas resolution
export const AMBIENT_SCALE = 0.5;
// An orbit seen edge-on is never flattened below this determinant, which keeps its plane invertible
export const MIN_ORBIT_DETERMINANT = 0.06;
// The strand waves of an orbit flatten out to a plain line between these determinants
export const WAVE_FLATTENING = [0.1, 0.22] as const;
// The amplitude of a strand wave is capped by the wavelength and by the curvature radius of the projection
export const WAVE_CAP = { perWave: 1.382, curvature: 0.6 } as const;
// The out-of-plane lift of a strand is capped by the convergence of the shader's search for the strand point
export const LIFT_CAP = { share: 0.8, epsilon: 0.0001 } as const;
// During the rebirth the glow comes back by this life, ahead of the body
export const GLOW_BIRTH_END = 0.12;
// The shader clock wraps as the mood changes, where the jump does not show, to stay within float precision
export const TIME_WRAP = 7200;
export const START_TIME = 2;
export const MAX_FRAME_SECONDS = 0.1;
// Long past any one-shot effect, so the effect does not show
export const LONG_AGO = 99;
// An overload older than this has finished
export const OVERLOAD_IDLE = 90;
// Where the magnet and the tap rest before the first touch, away from the sphere
export const MAGNET_REST = { x: 0, y: -200 } as const;
export const TAP_REST = { x: 0, y: -999 } as const;

interface OrbitConfig {
  radius: number;
  /** Turn in the plane of the screen */
  base: number;
  incline: number;
  phase: number;
  /** Angular speed of the electron */
  speed: number;
  waves: number;
  swaySign: number;
  /** The share of the sphere's offset the orbit follows */
  follow: number;
  stiffness: number;
  damping: number;
}

export const ORBITS: readonly OrbitConfig[] = [
  {
    radius: 104, base: -0.46, incline: 1.20, phase: 0.0, speed: 0.9, waves: 6, swaySign: 1, follow: 0.75,
    stiffness: 35, damping: 7.1,
  },
  {
    radius: 112, base: 0.44, incline: 1.26, phase: 2.1, speed: -0.7, waves: 8, swaySign: -1, follow: 0.65,
    stiffness: 50, damping: 8.5,
  },
  {
    radius: 84, base: 0.05, incline: 1.33, phase: 4.4, speed: 1.25, waves: 5, swaySign: 1, follow: 0.9,
    stiffness: 80, damping: 10.7,
  },
];
export const ORBIT_COUNT = ORBITS.length;

// How the orbits sway and respond to their offset, radians
export const SWAY = {
  turnPerOffset: 0.010,
  maxTurn: 0.4,
  turn: 0.22,
  turnSpeed: 0.31,
  inclinePerOffset: 0.004,
  minIncline: -0.15,
  maxIncline: 0.05,
  incline: 0.09,
  inclineSpeed: 0.23,
  inclinePhase: 1.7,
} as const;
// The electron starts at this multiple of the orbit's phase
export const ELECTRON_PHASE = 2;
export const WAVE_SPEED = { calm: 1.1, ready: 0.45 } as const;
// The strand waves swell while the sphere is grabbed or boils
export const ORBIT_BOOST = { grab: 1.2, boil: 1.5 } as const;
export const RESTLESSNESS = { max: 2, grab: 2, boil: 2.5 } as const;
export const AMPLITUDE = {
  calm: 3.5,
  ready: 3.2,
  swing: 6.3,
  // The amplitude slowly breathes
  breath: 0.2,
  breathSpeed: 1.6,
  breathPhase: 3,
  // Two noise phases of the swing: multiples of the orbit's phase and speeds
  phase1: 1.3,
  speed1: 0.4,
  phase2: 2.1,
  speed2: 0.68,
} as const;

// Three slow ring waves of the lattice
export const PULSES = [
  { period: 9, offset: 0, seed: 1 },
  { period: 13.7, offset: 0.37, seed: 5 },
  { period: 21.3, offset: 0.71, seed: 9 },
] as const;
export const PULSE_COUNT = PULSES.length;
// Each wave gets a random delay, strength, speed and width per cycle, and fades in and out within its period
export const PULSE = {
  delay: 0.3,
  minStrength: 0.3,
  strengthRange: 0.7,
  minSpeed: 20,
  speedRange: 18,
  minWidth: 12,
  widthRange: 14,
  fadeIn: 0.8,
  fadeOut: [0.5, 0.7],
} as const;

// Trail decay and its floor by state
export const TRAIL = {
  calm: { decay: 0.5, floor: 0.12 },
  ready: { decay: 0.34, floor: 0.15 },
} as const;

export const SPRING = {
  substep: 0.006,
  // The tether of the sphere to the center stiffens with distance
  tether: 220,
  tetherRadiusSquared: 25600,
  damping: 16,
  // The damping of a free return grows by this share of the stretch
  dampingStretch: 3,
  dragStiffness: 2500,
  dragDamping: 100,
  // The shape lags behind the position
  lagStiffness: 400,
  lagDamping: 34,
  breathStiffness: 400,
  breathDamping: 28,
  fieldStiffness: 90,
  fieldDamping: 15,
} as const;

// Rates of the exponential smoothing, per second
export const EASE = {
  ready: 2.4,
  // Failure and busyness
  mood: 3,
  dark: 6,
  magnet: 12,
  // The magnet's strength and the squeeze
  press: 5,
  grab: 6,
  excite: 8,
  calm: 2.2,
} as const;
// Extra speed of the shader clock and of the electrons
export const TIME_SPEED = {
  busy: 1.8, grab: 1.6, boil: 4, orbitBoil: 6,
} as const;
// Becoming ready pushes the sphere's breath
export const READY_BREATH_KICK = 3;
// The grab strengthens as the sphere is pulled further out
export const GRAB = { min: 0.5, range: 0.5, fullOffset: 90 } as const;

export const DRAG = {
  hitRadius: 50, startDistance: 8, softFrom: 70, softRange: 45, maxSpeed: 1500,
} as const;
export const TAP = {
  maxDistance: 8, maxDuration: 400, kick: 520, kickFalloff: 160,
} as const;
export const SQUEEZE = { maxOffset: 20, shrink: 0.12 } as const;
export const EXCITE = { hold: 1.8, speedUp: 2.5, grow: 0.2 } as const;
export const ROTATE = {
  perPixel: 0.008, maxSpeed: 12, friction: 2.2, holdFriction: 10,
} as const;
// Height of the spikes by mood
export const FIELD: Record<QuantumOrbMood, number> = {
  calm: 0.10, busy: 0.5, ready: 0, failed: 0,
};

// Five taps within two seconds or three seconds of holding the sphere at the edge; phase times are seconds from start
export const OVERLOAD = {
  taps: 5,
  tapWindow: 2000,
  boilEnd: 1.3,
  rebirthStart: 1.95,
  end: 3.9,
  holdRadius: 95,
  holdDuration: 3,
  holdStart: 0.65,
  // The boil that holding the sphere at the edge builds up
  holdBoil: 0.5,
  // The orbits fly apart after the explosion and come back during the rebirth, after a delay
  ringGrowth: 1.8,
  ringSpeed: 4,
  ringFadeSpeed: 5,
  ringReturnDelay: 0.4,
} as const;

export const ADAPT = {
  minQuality: 0.5,
  step: 0.8,
  gain: 0.9,
  window: 1,
  trial: 0.25,
  windowFrames: 4,
  skippedAfterChange: 2,
  slowFrame: 0.024,
  stallFrame: 0.047,
  longFrame: 0.25,
  longProbeFrames: 3,
  longRunFrames: 2,
  longRunBreak: 2,
  probeStalls: 2,
  forgivenMax: 2,
  forgivenDecay: 0.125,
  slowWindows: 2,
  raiseAfter: 1,
  raiseAfterMax: 64,
  raiseMin: 1.05,
  verdictHold: 600000,
} as const;

export const PALETTE_UNIFORMS = ['uC1', 'uC2', 'uInA', 'uInB', 'uRim'] as const;

type PaletteMood = Exclude<QuantumOrbMood, 'busy'>;

export const PALETTE: Record<typeof PALETTE_UNIFORMS[number], Record<PaletteMood, Readonly<RGBColor>>> = {
  uC1: { calm: [0.16, 0.42, 0.98], ready: [0.09, 0.62, 0.36], failed: [0.90, 0.30, 0.22] },
  uC2: { calm: [0.25, 0.78, 1.00], ready: [0.42, 0.90, 0.62], failed: [1.00, 0.62, 0.30] },
  uInA: { calm: [0.20, 0.36, 0.92], ready: [0.08, 0.56, 0.40], failed: [0.74, 0.22, 0.20] },
  uInB: { calm: [0.30, 0.62, 0.98], ready: [0.32, 0.80, 0.52], failed: [0.98, 0.52, 0.30] },
  uRim: { calm: [0.38, 0.82, 1.00], ready: [0.40, 0.94, 0.62], failed: [1.00, 0.70, 0.45] },
};
