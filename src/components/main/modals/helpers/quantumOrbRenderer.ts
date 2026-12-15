import type { QuantumOrbMood } from './quantumOrbConfig';
import type { OrbPointerTarget } from './quantumOrbPointer';

import { requestMutation } from '../../../../lib/fasterdom/fasterdom';
import {
  clamp, getEase, lerp, smoothStep,
} from '../../../../util/math';
import linkWebGlProgram from '../../../agent/helpers/linkWebGlProgram';
import {
  ADAPT, AMBIENT_SCALE, GLOW_BIRTH_END, LONG_AGO, MAX_FRAME_SECONDS, PALETTE, PALETTE_UNIFORMS, SQUEEZE, TRAIL,
} from './quantumOrbConfig';
import {
  advanceOrbScene,
  computeOrbits,
  computePulses,
  createOrbitBuffers,
  createOrbScene,
  createPulseBuffer,
  setOrbMood,
} from './quantumOrbPhysics';
import { listenToOrbPointer } from './quantumOrbPointer';
import {
  AMBIENT_FRAGMENT_SHADER, MAIN_FRAGMENT_SHADER, VERTEX_ATTRIBUTE, VERTEX_SHADER,
} from './quantumOrbShaders';

export type { QuantumOrbMood };

interface QuantumOrbOptions extends OrbPointerTarget {
  mood: QuantumOrbMood;
  /** Shows a still picture with no effects and no interaction */
  isStill: boolean;
  isDark: boolean;
  /** A paused orb draws no frames */
  isPaused: boolean;
  /** Called when the orb loses its WebGL context and can no longer draw */
  onFail: NoneToVoidFunction;
  /** Called on each frame with the offset of the sphere from its resting place, in CSS pixels */
  onMove?: (x: number, y: number) => void;
}

type UniformLocation = ReturnType<WebGLRenderingContext['getUniformLocation']>;

interface OrbProgram<T extends string> {
  program: WebGLProgram;
  uniforms: Record<T, UniformLocation>;
}

type GlResources = NonNullable<ReturnType<typeof createGlResources>>;

const AMBIENT_UNIFORMS = ['uRes', 'uCenter', 'uScale', 'uT', 'uOff', 'uBoomP', 'uBoom', 'uGlowOn'] as const;
const MAIN_UNIFORMS = [
  'uRes', 'uCenter', 'uScale', 'uT', 'uAmb', 'uReady', 'uFail', 'uBusy', 'uDark', 'uBurst', 'uFB', 'uFlash', 'uTapT',
  'uBoil', 'uBoom', 'uLife', 'uSeed', 'uGrab', 'uSq', 'uBreath', 'uField', 'uMagOn', 'uMag', 'uOff', 'uTapP', 'uDef',
  'uVel', 'uBoomP', 'uR0', 'uR1', 'uR2', ...PALETTE_UNIFORMS, 'uPulse', 'uRO', 'uRE1', 'uRE2', 'uRN3', 'uRA', 'uRB',
  'uREl', 'uTrail', 'uRingFade',
] as const;
// Without a usable GPU, the browser renders WebGL on the CPU, and the still picture costs less
const CONTEXT_ATTRIBUTES: WebGLContextAttributes = {
  alpha: true, premultipliedAlpha: true, antialias: false, depth: false, failIfMajorPerformanceCaveat: true,
};
const MAX_PIXEL_RATIO = 2;
// One triangle that covers the whole viewport
const FULLSCREEN_TRIANGLE = [-1, -1, 3, -1, -1, 3];
const INITIAL_FRAME_SECONDS = 0.0167;
const MAX_MEASURED_FRAME_SECONDS = 0.25;
const FRAME_AVERAGING_SECONDS = 0.4;
const MIN_BREATH = -0.3;
const MAX_BREATH = 0.4;
// eslint-disable-next-line no-null/no-null -- WebGL takes `null` for the canvas framebuffer and for empty texture data
const WEBGL_NONE = null;

/**
 * Draws the orb of the Quantum Readiness screen: a ferrofluid sphere with three orbits over a lattice, which follows
 * the pointer and changes with the mood. Returns `undefined` without WebGL.
 */
export function startQuantumOrb({
  canvas, surface, size, center, mood, isStill, isDark, isPaused: isInitiallyPaused, onFail, onMove,
}: QuantumOrbOptions) {
  const gl = canvas.getContext('webgl', CONTEXT_ATTRIBUTES);
  if (!gl) return undefined;

  const resources = createGlResources(gl);
  if (!resources) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return undefined;
  }

  const scene = createOrbScene(mood, isStill, isDark);
  const orbits = createOrbitBuffers();
  const pulses = createPulseBuffer();
  const view = {
    width: 1, height: 1, ambientWidth: 1, ambientHeight: 1, scale: 1,
  };
  const startedAt = performance.now();
  let pixelRatio = getPixelRatio();
  let quality = 1;
  let hasFrame = false;
  let lastTick: number | undefined;
  let frameId: number | undefined;
  let isPaused = isInitiallyPaused;
  let isOnScreen = true;
  let isLost = false;
  let isSized = false;
  let isStopped = false;
  let pixelRatioQuery: MediaQueryList | undefined;

  // Adaptive resolution: a smoothed frame time, how long it has been slow, and the trial of the latest step down
  let frameSeconds = INITIAL_FRAME_SECONDS;
  let slowSeconds = 0;
  let canAdapt = !isStill;
  let trialSeconds = 0;
  let qualityBeforeTrial = 1;
  let frameSecondsBeforeTrial = 0;

  // Resizing clears the canvas, so a frame drawn before is drawn again
  function resizeCanvas() {
    canvas.width = Math.round(size.width * pixelRatio * quality);
    canvas.height = Math.round(size.height * pixelRatio * quality);
    view.width = canvas.width;
    view.height = canvas.height;
    view.scale = pixelRatio * quality;
    view.ambientWidth = Math.max(1, Math.round(view.width * AMBIENT_SCALE));
    view.ambientHeight = Math.max(1, Math.round(view.height * AMBIENT_SCALE));
    gl!.bindTexture(gl!.TEXTURE_2D, resources!.ambientTexture);
    gl!.texImage2D(
      gl!.TEXTURE_2D, 0, gl!.RGBA, view.ambientWidth, view.ambientHeight, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, WEBGL_NONE,
    );
    if (hasFrame) draw();
  }

  function setQuality(nextQuality: number) {
    quality = nextQuality;
    requestMutation(() => {
      if (isStopped || isLost) return;

      resizeCanvas();
    });
  }

  // Zooming the page or moving the window to another screen changes the pixel ratio, and the query stops matching
  function watchPixelRatio() {
    pixelRatioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    pixelRatioQuery.addEventListener('change', handlePixelRatioChange, { once: true });
  }

  function handlePixelRatioChange() {
    watchPixelRatio();
    const nextPixelRatio = getPixelRatio();
    if (nextPixelRatio === pixelRatio) return;

    pixelRatio = nextPixelRatio;
    setQuality(quality);
  }

  // Steadily slow frames lower the resolution; a step that did not help is undone and never tried again
  function adaptQuality(now: number, elapsed: number) {
    if (!canAdapt || elapsed <= 0 || elapsed >= 1 || now - startedAt < ADAPT.warmup) return;

    frameSeconds += (Math.min(elapsed, MAX_MEASURED_FRAME_SECONDS) - frameSeconds)
      * getEase(elapsed, 1 / FRAME_AVERAGING_SECONDS);
    if (trialSeconds > 0) {
      trialSeconds -= elapsed;
      if (trialSeconds <= 0 && frameSeconds > ADAPT.gain * frameSecondsBeforeTrial) {
        canAdapt = false;
        setQuality(qualityBeforeTrial);
      }
      return;
    }
    if (frameSeconds <= ADAPT.slowFrame) {
      slowSeconds = 0;
      return;
    }

    slowSeconds += elapsed;
    if (slowSeconds > ADAPT.slowFor && quality > ADAPT.minQuality) {
      qualityBeforeTrial = quality;
      frameSecondsBeforeTrial = frameSeconds;
      slowSeconds = 0;
      trialSeconds = ADAPT.settle;
      setQuality(Math.max(ADAPT.minQuality, quality * ADAPT.step));
    }
  }

  // A still orb shows none of the one-shot effects
  function getAge(age: number) {
    return scene.isStill ? LONG_AGO : age;
  }

  function draw() {
    const { ambient, main, ambientTexture, ambientFramebuffer } = resources!;
    const {
      blob, lag, magnet, rotation, effects,
    } = scene;
    const centerX = center.x * view.scale;
    const centerY = center.y * view.scale;
    onMove?.(blob.x, blob.y);

    // The first pass renders the haze and the dust into a texture
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, ambientFramebuffer);
    gl!.viewport(0, 0, view.ambientWidth, view.ambientHeight);
    gl!.useProgram(ambient.program);
    gl!.uniform2f(ambient.uniforms.uRes, view.ambientWidth, view.ambientHeight);
    gl!.uniform2f(ambient.uniforms.uCenter, centerX * AMBIENT_SCALE, centerY * AMBIENT_SCALE);
    gl!.uniform1f(ambient.uniforms.uScale, view.scale * AMBIENT_SCALE);
    gl!.uniform1f(ambient.uniforms.uT, scene.time);
    gl!.uniform2f(ambient.uniforms.uOff, blob.x, blob.y);
    gl!.uniform2f(ambient.uniforms.uBoomP, scene.boom.x, scene.boom.y);
    gl!.uniform1f(ambient.uniforms.uBoom, effects.boom);
    gl!.uniform1f(ambient.uniforms.uGlowOn, smoothStep(0, GLOW_BIRTH_END, effects.life));
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    // The second pass renders the scene onto the canvas
    const { uniforms } = main;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, WEBGL_NONE);
    gl!.viewport(0, 0, view.width, view.height);
    gl!.useProgram(main.program);
    gl!.uniform2f(uniforms.uRes, view.width, view.height);
    gl!.uniform2f(uniforms.uCenter, centerX, centerY);
    gl!.uniform1f(uniforms.uScale, view.scale);
    gl!.uniform1f(uniforms.uT, scene.time);
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, ambientTexture);
    gl!.uniform1i(uniforms.uAmb, 0);
    gl!.uniform1f(uniforms.uReady, scene.ready);
    gl!.uniform1f(uniforms.uFail, scene.failed);
    gl!.uniform1f(uniforms.uBusy, scene.busy);
    gl!.uniform1f(uniforms.uDark, scene.dark);
    gl!.uniform1f(uniforms.uBurst, getAge(scene.burstAge));
    gl!.uniform1f(uniforms.uFB, getAge(scene.failAge));
    gl!.uniform1f(uniforms.uFlash, getAge(scene.flashAge));
    gl!.uniform1f(uniforms.uTapT, getAge(scene.tap.age));
    gl!.uniform1f(uniforms.uBoil, effects.boil);
    gl!.uniform1f(uniforms.uBoom, effects.boom);
    gl!.uniform1f(uniforms.uLife, effects.life);
    gl!.uniform1f(uniforms.uSeed, scene.seed);
    gl!.uniform1f(uniforms.uGrab, scene.grab);
    gl!.uniform1f(uniforms.uSq, scene.squeeze);
    gl!.uniform1f(uniforms.uField, scene.field);
    gl!.uniform1f(uniforms.uMagOn, magnet.strength);
    gl!.uniform1f(uniforms.uBreath, clamp(scene.breath - SQUEEZE.shrink * scene.squeeze, MIN_BREATH, MAX_BREATH));
    gl!.uniform2f(uniforms.uMag, magnet.x, magnet.y);
    gl!.uniform2f(uniforms.uOff, blob.x, blob.y);
    gl!.uniform2f(uniforms.uTapP, scene.tap.x, scene.tap.y);
    gl!.uniform2f(uniforms.uDef, blob.x - lag.x, blob.y - lag.y);
    gl!.uniform2f(uniforms.uVel, blob.vx, blob.vy);
    gl!.uniform2f(uniforms.uBoomP, scene.boom.x, scene.boom.y);
    gl!.uniform3f(uniforms.uR0, rotation[0], rotation[3], rotation[6]);
    gl!.uniform3f(uniforms.uR1, rotation[1], rotation[4], rotation[7]);
    gl!.uniform3f(uniforms.uR2, rotation[2], rotation[5], rotation[8]);
    for (const name of PALETTE_UNIFORMS) {
      const { calm, ready, failed } = PALETTE[name];
      gl!.uniform3f(
        uniforms[name],
        lerp(lerp(calm[0], ready[0], scene.ready), failed[0], scene.failed),
        lerp(lerp(calm[1], ready[1], scene.ready), failed[1], scene.failed),
        lerp(lerp(calm[2], ready[2], scene.ready), failed[2], scene.failed),
      );
    }
    gl!.uniform3fv(uniforms.uPulse, pulses);
    gl!.uniform2fv(uniforms.uRO, orbits.offsets);
    gl!.uniform3fv(uniforms.uRE1, orbits.axis1);
    gl!.uniform3fv(uniforms.uRE2, orbits.axis2);
    gl!.uniform3fv(uniforms.uRN3, orbits.normals);
    gl!.uniform4fv(uniforms.uRA, orbits.shapes);
    gl!.uniform4fv(uniforms.uRB, orbits.amplitudes);
    gl!.uniform4fv(uniforms.uREl, orbits.electrons);
    gl!.uniform2f(
      uniforms.uTrail,
      lerp(TRAIL.calm.decay, TRAIL.ready.decay, scene.ready),
      lerp(TRAIL.calm.floor, TRAIL.ready.floor, scene.ready),
    );
    gl!.uniform1f(uniforms.uRingFade, effects.ringFade);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  function renderFrame(elapsed: number) {
    advanceOrbScene(scene, elapsed);
    computeOrbits(scene, orbits);
    computePulses(scene.time, pulses);
    draw();
    hasFrame = true;
  }

  function getCanPlay() {
    return isSized && !isStopped && !isLost && !isPaused && isOnScreen;
  }

  function tick(now: number) {
    frameId = undefined;
    if (!getCanPlay()) return;

    const elapsed = (now - (lastTick ?? now)) / 1000;
    lastTick = now;
    adaptQuality(now, elapsed);
    renderFrame(clamp(elapsed, 0, MAX_FRAME_SECONDS));
    frameId = requestAnimationFrame(tick);
  }

  function play() {
    if (!getCanPlay()) return;

    if (scene.isStill) {
      renderFrame(0);
    } else if (frameId === undefined) {
      lastTick = undefined;
      frameId = requestAnimationFrame(tick);
    }
  }

  function pause() {
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined;
  }

  function updatePlayback() {
    if (getCanPlay()) {
      play();
    } else {
      pause();
    }
  }

  // A lost context leaves the canvas blank, and the component shows the still picture in its place
  function handleContextLost() {
    isLost = true;
    pause();
    onFail();
  }

  // An orb scrolled out of sight draws no frames
  const visibilityObserver = new IntersectionObserver((entries) => {
    isOnScreen = entries[entries.length - 1].isIntersecting;
    updatePlayback();
  });

  canvas.addEventListener('webglcontextlost', handleContextLost);
  watchPixelRatio();
  visibilityObserver.observe(canvas);
  const stopListening = isStill ? undefined : listenToOrbPointer({
    surface, canvas, size, center,
  }, scene);
  requestMutation(() => {
    if (isStopped || isLost) return;

    resizeCanvas();
    isSized = true;
    play();
  });

  return {
    setMood(nextMood: QuantumOrbMood) {
      if (!isOnScreen) scene.hasStarted = false;
      setOrbMood(scene, nextMood);
      play();
    },
    setIsDark(isNextDark: boolean) {
      scene.isDark = isNextDark;
      play();
    },
    setIsPaused(isNextPaused: boolean) {
      isPaused = isNextPaused;
      updatePlayback();
    },
    stop() {
      isStopped = true;
      pause();
      stopListening?.();
      visibilityObserver.disconnect();
      pixelRatioQuery?.removeEventListener('change', handlePixelRatioChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      if (gl.isContextLost()) return;

      // The browser keeps only a few live contexts and takes the oldest, maybe another component's, when a new one
      // exceeds them, so the context is released at once
      deleteGlResources(gl, resources);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

function createGlResources(gl: WebGLRenderingContext) {
  const main = createProgram(gl, MAIN_FRAGMENT_SHADER, MAIN_UNIFORMS);
  const ambient = createProgram(gl, AMBIENT_FRAGMENT_SHADER, AMBIENT_UNIFORMS);
  const quad = gl.createBuffer();
  const ambientTexture = gl.createTexture();
  const ambientFramebuffer = gl.createFramebuffer();
  if (!main || !ambient || !quad || !ambientTexture || !ambientFramebuffer) {
    if (main) gl.deleteProgram(main.program);
    if (ambient) gl.deleteProgram(ambient.program);
    gl.deleteBuffer(quad);
    gl.deleteTexture(ambientTexture);
    gl.deleteFramebuffer(ambientFramebuffer);
    return undefined;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(FULLSCREEN_TRIANGLE), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, ambientTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, ambientFramebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ambientTexture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, WEBGL_NONE);

  return {
    main, ambient, quad, ambientTexture, ambientFramebuffer,
  };
}

function deleteGlResources(gl: WebGLRenderingContext, resources: GlResources) {
  gl.deleteProgram(resources.main.program);
  gl.deleteProgram(resources.ambient.program);
  gl.deleteBuffer(resources.quad);
  gl.deleteTexture(resources.ambientTexture);
  gl.deleteFramebuffer(resources.ambientFramebuffer);
}

function createProgram<T extends string>(
  gl: WebGLRenderingContext,
  fragmentShader: string,
  uniformNames: readonly T[],
): OrbProgram<T> | undefined {
  const program = linkWebGlProgram(gl, VERTEX_SHADER, fragmentShader, (linkedProgram) => {
    gl.bindAttribLocation(linkedProgram, 0, VERTEX_ATTRIBUTE);
  });
  if (!program) return undefined;

  const uniforms = {} as Record<T, UniformLocation>;
  uniformNames.forEach((name) => {
    uniforms[name] = gl.getUniformLocation(program, name);
  });

  return { program, uniforms };
}

function getPixelRatio() {
  return Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
}
