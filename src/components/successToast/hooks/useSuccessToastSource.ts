import type { ElementRef } from '../../../lib/teact/teact';
import { useEffect } from '../../../lib/teact/teact';

import { warmUpEdgeLight } from '../helpers/edgeLight';

// After the screen transition, which the GPU setup would otherwise slow down
const LIGHT_WARM_UP_DELAY = 500;

// In mount order, so the last one is the confirmation the user just accepted
const sources: HTMLElement[] = [];

export default function useSuccessToastSource(ref: ElementRef<HTMLElement>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    sources.push(element);
    let releaseLight: NoneToVoidFunction | undefined;
    const warmUpTimeout = window.setTimeout(() => {
      releaseLight = warmUpEdgeLight();
    }, LIGHT_WARM_UP_DELAY);

    return () => {
      sources.splice(sources.indexOf(element), 1);
      window.clearTimeout(warmUpTimeout);
      releaseLight?.();
    };
  }, [ref]);
}

/**
 * Skips headers mounted later out of sight, such as in a hidden slide. Reads layout, so call it in the measure phase.
 */
export function getSuccessToastSource() {
  for (let i = sources.length - 1; i >= 0; i--) {
    const source = sources[i];
    if (!source.isConnected) continue;

    const { width, height } = source.getBoundingClientRect();
    if (width && height) return source;
  }

  return undefined;
}
