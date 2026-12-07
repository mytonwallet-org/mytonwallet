import React, {
  memo, useEffect, useRef,
} from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import { ANIMATION_LEVEL_MIN } from '../../config';
import { requestMutation } from '../../lib/fasterdom/fasterdom';
import { animate } from '../../util/animation';
import buildClassName from '../../util/buildClassName';
import { DESIGN_PIXEL, DICTATION_CIRCLE_SIZE } from './helpers/agentFieldMetrics';

import useLang from '../../hooks/useLang';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useStateRef } from '../../hooks/useStateRef';

import AgentIcon from './AgentIcon';

import styles from './AgentDictationCircle.module.scss';

/** Held, the circle follows the finger; a hands-free recording's is the stop; a failure's is red with a cross */
export type AgentDictationCircleMode = 'holding' | 'stop' | 'failed';

interface OwnProps {
  /** Where the circle rests, in the window: where the microphone stood as the recording started */
  anchor?: { x: number; y: number };
  mode: AgentDictationCircleMode;
  /** The circle came up only to show a failure, out of the microphone */
  isFailureOnly?: boolean;
  isClosing?: boolean;
  /** The input level, 0 to 1 */
  level: number;
  /**
   * How far the finger has taken the circle along the field, in pixels. The circle reads it on every frame, so that
   * the finger's moves do not render the circle.
   */
  getDrag: () => number;
  /** The stop is tapped, or pressed from the keyboard, which it takes the focus for */
  onStop: NoneToVoidFunction;
}

const OUTER_MIN = 66 * DESIGN_PIXEL;
const OUTER_MAX = 108 * DESIGN_PIXEL;
const WAVE_POINT_COUNT = 8;
const WAVE_MIN_RADIUS = 1 / 1.1;
const WAVE_ANGLE_JITTER = Math.PI / 24;
// A cubic segment per eighth of a circle
const WAVE_HANDLE = (4 / 3) * Math.tan(Math.PI / (2 * WAVE_POINT_COUNT));
// The share of the smoothed level kept per frame at this frame rate
const LEVEL_SMOOTHING = 0.9;
const LEVEL_SMOOTHING_FRAME_RATE = 60;
// A late frame moves the waves on by at most this many seconds
const MAX_FRAME_STEP = 0.1;
// The waves change shape this many times a second in silence, and up to the sum of both as the voice peaks
const MORPH_RATE_MIN = 0.9;
const MORPH_RATE_GAIN = 3.1;
const FOLLOW_SHARE = 0.3;
// The waves' canvas, with room for the widest wave
const WAVES_SIZE = Math.ceil(OUTER_MAX * 1.05);
const WAVES_VIEW_BOX = `${-WAVES_SIZE / 2} ${-WAVES_SIZE / 2} ${WAVES_SIZE} ${WAVES_SIZE}`;

interface WavePoint {
  radius: number;
  angle: number;
}

/**
 * The circle over the microphone while the user dictates, with voice waves around it, after Telegram's voice
 * recording, as on mobile
 */
function AgentDictationCircle({
  anchor, mode, isFailureOnly, isClosing, level, getDrag, onStop,
}: OwnProps) {
  const lang = useLang();
  const isReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const followRef = useRef<HTMLDivElement>();
  const outerRef = useRef<SVGPathElement>();
  const innerRef = useRef<SVGPathElement>();
  const centreRef = useRef<HTMLButtonElement>();
  // The waves stand still where motion is reduced
  const isStill = isReducedMotion || getGlobal().settings.animationLevel === ANIMATION_LEVEL_MIN;
  const latestPropsRef = useStateRef({
    level, getDrag, isStill, isClosing,
  });

  // The stop takes the focus, so Enter finishes the recording, as the stop's tap does
  useEffect(() => {
    if (mode === 'stop' && !isClosing) centreRef.current?.focus();
  }, [isClosing, mode]);

  useEffect(() => {
    let isRunning = true;
    let lastAt = Date.now();
    let smoothedLevel = 0;
    let loudestLevel = 0;
    let from = createWaveShape();
    let to = createWaveShape();
    let morphProgress = 0;
    let morphDuration = getMorphDuration(0);
    let innerFrom = createWaveShape();
    let innerTo = createWaveShape();
    let offset = latestPropsRef.current.getDrag();

    animate(() => {
      if (!isRunning) return false;
      const now = Date.now();
      const frameStep = Math.min(MAX_FRAME_STEP, (now - lastAt) / 1000);
      lastAt = now;
      const {
        level: currentLevel, getDrag: getCurrentDrag, isStill: isWaveStill, isClosing: isLeaving,
      } = latestPropsRef.current;

      const keep = LEVEL_SMOOTHING ** (frameStep * LEVEL_SMOOTHING_FRAME_RATE);
      smoothedLevel = smoothedLevel * keep + currentLevel * (1 - keep);
      loudestLevel = Math.max(loudestLevel, currentLevel);
      if (!isWaveStill) {
        morphProgress += frameStep / morphDuration;
        if (morphProgress >= 1) {
          from = to;
          to = createWaveShape();
          innerFrom = innerTo;
          innerTo = createWaveShape();
          morphProgress = 0;
          morphDuration = getMorphDuration(loudestLevel);
          loudestLevel = 0;
        }
      }

      const ease = isWaveStill ? 0 : 0.5 - Math.cos(Math.PI * morphProgress) / 2;
      const outerDiameter = isWaveStill ? OUTER_MIN : OUTER_MIN + (OUTER_MAX - OUTER_MIN) * smoothedLevel;
      // The three circles grow by one ratio
      const innerDiameter = Math.sqrt(DICTATION_CIRCLE_SIZE * outerDiameter);
      outerRef.current?.setAttribute('d', buildWavePath(mixWaveShapes(from, to, ease), outerDiameter / 2));
      innerRef.current?.setAttribute('d', buildWavePath(mixWaveShapes(innerFrom, innerTo, ease), innerDiameter / 2));

      // A closing circle shrinks away where it is
      if (isLeaving) return true;

      // The circle closes a share of the way to the finger every frame, or keeps up with it where motion is reduced
      offset += (getCurrentDrag() - offset) * (isWaveStill ? 1 : FOLLOW_SHARE);
      if (followRef.current) {
        followRef.current.style.transform = `translateX(${offset}px)`;
      }

      return true;
    }, requestMutation);

    return () => {
      isRunning = false;
    };
  }, [latestPropsRef]);

  return (
    <div
      className={buildClassName(
        styles.root,
        !anchor && styles.anchoredInField,
        mode === 'failed' && (isFailureOnly ? styles.failedFromMicrophone : styles.failed),
        isClosing && styles.closing,
      )}
      style={anchor && `--anchor-x: ${anchor.x}px; --anchor-y: ${anchor.y}px`}
    >
      <div ref={followRef} className={styles.follow}>
        <div className={styles.present}>
          <div className={buildClassName(styles.size, mode === 'stop' && styles.sizeStop)}>
            <svg
              className={buildClassName(styles.waves, mode !== 'holding' && styles.wavesHidden)}
              viewBox={WAVES_VIEW_BOX}
              style={`width: ${WAVES_SIZE}px; height: ${WAVES_SIZE}px`}
              aria-hidden
            >
              <path ref={outerRef} className={styles.outerWave} />
              <path ref={innerRef} className={styles.innerWave} />
            </svg>
            <button
              ref={centreRef}
              type="button"
              className={buildClassName(styles.centre, mode === 'stop' && styles.centreStop)}
              aria-label={lang('$agent_dictation_finish')}
              tabIndex={mode === 'stop' ? 0 : -1}
              disabled={mode !== 'stop' || isClosing}
              onClick={onStop}
            >
              <AgentIcon
                name="microphoneFilled"
                className={buildClassName(
                  styles.glyph, styles.glyphMicrophone, mode === 'holding' && styles.glyphShown,
                )}
              />
              <span
                className={buildClassName(styles.glyph, styles.glyphStop, mode === 'stop' && styles.glyphShown)}
                aria-hidden
              />
              <AgentIcon
                name="cross"
                className={buildClassName(styles.glyph, mode === 'failed' && styles.glyphShown)}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(AgentDictationCircle);

function getMorphDuration(loudestLevel: number) {
  return 1 / (MORPH_RATE_MIN + MORPH_RATE_GAIN * loudestLevel);
}

function createWaveShape(): WavePoint[] {
  return Array.from({ length: WAVE_POINT_COUNT }, () => ({
    radius: WAVE_MIN_RADIUS + Math.random() * (1 - WAVE_MIN_RADIUS),
    angle: (Math.random() - 0.5) * WAVE_ANGLE_JITTER,
  }));
}

function mixWaveShapes(from: WavePoint[], to: WavePoint[], progress: number): WavePoint[] {
  return from.map((point, index) => ({
    radius: point.radius + (to[index].radius - point.radius) * progress,
    angle: point.angle + (to[index].angle - point.angle) * progress,
  }));
}

// A closed curve through the points, with the handles of a circle of each point's radius
function buildWavePath(points: WavePoint[], nominalRadius: number) {
  const vertices = points.map(({ radius, angle }, index) => {
    const theta = (index / points.length) * 2 * Math.PI + angle;
    const pointRadius = radius * nominalRadius;
    return {
      x: Math.cos(theta) * pointRadius,
      y: Math.sin(theta) * pointRadius,
      tangentX: -Math.sin(theta) * pointRadius * WAVE_HANDLE,
      tangentY: Math.cos(theta) * pointRadius * WAVE_HANDLE,
    };
  });

  let path = `M${format(vertices[0].x)} ${format(vertices[0].y)}`;
  vertices.forEach((vertex, index) => {
    const next = vertices[(index + 1) % vertices.length];
    path += `C${format(vertex.x + vertex.tangentX)} ${format(vertex.y + vertex.tangentY)} `
      + `${format(next.x - next.tangentX)} ${format(next.y - next.tangentY)} ${format(next.x)} ${format(next.y)}`;
  });
  return `${path}Z`;
}

function format(value: number) {
  return value.toFixed(1);
}
