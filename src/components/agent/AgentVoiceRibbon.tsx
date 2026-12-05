import React, {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import type { RGBColor } from '../../util/colors';
import type { VoiceRibbonEnding, VoiceRibbonPalette } from './helpers/voiceRibbonModel';

import { requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import { animate } from '../../util/animation';
import { parseCssColor } from '../../util/colors';
import { clamp } from '../../util/math';
import linkWebGlProgram from './helpers/linkWebGlProgram';
import {
  makeVoiceRibbonPalette,
  VOICE_RIBBON_FAR_END,
  VOICE_RIBBON_MAX_FRAME_STEP,
  VOICE_RIBBON_MAX_STRAND_COUNT,
  VOICE_RIBBON_SEND_SLIDE,
  VOICE_RIBBON_STOP_GAP,
  VOICE_RIBBON_STOP_RADIUS,
  VOICE_RIBBON_VIEW_ORIGIN,
  VoiceRibbonModel,
} from './helpers/voiceRibbonModel';
import { VOICE_RIBBON_FRAGMENT_SHADER, VOICE_RIBBON_VERTEX_SHADER } from './helpers/voiceRibbonShader';

import useAppTheme from '../../hooks/useAppTheme';
import useIsMotionDisabled from '../../hooks/useIsMotionDisabled';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import { useStateRef } from '../../hooks/useStateRef';

import styles from './AgentVoiceRibbon.module.scss';

interface OwnProps {
  /** The thread spins out of the stop button while it is true, and ends as `ending` says once it turns false */
  isRecording: boolean;
  ending: VoiceRibbonEnding;
  /** The voice's peak amplitude in the latest reading, 0 to 1 */
  level: number;
  /** From the view's leading edge to the stop button's centre, in pixels */
  stopCenter?: number;
}

const UNIFORM_NAMES = [
  'uResolution', 'uScale', 'uOrigin', 'uIsRtl', 'uLayout', 'uStopGap', 'uHistory', 'uHistoryTiming', 'uClocks',
  'uLevels', 'uTransition', 'uLook', 'uDeep', 'uCore', 'uGlow', 'uHot', 'uStrandCount',
  'uRadius', 'uBraid', 'uBend', 'uShape', 'uFlare', 'uLight', 'uSpecular',
] as const;

type UniformName = typeof UNIFORM_NAMES[number];

interface Renderer {
  gl: WebGL2RenderingContext;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
}

/** The canvas in CSS pixels and in device pixels */
interface CanvasSize {
  width: number;
  height: number;
  scale: number;
  pixelWidth: number;
  pixelHeight: number;
}

// Without WebGL 2 the strands are drawn as lines, this far apart along the thread in CSS pixels, as Android's are
const LINE_SPACING = 2;
// A line is drawn only where this much of the thread shows
const MIN_LINE_OPACITY = 0.02;
// Each line has a wider faint line of glow under it, as strong as this share of the shader's glow
const LINE_GLOW_OPACITY = 0.18;
const LINE_OPACITY = 0.9;
const MAX_PIXEL_RATIO = 3;

/**
 * A hands-free recording's voice inside the field, as on iOS and Android: a thread of light the voice spins out of the
 * stop button, whose strands braid. It runs frames only while it shows; where motion is reduced it holds still, shows
 * and goes at once, and only its brightness follows the voice. Without WebGL 2, where its shader can't be built or
 * where its context is lost, the voice is drawn as lines.
 */
function AgentVoiceRibbon({
  isRecording, ending, level, stopCenter,
}: OwnProps) {
  const lang = useLang();
  const appTheme = useAppTheme(getGlobal().settings.theme);
  const isReducedMotion = useIsMotionDisabled(getGlobal().settings.animationLevel);
  const canvasRef = useRef<HTMLCanvasElement>();
  const modelRef = useRef<VoiceRibbonModel>();
  const rendererRef = useRef<Renderer | CanvasRenderingContext2D | false>();
  // A canvas that has taken WebGL 2 gives no 2D context, so lines after a thread that couldn't be built need a new one
  const [isThreadUnavailable, setIsThreadUnavailable] = useState(false);
  const isThreadUnavailableRef = useStateRef(isThreadUnavailable);
  const isRunningRef = useRef(false);
  // The accent's palette, read from the canvas before the first frame that needs it, again for each recording and as
  // the theme changes
  const paletteRef = useRef<VoiceRibbonPalette>();
  const latestPropsRef = useStateRef({
    level, ending, isDark: appTheme === 'dark', isRtl: Boolean(lang.isRtl), isReducedMotion,
  });
  modelRef.current ??= new VoiceRibbonModel();

  // Reads, in the measure phase, what the frame's drawing needs
  const measure = useLastCallback((): CanvasSize | undefined => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (!paletteRef.current) {
      // The canvas's `color` is the accent, which the browser computes to `rgb()`
      const accent = parseCssColor(getComputedStyle(canvas).color);
      if (accent) {
        const rgb: RGBColor = [accent.red / 255, accent.green / 255, accent.blue / 255];
        paletteRef.current = makeVoiceRibbonPalette(rgb, latestPropsRef.current.isDark);
      }
    }
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const scale = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    return {
      width, height, scale, pixelWidth: Math.round(width * scale), pixelHeight: Math.round(height * scale),
    };
  });

  const handleContextLost = useLastCallback(() => {
    rendererRef.current = false;
    setIsThreadUnavailable(true);
  });

  // Draws in the mutation phase what `measure` has read
  const draw = useLastCallback((size: CanvasSize | undefined) => {
    const canvas = canvasRef.current;
    const model = modelRef.current!;
    if (!canvas || !size || (model.isFinished && !rendererRef.current)) return;
    if (rendererRef.current === undefined) {
      const webGlRenderer = isThreadUnavailableRef.current ? undefined : createRenderer(canvas);
      if (webGlRenderer) canvas.addEventListener('webglcontextlost', handleContextLost);
      rendererRef.current = webGlRenderer ?? canvas.getContext('2d') ?? false;
      if (!rendererRef.current && !isThreadUnavailableRef.current) {
        rendererRef.current = undefined;
        setIsThreadUnavailable(true);
        return;
      }
    }
    const renderer = rendererRef.current;
    if (!renderer) return;

    model.stopCenter = stopCenter ?? size.width;
    const { pixelWidth, pixelHeight } = size;
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const palette = paletteRef.current;
    if (renderer instanceof CanvasRenderingContext2D) {
      drawLines(renderer, model, palette, size, latestPropsRef.current);
    } else {
      drawThread(renderer, model, palette, size, latestPropsRef.current);
    }
  });

  // Frames run while the thread shows and moves, and stop once it has gone
  const run = useLastCallback(() => {
    if (isRunningRef.current) return;
    isRunningRef.current = true;
    let lastAt = performance.now();
    animate(() => {
      // A frame due after the thread left the field has nothing to draw: the canvas has left the document
      if (!canvasRef.current?.isConnected) {
        isRunningRef.current = false;
        return false;
      }
      const model = modelRef.current!;
      const latestProps = latestPropsRef.current;
      const now = performance.now();
      model.isReducedMotion = latestProps.isReducedMotion;
      model.step((now - lastAt) / 1000, latestProps.level);
      lastAt = now;
      const size = measure();
      requestMutation(() => draw(size));
      const shouldGoOn = !model.isFinished && !model.isReducedMotion;
      if (!shouldGoOn) isRunningRef.current = false;
      return shouldGoOn;
    }, requestMeasure);
  });

  const drawOnce = useLastCallback(() => {
    requestMeasure(() => {
      const size = measure();
      requestMutation(() => draw(size));
    });
  });

  // Without frames the levels and the transitions take their latest values at once
  const settle = useLastCallback(() => {
    const model = modelRef.current!;
    model.isReducedMotion = true;
    model.step(VOICE_RIBBON_MAX_FRAME_STEP, latestPropsRef.current.level);
    drawOnce();
  });

  // A new theme gives the thread new colours
  useEffect(() => {
    paletteRef.current = undefined;
  }, [appTheme]);

  // The thread ends as it was when the recording ended, though the field may end its recognition before it has gone
  useEffect(() => {
    const model = modelRef.current!;
    if (isRecording) {
      paletteRef.current = undefined;
      model.start();
    } else {
      model.end(latestPropsRef.current.ending);
    }
    if (latestPropsRef.current.isReducedMotion) settle();
    else run();
  }, [isRecording, latestPropsRef, run, settle]);

  useEffect(() => {
    if (isReducedMotion) settle();
    else run();
  }, [isReducedMotion, run, settle]);

  useEffect(() => {
    if (isReducedMotion) settle();
  }, [isReducedMotion, level, settle]);

  useEffect(() => {
    if (isReducedMotion) settle();
  }, [isReducedMotion, settle, stopCenter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    // A new size takes effect on the next frame, or at once where no frames run
    const observer = new ResizeObserver(() => {
      if (!isRunningRef.current) drawOnce();
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      const renderer = rendererRef.current;
      if (renderer && !(renderer instanceof CanvasRenderingContext2D)) {
        renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      rendererRef.current = undefined;
    };
  }, [drawOnce, handleContextLost, isThreadUnavailable]);

  return (
    <canvas key={isThreadUnavailable ? 'lines' : 'thread'} ref={canvasRef} className={styles.root} aria-hidden />
  );
}

export default memo(AgentVoiceRibbon);

function createRenderer(canvas: HTMLCanvasElement): Renderer | undefined {
  if (typeof WebGL2RenderingContext === 'undefined') return undefined;
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
    // Without a usable GPU, the browser renders WebGL on the CPU, and the lines cost less
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return undefined;

  const program = linkWebGlProgram(gl, VOICE_RIBBON_VERTEX_SHADER, VOICE_RIBBON_FRAGMENT_SHADER, (linked) => {
    gl.bindAttribLocation(linked, 0, 'aPosition');
  });
  if (!program) return undefined;
  gl.useProgram(program);

  // One triangle covers the canvas
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const uniforms = Object.fromEntries(UNIFORM_NAMES.map((name) => [name, gl.getUniformLocation(program, name)])) as
    Record<UniformName, WebGLUniformLocation | null>;
  return { gl, uniforms };
}

function drawThread(
  { gl, uniforms }: Renderer,
  model: VoiceRibbonModel,
  palette: VoiceRibbonPalette | undefined,
  {
    scale, pixelWidth, pixelHeight,
  }: CanvasSize,
  { isDark, isRtl }: { isDark: boolean; isRtl: boolean },
) {
  gl.viewport(0, 0, pixelWidth, pixelHeight);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (model.isFinished || !palette || !pixelWidth || !pixelHeight) return;

  const { parameters, transition } = model;
  gl.uniform2f(uniforms.uResolution, pixelWidth, pixelHeight);
  gl.uniform1f(uniforms.uScale, scale);
  gl.uniform1f(uniforms.uOrigin, VOICE_RIBBON_VIEW_ORIGIN);
  gl.uniform1f(uniforms.uIsRtl, isRtl ? 1 : 0);
  gl.uniform4f(
    uniforms.uLayout,
    VOICE_RIBBON_FAR_END,
    VOICE_RIBBON_FAR_END + parameters.fadeLength,
    model.stopCenterX,
    VOICE_RIBBON_STOP_RADIUS,
  );
  gl.uniform1f(uniforms.uStopGap, VOICE_RIBBON_STOP_GAP);
  gl.uniform1fv(uniforms.uHistory, model.history);
  gl.uniform2f(uniforms.uHistoryTiming, model.historyAge, parameters.syllableDelay);
  gl.uniform4f(uniforms.uClocks, model.braidPhase, model.silkPhase, model.bendPhase, model.breathTime);
  gl.uniform3f(uniforms.uLevels, model.fastLevel, model.slowLevel, model.isReducedMotion ? 1 : 0);
  gl.uniform3f(uniforms.uTransition, transition.reveal, transition.opacity, transition.slide);
  gl.uniform2f(uniforms.uLook, model.desaturation, isDark ? 1 : 0);
  gl.uniform3fv(uniforms.uDeep, palette.deep);
  gl.uniform3fv(uniforms.uCore, palette.core);
  gl.uniform3fv(uniforms.uGlow, palette.glow);
  gl.uniform3fv(uniforms.uHot, palette.hot);
  gl.uniform1i(uniforms.uStrandCount, parameters.strandCount);
  gl.uniform4f(
    uniforms.uRadius,
    parameters.braidRadiusAtRest,
    parameters.braidRadiusGrowth,
    parameters.strandWidthAtRest,
    parameters.strandWidthGrowth,
  );
  gl.uniform3f(uniforms.uBraid, parameters.braidTwist, parameters.braidIrregularity, parameters.strandSpread);
  gl.uniform2f(uniforms.uBend, parameters.bend, parameters.bendLength);
  gl.uniform4f(uniforms.uShape, parameters.silkTwist, parameters.heightLimit, parameters.breath, parameters.taper);
  gl.uniform3f(uniforms.uFlare, parameters.flare, parameters.curl, parameters.flareLength);
  gl.uniform4f(
    uniforms.uLight,
    parameters.coreBrightness,
    parameters.coreWidth,
    parameters.glowWidth,
    parameters.glowStrength,
  );
  gl.uniform3f(uniforms.uSpecular, parameters.glint, parameters.farStrandBrightness, parameters.whitening);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/**
 * The thread without WebGL 2, as Android draws it without its shader: each strand as a line in its colour over a
 * faint wider line of glow
 */
function drawLines(
  context: CanvasRenderingContext2D,
  model: VoiceRibbonModel,
  palette: VoiceRibbonPalette | undefined,
  {
    height, scale, pixelWidth, pixelHeight,
  }: CanvasSize,
  { isDark, isRtl }: { isDark: boolean; isRtl: boolean },
) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, pixelWidth, pixelHeight);
  const { transition, parameters } = model;
  if (model.isFinished || !palette || !pixelWidth || !pixelHeight || transition.opacity <= 0) return;

  context.setTransform(isRtl ? -scale : scale, 0, 0, scale, isRtl ? pixelWidth : 0, 0);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const middle = height / 2;
  const slide = transition.slide * VOICE_RIBBON_SEND_SLIDE;
  const strandCount = clamp(parameters.strandCount, 1, VOICE_RIBBON_MAX_STRAND_COUNT);
  const strandColors = [palette.core, isDark ? palette.glow : palette.deep, palette.glow];
  const halfWidth = parameters.strandWidthAtRest + parameters.strandWidthGrowth * model.fastLevel;
  for (let index = 0; index < strandCount; index++) {
    context.beginPath();
    let hasStarted = false;
    let strandOpacity = 0;
    for (let x = VOICE_RIBBON_FAR_END; x <= model.stopCenterX; x += LINE_SPACING) {
      const point = model.getStrandPoint(x, index);
      if (point.opacity < MIN_LINE_OPACITY) {
        hasStarted = false;
        continue;
      }
      strandOpacity = Math.max(strandOpacity, point.opacity);
      const viewX = x - VOICE_RIBBON_VIEW_ORIGIN + slide;
      if (hasStarted) context.lineTo(viewX, middle + point.y);
      else context.moveTo(viewX, middle + point.y);
      hasStarted = true;
    }
    const color = strandColors[index];
    context.lineWidth = halfWidth * 2 * (1 + parameters.glowWidth * 2);
    context.strokeStyle = formatColor(
      color, LINE_GLOW_OPACITY * parameters.glowStrength * strandOpacity * transition.opacity,
    );
    context.stroke();
    context.lineWidth = halfWidth * 2;
    context.strokeStyle = formatColor(color, LINE_OPACITY * strandOpacity * transition.opacity);
    context.stroke();
  }
}

function formatColor([red, green, blue]: RGBColor, alpha: number) {
  return `rgba(${Math.round(red * 255)}, ${Math.round(green * 255)}, ${Math.round(blue * 255)}, ${clamp(alpha, 0, 1)})`;
}
