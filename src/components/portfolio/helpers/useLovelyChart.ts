import type LovelyChart from 'lovely-chart';
import type { LovelyChartInstance, LovelyChartParams } from 'lovely-chart';
import {
  useEffect, useLayoutEffect, useRef, useState,
} from '../../../lib/teact/teact';

import { requestMeasure } from '../../../lib/fasterdom/fasterdom';
import { handleChunkLoadError } from '../../../util/chunkLoading';
import { ensureLovelyChart } from './lovelyChart.async';

import useLastCallback from '../../../hooks/useLastCallback';

import styles from './useLovelyChart.module.scss';

const CHART_SWAP_DURATION_MS = 250;

interface ChartLayer {
  instance: LovelyChart;
  element: HTMLElement;
  updateKey?: string;
}

/**
 * Draws `params` in the container, cross-fading each new chart over the one before. Params of the same `updateKey`
 * as the chart on screen update it in place instead, keeping the lines the reader hid.
 */
export default function useLovelyChart(params?: LovelyChartParams, isZoomable = false, updateKey?: string) {
  const containerRef = useRef<HTMLDivElement>();
  const currentLayerRef = useRef<ChartLayer>();
  const pendingLayerRef = useRef<ChartLayer>();
  /** Retires the chart a new one replaced once the cross-fade ends, whatever params arrive meanwhile */
  const swapTimerRef = useRef<number>();
  const [isReady, setIsReady] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !params) return undefined;

    let isCancelled = false;

    // On a failed load the chart stays unrendered until the next `params` change retries it
    void ensureLovelyChart().then((LovelyChart) => {
      requestMeasure(() => {
        if (isCancelled) return;

        const current = currentLayerRef.current;
        if (current && updateKey !== undefined && current.updateKey === updateKey) {
          current.instance.update(params, { shouldKeepFilter: true });
          return;
        }

        window.clearTimeout(swapTimerRef.current);
        pendingLayerRef.current?.instance.destroy();
        pendingLayerRef.current = undefined;

        const previous = currentLayerRef.current;
        const instance = new LovelyChart(container, params);
        const element = container.lastElementChild as HTMLElement | null;
        if (!element) {
          instance.destroy();
          return;
        }

        currentLayerRef.current = { instance, element, updateKey };
        element.classList.add(styles.chartEntering);
        setIsReady(true);

        if (previous) {
          previous.element.classList.add(styles.chartUnder);
          pendingLayerRef.current = previous;
          swapTimerRef.current = window.setTimeout(() => {
            previous.instance.destroy();
            if (pendingLayerRef.current === previous) pendingLayerRef.current = undefined;
          }, CHART_SWAP_DURATION_MS);
        }
      });
    }).catch(handleChunkLoadError('useLovelyChart'));

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks-static-deps/exhaustive-deps
  }, [params]);

  useEffect(() => {
    const container = containerRef.current;
    if (!isZoomable || !container) return undefined;

    const sync = () => {
      setIsZoomed(Boolean(
        container.querySelector('.lovely-chart--header-zoom-out-control:not(.lovely-chart--state-hidden)'),
      ));
    };
    const observer = new MutationObserver(sync);
    observer.observe(container, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class'],
    });
    sync();
    return () => {
      observer.disconnect();
      setIsZoomed(false);
    };
  }, [isZoomable]);

  useEffect(() => () => {
    window.clearTimeout(swapTimerRef.current);
    destroyLovelyChartInstances(
      pendingLayerRef.current?.instance,
      currentLayerRef.current?.instance,
    );
    pendingLayerRef.current = undefined;
    currentLayerRef.current = undefined;
  }, []);

  // The chart on screen, which tells where it drew its labels
  const getChart = useLastCallback(() => currentLayerRef.current?.instance);

  return {
    containerRef, isReady, isZoomed, getChart,
  };
}

export function destroyLovelyChartInstances(...instances: Array<LovelyChartInstance | undefined>) {
  new Set(instances.filter(Boolean)).forEach((instance) => instance.destroy());
}
