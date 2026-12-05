import { type ElementRef, useRef } from '../../../lib/teact/teact';

import { requestForcedReflow } from '../../../lib/fasterdom/fasterdom';
import { suppressStrict } from '../../../lib/fasterdom/stricterdom';
import buildClassName from '../../../util/buildClassName';

import useLastCallback from '../../../hooks/useLastCallback';

const MIN_SIZE_SCALE = 0.25; // 12px

function useFontScalePreview(inputRef: ElementRef<HTMLElement>, cssVarName = '--font-size-scale-preview') {
  const isFontChangedRef = useRef(false);
  const measureEl = useRef(document.createElement('div'));
  const isMeasurePendingRef = useRef(false);

  // Measures after the layout effects of the frame, as `useFontScale` does
  const updateFontScale = useLastCallback(() => {
    if (isMeasurePendingRef.current) return;

    isMeasurePendingRef.current = true;
    requestForcedReflow(() => {
      isMeasurePendingRef.current = false;

      const input = inputRef.current;
      const scale = measureFontScale(input);
      if (scale === undefined) return undefined;

      return () => {
        input!.style.setProperty(cssVarName, scale.toString());
      };
    });
  });

  function measureFontScale(input?: HTMLElement): number | undefined {
    return suppressStrict(() => {
      if (!input?.offsetParent) return undefined;

      const { clientWidth: width } = input.parentElement!;
      const { paddingLeft, paddingRight } = getComputedStyle(input.parentElement!);
      const availableWidth = width - parseFloat(paddingLeft) - parseFloat(paddingRight);

      measureEl.current.className = buildClassName(input.className, 'measure-hidden');
      measureEl.current.style.width = `${availableWidth}px`;
      measureEl.current.innerHTML = '';
      measureEl.current.append(...input.cloneNode(true).childNodes);
      document.body.appendChild(measureEl.current);

      let scale = 1;

      while (scale > MIN_SIZE_SCALE) {
        measureEl.current.style.setProperty(cssVarName, scale.toString());

        if (measureEl.current.scrollWidth <= availableWidth) break;
        scale -= 0.05;
      }

      isFontChangedRef.current = scale < 1;
      document.body.removeChild(measureEl.current);
      measureEl.current.className = '';

      return scale;
    });
  }

  return { updateFontScale, isFontChangedRef };
}

export default useFontScalePreview;
