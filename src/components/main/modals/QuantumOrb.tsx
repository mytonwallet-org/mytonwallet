import { onFullyIdle } from '../../../lib/teact/heavyAnimation';
import React, { memo, useEffect, useRef } from '../../../lib/teact/teact';
import { withGlobal } from '../../../global';

import type { Theme } from '../../../global/types';
import type { QuantumOrbMood } from './helpers/quantumOrbRenderer';

import { forceMutation, requestMutation } from '../../../lib/fasterdom/fasterdom';
import buildClassName from '../../../util/buildClassName';
import buildStyle from '../../../util/buildStyle';
import { startQuantumOrb } from './helpers/quantumOrbRenderer';

import useAppTheme from '../../../hooks/useAppTheme';
import useFlag from '../../../hooks/useFlag';
import useIsMotionDisabled from '../../../hooks/useIsMotionDisabled';
import useIsPageVisible from '../../../hooks/useIsPageVisible';
import { useStateRef } from '../../../hooks/useStateRef';

import styles from './QuantumOrb.module.scss';

import orbUrl from '../../../assets/quantum-readiness-orb.svg';
import busyDarkUrl from '../../../assets/quantum-readiness-orb-busy-dark.webp';
import busyLightUrl from '../../../assets/quantum-readiness-orb-busy-light.webp';
import calmDarkUrl from '../../../assets/quantum-readiness-orb-calm-dark.webp';
import calmLightUrl from '../../../assets/quantum-readiness-orb-calm-light.webp';
import readyDarkUrl from '../../../assets/quantum-readiness-orb-ready-dark.webp';
import readyLightUrl from '../../../assets/quantum-readiness-orb-ready-light.webp';

interface OwnProps {
  mood: QuantumOrbMood;
  hasBadge?: boolean;
}

interface StateProps {
  theme: Theme;
  animationLevel: number;
  isAppLockActive?: boolean;
}

const CANVAS_SIZE = { width: 420, height: 394 };
// The orb's center on the canvas, which stands at the center of the hero
const ORB_CENTER = { x: CANVAS_SIZE.width / 2, y: 168 };
const CANVAS_STYLE = buildStyle(
  `--orb-width: ${CANVAS_SIZE.width}px`,
  `--orb-height: ${CANVAS_SIZE.height}px`,
  `--orb-center-y: ${ORB_CENTER.y}px`,
);
const STILL_SIZE = 96;
// The first frame of the moods an orb starts in, shown until the orb itself starts
const POSTERS: Partial<Record<QuantumOrbMood, { light: string; dark: string }>> = {
  calm: { light: calmLightUrl, dark: calmDarkUrl },
  busy: { light: busyLightUrl, dark: busyDarkUrl },
  ready: { light: readyLightUrl, dark: readyDarkUrl },
};

function QuantumOrb({
  mood, hasBadge, theme, animationLevel, isAppLockActive,
}: OwnProps & StateProps) {
  const canvasRef = useRef<HTMLCanvasElement>();
  const surfaceRef = useRef<HTMLDivElement>();
  const orbRef = useRef<ReturnType<typeof startQuantumOrb>>();
  const [isUnsupported, markUnsupported] = useFlag();
  const [isStarted, markStarted, markNotStarted] = useFlag();
  const isStill = useIsMotionDisabled(animationLevel);
  const isDark = useAppTheme(theme) === 'dark';
  const isPageVisible = useIsPageVisible();
  const isPaused = !isPageVisible || Boolean(isAppLockActive);
  const moodRef = useStateRef(mood);
  const isDarkRef = useStateRef(isDark);
  const isPausedRef = useStateRef(isPaused);
  const posterUrl = isStill ? undefined : POSTERS[mood]?.[isDark ? 'dark' : 'light'];

  useEffect(() => {
    if (isUnsupported) return undefined;

    let isCancelled = false;
    let orb: ReturnType<typeof startQuantumOrb>;
    let hero: HTMLElement | undefined;
    markNotStarted();
    // Compiling the shaders blocks the main thread, so the orb starts once the opening animation of the modal ends
    onFullyIdle(() => {
      const canvas = canvasRef.current;
      const surface = surfaceRef.current;
      if (isCancelled || !canvas || !surface) return;

      hero = surface.parentElement ?? undefined;
      orb = startQuantumOrb({
        canvas,
        surface,
        size: CANVAS_SIZE,
        center: ORB_CENTER,
        mood: moodRef.current,
        isStill,
        isDark: isDarkRef.current,
        isPaused: isPausedRef.current,
        onFail: markUnsupported,
        onStart: markStarted,
        // The badge of the modal and its cutout in the canvas follow the sphere through these variables, written in
        // the frame of the draw, since a mutation requested from an animation frame waits for the next one
        onMove: (x, y) => {
          if (isCancelled || !hero) return;
          forceMutation(() => {
            hero!.style.setProperty('--orb-shift-x', `${x.toFixed(1)}px`);
            hero!.style.setProperty('--orb-shift-y', `${y.toFixed(1)}px`);
          }, hero);
        },
      });
      if (!orb) {
        markUnsupported();
        return;
      }

      orbRef.current = orb;
    });

    return () => {
      isCancelled = true;
      orbRef.current = undefined;
      orb?.stop();
      // The still picture stands in the middle, so the badge goes back there with it
      requestMutation(() => {
        hero?.style.removeProperty('--orb-shift-x');
        hero?.style.removeProperty('--orb-shift-y');
      });
    };
  }, [isDarkRef, isPausedRef, isStill, isUnsupported, moodRef]);

  useEffect(() => {
    orbRef.current?.setMood(mood);
  }, [mood]);

  useEffect(() => {
    orbRef.current?.setIsDark(isDark);
  }, [isDark]);

  useEffect(() => {
    orbRef.current?.setIsPaused(isPaused);
  }, [isPaused]);

  if (isUnsupported) {
    return (
      <img
        className={buildClassName(styles.still, hasBadge && styles.stillWithBadge)}
        src={orbUrl}
        alt=""
        width={STILL_SIZE}
        height={STILL_SIZE}
      />
    );
  }

  // An orb releases its context as it stops, so the next one draws on a canvas of its own. The `capture-scroll` class
  // keeps a downward drag of the sphere from closing the modal.
  return (
    <>
      {posterUrl && (
        <img
          className={buildClassName(
            styles.poster, isStarted && styles.posterHidden, hasBadge && styles.canvasWithBadge,
          )}
          style={CANVAS_STYLE}
          src={posterUrl}
          alt=""
        />
      )}
      <canvas
        key={isStill ? 'still' : 'moving'}
        ref={canvasRef}
        className={buildClassName(styles.canvas, isStarted && styles.started, hasBadge && styles.canvasWithBadge)}
        style={CANVAS_STYLE}
        aria-hidden
      />
      <div
        ref={surfaceRef}
        className={buildClassName(styles.surface, 'capture-scroll')}
        style={CANVAS_STYLE}
        aria-hidden
      />
    </>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => ({
  theme: global.settings.theme,
  animationLevel: global.settings.animationLevel,
  isAppLockActive: global.isAppLockActive,
}))(QuantumOrb));
