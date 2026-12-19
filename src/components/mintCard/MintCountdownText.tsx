import React, { memo, useEffect, useMemo, useRef, useState } from '../../lib/teact/teact';

import { requestForcedReflow, requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import { animateShift } from '../../util/layoutChangeAnimation';
import { getMintCountdownWidestForms } from './helpers/mintCountdown';

import useLang from '../../hooks/useLang';
import useWindowSize from '../../hooks/useWindowSize';

import styles from './MintCountdownText.module.scss';

interface OwnProps {
  /** The time left, as `formatMintCountdown` writes it */
  time: string;
  /** The countdown's units, such as days or the clock; a change of units flips the time over */
  stageIndex: number;
}

// The words slide while the characters turn
const SHIFT_DURATION = 650;
const SHIFT_EASING = 'cubic-bezier(0.3, 0, 0.2, 1)';

/**
 * "Mint starts in …". When the countdown changes units, such as "1d 00h 00m" into "23:59:59", the old time folds
 * away and the new one folds in character by character, as on a departure board. The words around the time slide to
 * where the new length centres them. Right-to-left languages fade the new time in instead: characters laid out one by
 * one would lose the order of the digits there. The text stays on one line: where its widest form would not fit the
 * button, the whole countdown takes the smaller font that fits that form, so the size holds while the time runs.
 */
function MintCountdownText({ time, stageIndex }: OwnProps) {
  const lang = useLang();
  const lineRef = useRef<HTMLSpanElement>();
  const timeRef = useRef<HTMLSpanElement>();

  const shownTimeRef = useRef(time);
  const stageRef = useRef(stageIndex);
  const flipRef = useRef({ count: 0, from: '' });
  if (stageIndex !== stageRef.current) {
    flipRef.current = { count: flipRef.current.count + 1, from: shownTimeRef.current };
    stageRef.current = stageIndex;
  }
  shownTimeRef.current = time;
  const { count: flipCount, from } = flipRef.current;
  const isFlipping = flipCount > 0 && !lang.isRtl;
  const isFading = flipCount > 0 && lang.isRtl;

  const widestLines = useMemo(() => (
    getMintCountdownWidestForms(lang).map((form) => lang('Mint starts in %time%', form))
  ), [lang]);
  const { width: windowWidth } = useWindowSize();
  const [fontSize, setFontSize] = useState<number>();
  // Runs in the measure phase, and again once the fonts load, as they change the text's width
  useEffect(() => {
    const button = lineRef.current!.closest('button');
    // Not laid out, as in tests
    if (!button?.clientWidth) return undefined;

    let isActive = true;
    const fitFontSize = () => {
      if (!isActive) return;

      const buttonStyle = getComputedStyle(button);
      const availableWidth = button.clientWidth - parseFloat(buttonStyle.paddingLeft)
        - parseFloat(buttonStyle.paddingRight);
      const buttonFontSize = parseFloat(buttonStyle.fontSize);
      const probe = buildWidestLinesProbe(widestLines, buttonStyle);
      requestMutation(() => {
        document.body.appendChild(probe);
        requestForcedReflow(() => {
          const scale = Math.min(1, availableWidth / probe.getBoundingClientRect().width);

          return () => {
            probe.remove();
            if (isActive) setFontSize(scale < 1 ? Math.floor(buttonFontSize * scale * 4) / 4 : undefined);
          };
        });
      });
    };
    fitFontSize();
    void document.fonts.ready.then(() => requestMeasure(fitFontSize));

    return () => {
      isActive = false;
    };
  }, [widestLines, windowWidth]);

  const widthRef = useRef<number>();
  const shiftedCountRef = useRef(0);
  // Runs in the measure phase: it reads the time's width after every render and plays out a change of it
  useEffect(() => {
    const width = timeRef.current!.offsetWidth;
    const previousWidth = widthRef.current;
    widthRef.current = width;
    if (!isFlipping || flipCount === shiftedCountRef.current || previousWidth === undefined) return;

    shiftedCountRef.current = flipCount;
    const line = lineRef.current!;
    // The line is centred, so a time that got narrower by some amount moves the line's start by half of it
    requestMutation(() => animateShift(line, (width - previousWidth) / 2, 0, SHIFT_DURATION, SHIFT_EASING));
  });

  return (
    <span ref={lineRef} className={styles.countdownLine} style={fontSize ? `font-size: ${fontSize}px` : undefined}>
      {lang('Mint starts in %time%', {
        time: (
          // A new key restarts the flip or the fade
          <span key={flipCount} ref={timeRef} className={styles.countdownTime}>
            {isFlipping && <span className={styles.flipFrom} aria-hidden>{renderCharacters(from)}</span>}
            {isFlipping && <span className={styles.flipTo}>{renderCharacters(time)}</span>}
            {!isFlipping && <span className={isFading ? styles.fadeIn : undefined}>{time}</span>}
          </span>
        ),
      })}
    </span>
  );
}

// Outside the button, so the measuring leaves its text intact
function buildWidestLinesProbe(lines: string[], buttonStyle: CSSStyleDeclaration) {
  const probe = document.createElement('div');
  probe.className = styles.countdownProbe;
  probe.style.fontFamily = buttonStyle.fontFamily;
  probe.style.fontSize = buttonStyle.fontSize;
  probe.style.fontWeight = buttonStyle.fontWeight;
  probe.style.fontStyle = buttonStyle.fontStyle;
  probe.style.fontVariantNumeric = buttonStyle.fontVariantNumeric;
  probe.style.letterSpacing = buttonStyle.letterSpacing;
  probe.append(...lines.map((line) => {
    const lineElement = document.createElement('div');
    lineElement.textContent = line;
    return lineElement;
  }));

  return probe;
}

function renderCharacters(text: string) {
  return [...text].map((character, index) => (
    <span key={index} className={styles.flipSlot} style={`--index: ${index}`}>
      <span className={styles.flipCharacter}>{character}</span>
    </span>
  ));
}

export default memo(MintCountdownText);
