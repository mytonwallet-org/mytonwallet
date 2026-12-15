import type { QuantumOrbMood } from './quantumOrbConfig';

import {
  clamp, getEase, lerp, smoothStep,
} from '../../../../util/math';
import {
  AMPLITUDE,
  DRAG,
  EASE,
  ELECTRON_PHASE,
  EXCITE,
  FIELD,
  GRAB,
  LIFT_CAP,
  LONG_AGO,
  MAGNET_REST,
  MIN_ORBIT_DETERMINANT,
  ORBIT_BOOST,
  ORBIT_COUNT,
  ORBITS,
  OVERLOAD,
  OVERLOAD_IDLE,
  PULSE,
  PULSE_COUNT,
  PULSES,
  READY_BREATH_KICK,
  RESTLESSNESS,
  ROTATE,
  SPRING,
  SQUEEZE,
  START_TIME,
  SWAY,
  TAP_REST,
  TIME_SPEED,
  TIME_WRAP,
  WAVE_CAP,
  WAVE_FLATTENING,
  WAVE_SPEED,
} from './quantumOrbConfig';

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface OrbBlob extends Body {
  isDragged: boolean;
  /** Where on the sphere the pointer holds it */
  grabX: number;
  grabY: number;
  /** Where the pointer drags it to */
  targetX: number;
  targetY: number;
}

interface OrbPress {
  pointerId: number;
  isOnBlob: boolean;
  /** Client coordinates and times of the events, milliseconds */
  startX: number;
  startY: number;
  startTime: number;
  lastX: number;
  lastY: number;
  lastTime: number;
}

interface OverloadEffects {
  boil: number;
  /** Seconds since the explosion */
  boom: number;
  life: number;
  ringScale: number;
  ringFade: number;
}

export interface OrbScene {
  mood: QuantumOrbMood;
  isStill: boolean;
  isDark: boolean;
  hasStarted: boolean;
  /** Shader clock, seconds */
  time: number;
  /** Extra time of the electrons while the orbits are excited */
  orbitTime: number;
  // State and theme transitions, 0...1
  ready: number;
  failed: number;
  busy: number;
  dark: number;
  wasReady: boolean;
  wasFailed: boolean;
  // Seconds since the one-shot events
  burstAge: number;
  failAge: number;
  flashAge: number;
  exciteAge: number;
  overloadAge: number;
  /** The overload effects of the latest frame */
  effects: OverloadEffects;
  blob: OrbBlob;
  /** Trails the sphere, and the gap between the two stretches it */
  lag: Body;
  orbits: Body[];
  breath: number;
  breathVelocity: number;
  field: number;
  fieldVelocity: number;
  pointer: { x: number; y: number; isOn: boolean };
  press?: OrbPress;
  magnet: { x: number; y: number; strength: number };
  tap: { x: number; y: number; age: number };
  /** Times of the latest taps on the sphere, milliseconds */
  tapTimes: number[];
  /** Row-major rotation matrix of the scene */
  rotation: number[];
  spin: { yaw: number; pitch: number };
  grab: number;
  squeeze: number;
  excite: number;
  holdTime: number;
  boom: { x: number; y: number };
  seed: number;
}

interface OrbitBuffers {
  offsets: Float32Array;
  axis1: Float32Array;
  axis2: Float32Array;
  normals: Float32Array;
  /** Radius, wave count, electron angle, wave phase */
  shapes: Float32Array;
  /** Amplitude base, amplitude swing, two noise phases */
  amplitudes: Float32Array;
  /** Electron x, y, depth and direction */
  electrons: Float32Array;
}

type Vector3 = [number, number, number];

const TAU = Math.PI * 2;
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const INITIAL_SEED = 0.37;
const MIN_SPIN = 0.001;
// A magnet this weak jumps straight to the pointer rather than sliding over from where it faded out
const MAGNET_JUMP_STRENGTH = 0.02;
const HASH = { scale: 127.1, spread: 43758.5453 } as const;
// Keeps the random values of one pulse cycle apart
const PULSE_SALT = {
  delay: 11, speedStep: 1.7, speed: 3.1, widthStep: 2.3, width: 7.7,
} as const;

// The vectors and matrices of a frame live here, so a frame allocates nothing
const scratch = {
  turn: IDENTITY.slice(),
  previous: IDENTITY.slice(),
  trueAxis1: [0, 0, 0] as Vector3,
  trueAxis2: [0, 0, 0] as Vector3,
  axis1: [0, 0, 0] as Vector3,
  axis2: [0, 0, 0] as Vector3,
  normal: [0, 0, 0] as Vector3,
};

export function createOrbScene(mood: QuantumOrbMood, isStill: boolean, isDark: boolean): OrbScene {
  return {
    mood,
    isStill,
    isDark,
    hasStarted: false,
    time: START_TIME,
    orbitTime: 0,
    ready: 0,
    failed: 0,
    busy: 0,
    dark: isDark ? 1 : 0,
    wasReady: false,
    wasFailed: false,
    burstAge: LONG_AGO,
    failAge: LONG_AGO,
    flashAge: LONG_AGO,
    exciteAge: LONG_AGO,
    overloadAge: LONG_AGO,
    effects: {
      boil: 0, boom: LONG_AGO, life: 1, ringScale: 1, ringFade: 1,
    },
    blob: {
      x: 0, y: 0, vx: 0, vy: 0, isDragged: false, grabX: 0, grabY: 0, targetX: 0, targetY: 0,
    },
    lag: createBody(),
    orbits: ORBITS.map(createBody),
    breath: 0,
    breathVelocity: 0,
    field: FIELD.calm,
    fieldVelocity: 0,
    pointer: { x: 0, y: 0, isOn: false },
    press: undefined,
    magnet: { ...MAGNET_REST, strength: 0 },
    tap: { ...TAP_REST, age: LONG_AGO },
    tapTimes: [],
    rotation: IDENTITY.slice(),
    spin: { yaw: 0, pitch: 0 },
    grab: 0,
    squeeze: 0,
    excite: 0,
    holdTime: 0,
    boom: { x: 0, y: 0 },
    seed: INITIAL_SEED,
  };
}

export function createOrbitBuffers(): OrbitBuffers {
  return {
    offsets: new Float32Array(ORBIT_COUNT * 2),
    axis1: new Float32Array(ORBIT_COUNT * 3),
    axis2: new Float32Array(ORBIT_COUNT * 3),
    normals: new Float32Array(ORBIT_COUNT * 3),
    shapes: new Float32Array(ORBIT_COUNT * 4),
    amplitudes: new Float32Array(ORBIT_COUNT * 4),
    electrons: new Float32Array(ORBIT_COUNT * 4),
  };
}

/** The radius of the front, its inverse width and its strength for each ring wave of the lattice */
export function createPulseBuffer() {
  return new Float32Array(PULSE_COUNT * 3);
}

/** Advances the scene by `elapsed` seconds, its overload effects included */
export function advanceOrbScene(scene: OrbScene, elapsed: number) {
  updateTransitions(scene, elapsed);
  stepSprings(scene, elapsed);
  updatePointerEffects(scene, elapsed);
  const { boil } = updateOverload(scene, elapsed);
  scene.orbitTime += elapsed * (EXCITE.speedUp * scene.excite + TIME_SPEED.orbitBoil * boil);
  if (!scene.isStill) {
    scene.time += elapsed
      * (1 + TIME_SPEED.busy * scene.busy + TIME_SPEED.grab * scene.grab + TIME_SPEED.boil * boil);
  }
}

export function setOrbMood(scene: OrbScene, mood: QuantumOrbMood) {
  if (mood === scene.mood) return;

  scene.mood = mood;
  if (scene.time > TIME_WRAP) scene.time -= TIME_WRAP;
}

export function releaseOrbPress(scene: OrbScene) {
  scene.blob.isDragged = false;
  scene.press = undefined;
}

export function getIsOrbOverloading(scene: OrbScene) {
  return scene.overloadAge < OVERLOAD_IDLE;
}

export function startOrbOverload(scene: OrbScene, age = 0) {
  scene.overloadAge = age;
  scene.tapTimes.length = 0;
  scene.seed = Math.random();
}

/** Turns the scene by `yaw` around the vertical axis and then by `pitch` around the horizontal one */
export function rotateOrb(scene: OrbScene, yaw: number, pitch: number) {
  const { rotation } = scene;
  const { turn, previous } = scratch;
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  turn[0] = cosYaw;
  turn[1] = 0;
  turn[2] = sinYaw;
  turn[3] = -sinPitch * sinYaw;
  turn[4] = cosPitch;
  turn[5] = sinPitch * cosYaw;
  turn[6] = -cosPitch * sinYaw;
  turn[7] = -sinPitch;
  turn[8] = cosPitch * cosYaw;
  for (let i = 0; i < rotation.length; i++) {
    previous[i] = rotation[i];
  }
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      rotation[row * 3 + column] = turn[row * 3] * previous[column]
        + turn[row * 3 + 1] * previous[3 + column]
        + turn[row * 3 + 2] * previous[6 + column];
    }
  }

  // Orthonormalized, so rounding errors do not build up
  let length = Math.hypot(rotation[0], rotation[1], rotation[2]) || 1;
  rotation[0] /= length;
  rotation[1] /= length;
  rotation[2] /= length;
  const skew = rotation[3] * rotation[0] + rotation[4] * rotation[1] + rotation[5] * rotation[2];
  rotation[3] -= skew * rotation[0];
  rotation[4] -= skew * rotation[1];
  rotation[5] -= skew * rotation[2];
  length = Math.hypot(rotation[3], rotation[4], rotation[5]) || 1;
  rotation[3] /= length;
  rotation[4] /= length;
  rotation[5] /= length;
  rotation[6] = rotation[1] * rotation[5] - rotation[2] * rotation[4];
  rotation[7] = rotation[2] * rotation[3] - rotation[0] * rotation[5];
  rotation[8] = rotation[0] * rotation[4] - rotation[1] * rotation[3];
}

/** Fills the geometry of the orbits and the positions of their electrons, repeating the formulas of the shader */
export function computeOrbits(scene: OrbScene, buffers: OrbitBuffers) {
  const {
    time, ready, rotation, effects,
  } = scene;
  const {
    trueAxis1, trueAxis2, axis1, axis2, normal,
  } = scratch;
  const boost = 1 + ORBIT_BOOST.grab * scene.grab + ORBIT_BOOST.boil * effects.boil;
  const restlessness = Math.min(
    RESTLESSNESS.max,
    (1 - ready) * (1 - scene.failed) + RESTLESSNESS.grab * scene.grab + RESTLESSNESS.boil * effects.boil,
  );

  for (let index = 0; index < ORBIT_COUNT; index++) {
    const orbit = ORBITS[index];
    const offset = scene.orbits[index];
    const radius = orbit.radius * (1 + EXCITE.grow * scene.excite) * effects.ringScale;
    // The base orientation, a slow sway and the response to the offset of the orbit
    const turn = orbit.base + orbit.swaySign * clamp(SWAY.turnPerOffset * offset.x, -SWAY.maxTurn, SWAY.maxTurn)
      + SWAY.turn * Math.sin(time * SWAY.turnSpeed + orbit.phase);
    const incline = orbit.incline + clamp(SWAY.inclinePerOffset * offset.y, SWAY.minIncline, SWAY.maxIncline)
      + SWAY.incline * Math.sin(time * SWAY.inclineSpeed + orbit.phase * SWAY.inclinePhase);
    const cosTurn = Math.cos(turn);
    const sinTurn = Math.sin(turn);
    const cosIncline = Math.cos(incline);
    const sinIncline = Math.sin(incline);
    applyRotation(rotation, cosTurn, sinTurn, 0, trueAxis1);
    applyRotation(rotation, -sinTurn * cosIncline, cosTurn * cosIncline, sinIncline, trueAxis2);
    normal[0] = trueAxis1[1] * trueAxis2[2] - trueAxis1[2] * trueAxis2[1];
    normal[1] = trueAxis1[2] * trueAxis2[0] - trueAxis1[0] * trueAxis2[2];
    normal[2] = trueAxis1[0] * trueAxis2[1] - trueAxis1[1] * trueAxis2[0];

    // An orbit seen edge-on gets its projected basis spread apart, so the inverse matrix exists.
    // The electron uses the true basis and passes the edge without a jump.
    copyVector(trueAxis1, axis1);
    copyVector(trueAxis2, axis2);
    let determinant = axis1[0] * axis2[1] - axis1[1] * axis2[0];
    const determinantSize = Math.abs(determinant);
    const waveFade = smoothStep(WAVE_FLATTENING[0], WAVE_FLATTENING[1], determinantSize);
    const spread = (determinant < 0 ? -1 : 1) * Math.max(determinantSize, MIN_ORBIT_DETERMINANT) - determinant;
    const length1 = axis1[0] * axis1[0] + axis1[1] * axis1[1];
    const length2 = axis2[0] * axis2[0] + axis2[1] * axis2[1];
    if (length1 > length2) {
      axis2[0] += -axis1[1] * spread / length1;
      axis2[1] += axis1[0] * spread / length1;
    } else {
      axis1[0] += axis2[1] * spread / length2;
      axis1[1] += -axis2[0] * spread / length2;
    }
    determinant += spread;
    const gradientSX = axis2[1] / determinant;
    const gradientSY = -axis2[0] / determinant;
    const gradientTX = -axis1[1] / determinant;
    const gradientTY = axis1[0] / determinant;

    const direction = Math.sign(orbit.speed);
    const angle = ((time + scene.orbitTime) * orbit.speed + orbit.phase * ELECTRON_PHASE) % TAU;
    const wavePhase = (time * lerp(WAVE_SPEED.calm, WAVE_SPEED.ready, ready) * direction) % TAU;
    const breathing = 1 + AMPLITUDE.breath * restlessness
      * (2 * getNoise(time * AMPLITUDE.breathSpeed + orbit.phase * AMPLITUDE.breathPhase) - 1);
    const amplitudeBase = lerp(AMPLITUDE.calm, AMPLITUDE.ready, ready) * boost * breathing * waveFade;
    const amplitudeSwing = AMPLITUDE.swing * (1 - ready) * boost * breathing * waveFade;
    const phase1 = orbit.phase * AMPLITUDE.phase1 + time * AMPLITUDE.speed1;
    const phase2 = -orbit.phase * AMPLITUDE.phase2 - time * AMPLITUDE.speed2;
    const cosAngle = Math.cos(angle);
    const sinAngle = Math.sin(angle);
    const tangent = Math.hypot(cosAngle * axis2[0] - sinAngle * axis1[0], cosAngle * axis2[1] - sinAngle * axis1[1]);
    const amplitude = Math.min(
      amplitudeBase
      + amplitudeSwing * (0.5 + 0.25 * Math.sin(2 * angle + phase1) + 0.25 * Math.sin(3 * angle + phase2)),
      radius * tangent
      * Math.min(WAVE_CAP.perWave / orbit.waves, WAVE_CAP.curvature * tangent * tangent / Math.abs(determinant)),
    );
    const sensitivity = Math.abs(
      normal[0] * (cosAngle * gradientTX - sinAngle * gradientSX)
      + normal[1] * (cosAngle * gradientTY - sinAngle * gradientSY),
    ) / Math.max(radius, 1);
    const lift = Math.min(
      LIFT_CAP.share * amplitude,
      LIFT_CAP.share / (orbit.waves * sensitivity + LIFT_CAP.epsilon),
    );
    const wave = orbit.waves * angle - wavePhase;
    const electronRadius = radius + amplitude * Math.sin(wave);
    const electronLift = lift * Math.cos(wave);

    buffers.offsets[index * 2] = offset.x;
    buffers.offsets[index * 2 + 1] = offset.y;
    writeVector(buffers.axis1, index * 3, axis1);
    writeVector(buffers.axis2, index * 3, axis2);
    writeVector(buffers.normals, index * 3, normal);
    writeQuad(buffers.shapes, index * 4, radius, orbit.waves, angle, wavePhase);
    writeQuad(buffers.amplitudes, index * 4, amplitudeBase, amplitudeSwing, phase1, phase2);
    writeQuad(
      buffers.electrons,
      index * 4,
      electronRadius * (cosAngle * trueAxis1[0] + sinAngle * trueAxis2[0]) + electronLift * normal[0],
      electronRadius * (cosAngle * trueAxis1[1] + sinAngle * trueAxis2[1]) + electronLift * normal[1],
      electronRadius * (cosAngle * trueAxis1[2] + sinAngle * trueAxis2[2]) + electronLift * normal[2],
      direction,
    );
  }
}

/** Fills the slow ring waves of the lattice */
export function computePulses(time: number, pulses: Float32Array) {
  for (let index = 0; index < PULSE_COUNT; index++) {
    const { period, offset, seed } = PULSES[index];
    const position = time / period + offset;
    const cycle = Math.floor(position);
    const age = (position - cycle) * period - PULSE.delay * period * getHash(cycle + seed + PULSE_SALT.delay);
    const strength = PULSE.minStrength + PULSE.strengthRange * getHash(cycle + seed);
    const speed = PULSE.minSpeed + PULSE.speedRange * getHash(cycle * PULSE_SALT.speedStep + seed + PULSE_SALT.speed);
    const width = PULSE.minWidth + PULSE.widthRange * getHash(cycle * PULSE_SALT.widthStep + seed + PULSE_SALT.width);
    pulses[index * 3] = speed * age;
    pulses[index * 3 + 1] = 1 / width;
    pulses[index * 3 + 2] = strength * (1 - smoothStep(PULSE.fadeOut[0] * period, PULSE.fadeOut[1] * period, age))
      * smoothStep(0, PULSE.fadeIn, age);
  }
}

function updateTransitions(scene: OrbScene, elapsed: number) {
  const targetReady = scene.mood === 'ready' ? 1 : 0;
  const targetFailed = scene.mood === 'failed' ? 1 : 0;
  const targetBusy = scene.mood === 'busy' ? 1 : 0;
  const targetDark = scene.isDark ? 1 : 0;
  // An orb that starts in a state shows it settled, with none of the one-shot effects of entering it
  if (!scene.hasStarted || scene.isStill) {
    scene.hasStarted = true;
    scene.ready = targetReady;
    scene.failed = targetFailed;
    scene.busy = targetBusy;
    scene.dark = targetDark;
    scene.wasReady = targetReady === 1;
    scene.wasFailed = targetFailed === 1;
  }
  if (targetReady === 1 && !scene.wasReady) {
    scene.burstAge = 0;
    scene.breathVelocity += READY_BREATH_KICK;
  }
  if (targetFailed === 1 && !scene.wasFailed) scene.failAge = 0;
  scene.wasReady = targetReady === 1;
  scene.wasFailed = targetFailed === 1;

  const moodEase = getEase(elapsed, EASE.mood);
  scene.ready += (targetReady - scene.ready) * getEase(elapsed, EASE.ready);
  scene.failed += (targetFailed - scene.failed) * moodEase;
  scene.busy += (targetBusy - scene.busy) * moodEase;
  scene.dark += (targetDark - scene.dark) * getEase(elapsed, EASE.dark);
  scene.burstAge += elapsed;
  scene.failAge += elapsed;
  scene.tap.age += elapsed;
  scene.flashAge += elapsed;
  scene.exciteAge += elapsed;
}

// Every spring is integrated with semi-implicit Euler in small substeps
function stepSprings(scene: OrbScene, elapsed: number) {
  const { blob, lag } = scene;
  const field = FIELD[scene.mood];
  if (scene.isStill) {
    resetSprings(scene, field);
    return;
  }

  const steps = Math.max(1, Math.ceil(elapsed / SPRING.substep));
  const step = elapsed / steps;
  // The sphere follows the pointer exactly up to `softFrom` and then gently runs into a limit
  let targetX = blob.targetX;
  let targetY = blob.targetY;
  const targetDistance = Math.hypot(targetX, targetY);
  if (targetDistance > DRAG.softFrom) {
    const softDistance = DRAG.softFrom
      + DRAG.softRange * (1 - Math.exp(-(targetDistance - DRAG.softFrom) / DRAG.softRange));
    targetX *= softDistance / targetDistance;
    targetY *= softDistance / targetDistance;
  }
  const dragStiffness = blob.isDragged ? SPRING.dragStiffness : 0;

  for (let i = 0; i < steps; i++) {
    const stretch = (blob.x * blob.x + blob.y * blob.y) / SPRING.tetherRadiusSquared;
    // The damping of a free return grows with the stiffness, so the overshoot is the same at any amplitude
    const tether = blob.isDragged ? 0 : SPRING.tether * (1 + stretch);
    const damping = blob.isDragged
      ? SPRING.dragDamping
      : SPRING.damping * Math.sqrt(1 + SPRING.dampingStretch * stretch);
    blob.vx += (-tether * blob.x + dragStiffness * (targetX - blob.x) - damping * blob.vx) * step;
    blob.vy += (-tether * blob.y + dragStiffness * (targetY - blob.y) - damping * blob.vy) * step;
    blob.x += blob.vx * step;
    blob.y += blob.vy * step;

    lag.vx += (SPRING.lagStiffness * (blob.x - lag.x) - SPRING.lagDamping * lag.vx) * step;
    lag.vy += (SPRING.lagStiffness * (blob.y - lag.y) - SPRING.lagDamping * lag.vy) * step;
    lag.x += lag.vx * step;
    lag.y += lag.vy * step;

    for (let index = 0; index < ORBIT_COUNT; index++) {
      const body = scene.orbits[index];
      const { follow, stiffness, damping: orbitDamping } = ORBITS[index];
      body.vx += (stiffness * (follow * blob.x - body.x) - orbitDamping * body.vx) * step;
      body.vy += (stiffness * (follow * blob.y - body.y) - orbitDamping * body.vy) * step;
      body.x += body.vx * step;
      body.y += body.vy * step;
    }

    scene.breathVelocity += (-SPRING.breathStiffness * scene.breath - SPRING.breathDamping * scene.breathVelocity)
      * step;
    scene.breath += scene.breathVelocity * step;
    scene.fieldVelocity += (SPRING.fieldStiffness * (field - scene.field) - SPRING.fieldDamping * scene.fieldVelocity)
      * step;
    scene.field += scene.fieldVelocity * step;
  }

  const checksum = blob.x + blob.y + blob.vx + blob.vy + lag.x + lag.y + scene.breath + scene.field;
  if (!Number.isFinite(checksum)) resetSprings(scene, field);
}

function resetSprings(scene: OrbScene, field: number) {
  resetBody(scene.blob);
  resetBody(scene.lag);
  scene.orbits.forEach(resetBody);
  scene.breath = 0;
  scene.breathVelocity = 0;
  scene.field = field;
  scene.fieldVelocity = 0;
}

// The magnet, the grab strength, the squeeze, the excitement of the orbits and the inertia of the rotation
function updatePointerEffects(scene: OrbScene, elapsed: number) {
  const {
    blob, magnet, pointer, press, spin, isStill,
  } = scene;
  const isMagnetOn = !isStill && pointer.isOn;
  if (isMagnetOn) {
    const share = magnet.strength < MAGNET_JUMP_STRENGTH ? 1 : getEase(elapsed, EASE.magnet);
    magnet.x += (pointer.x - magnet.x) * share;
    magnet.y += (pointer.y - magnet.y) * share;
  }
  const pressEase = getEase(elapsed, EASE.press);
  magnet.strength += ((isMagnetOn ? 1 : 0) - magnet.strength) * pressEase;

  const offset = Math.hypot(blob.x, blob.y);
  const targetGrab = blob.isDragged && !isStill ? GRAB.min + GRAB.range * Math.min(1, offset / GRAB.fullOffset) : 0;
  scene.grab += (targetGrab - scene.grab) * getEase(elapsed, EASE.grab);
  const isSqueezed = !isStill && Boolean(press?.isOnBlob) && !getIsOrbOverloading(scene)
    && offset < SQUEEZE.maxOffset;
  scene.squeeze += ((isSqueezed ? 1 : 0) - scene.squeeze) * pressEase;
  const isExcited = !isStill && scene.exciteAge < EXCITE.hold;
  scene.excite += ((isExcited ? 1 : 0) - scene.excite) * getEase(elapsed, isExcited ? EASE.excite : EASE.calm);
  if (isStill) return;

  const isHeld = Boolean(press && !press.isOnBlob);
  if (!isHeld && Math.abs(spin.yaw) + Math.abs(spin.pitch) > MIN_SPIN) {
    rotateOrb(scene, spin.yaw * elapsed, spin.pitch * elapsed);
  }

  const share = 1 - getEase(elapsed, isHeld ? ROTATE.holdFriction : ROTATE.friction);
  spin.yaw *= share;
  spin.pitch *= share;
}

function updateOverload(scene: OrbScene, elapsed: number) {
  const { blob, effects } = scene;
  const isHeldAtEdge = !scene.isStill && blob.isDragged && !getIsOrbOverloading(scene)
    && Math.hypot(blob.x, blob.y) > OVERLOAD.holdRadius;
  scene.holdTime = isHeldAtEdge ? scene.holdTime + elapsed : 0;
  // The boil builds up while the sphere is held at the edge
  const buildUp = OVERLOAD.holdBoil * Math.min(1, scene.holdTime / OVERLOAD.holdDuration) ** 2;
  if (scene.holdTime > OVERLOAD.holdDuration) {
    scene.holdTime = 0;
    startOrbOverload(scene, OVERLOAD.holdStart);
  }

  effects.boil = 0;
  effects.boom = LONG_AGO;
  effects.life = 1;
  effects.ringScale = 1;
  effects.ringFade = 1;
  if (getIsOrbOverloading(scene)) advanceOverload(scene, elapsed);
  effects.boil = Math.max(effects.boil, buildUp);

  return effects;
}

// The overload runs through the boil, the explosion and the rebirth
function advanceOverload(scene: OrbScene, elapsed: number) {
  const { blob, effects } = scene;
  scene.overloadAge += elapsed;
  const age = scene.overloadAge;
  if (age < OVERLOAD.boilEnd) {
    effects.boil = smoothStep(0, OVERLOAD.boilEnd, age);
    return;
  }

  effects.boom = age - OVERLOAD.boilEnd;
  // The moment of the explosion
  if (age - elapsed < OVERLOAD.boilEnd) {
    scene.boom.x = blob.x;
    scene.boom.y = blob.y;
    if (blob.isDragged) releaseOrbPress(scene);
  }
  if (age >= OVERLOAD.end) scene.overloadAge = LONG_AGO;
  if (age < OVERLOAD.rebirthStart) {
    effects.life = 0;
    effects.ringScale = 1 + OVERLOAD.ringGrowth * getEase(effects.boom, OVERLOAD.ringSpeed);
    effects.ringFade = Math.exp(-effects.boom * OVERLOAD.ringFadeSpeed);
    return;
  }

  effects.life = smoothStep(OVERLOAD.rebirthStart, OVERLOAD.end, age);
  effects.ringFade = smoothStep(OVERLOAD.rebirthStart + OVERLOAD.ringReturnDelay, OVERLOAD.end, age);
}

function createBody(): Body {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
  };
}

function resetBody(body: Body) {
  body.x = 0;
  body.y = 0;
  body.vx = 0;
  body.vy = 0;
}

function applyRotation(rotation: number[], x: number, y: number, z: number, target: Vector3) {
  target[0] = rotation[0] * x + rotation[1] * y + rotation[2] * z;
  target[1] = rotation[3] * x + rotation[4] * y + rotation[5] * z;
  target[2] = rotation[6] * x + rotation[7] * y + rotation[8] * z;
}

function copyVector(source: Vector3, target: Vector3) {
  target[0] = source[0];
  target[1] = source[1];
  target[2] = source[2];
}

function writeVector(buffer: Float32Array, at: number, vector: Vector3) {
  buffer[at] = vector[0];
  buffer[at + 1] = vector[1];
  buffer[at + 2] = vector[2];
}

function writeQuad(buffer: Float32Array, at: number, x: number, y: number, z: number, w: number) {
  buffer[at] = x;
  buffer[at + 1] = y;
  buffer[at + 2] = z;
  buffer[at + 3] = w;
}

function getHash(value: number) {
  const wave = Math.sin(value * HASH.scale) * HASH.spread;

  return wave - Math.floor(wave);
}

function getNoise(value: number) {
  const index = Math.floor(value);

  return lerp(getHash(index), getHash(index + 1), smoothStep(0, 1, value - index));
}
