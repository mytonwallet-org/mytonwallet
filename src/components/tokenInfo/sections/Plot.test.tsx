import type { VirtualElement } from '../../../lib/teact/teact';
import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { ApiHistoryList } from '../../../api/types';
import type { PlotAnnotations, PlotMarker } from './Plot';

import { pause } from '../../../util/schedulers';

import Plot from './Plot';

const PRICES: ApiHistoryList = [[1704067200, 200], [1704153600, 250], [1704240000, 300]];
const HOUR = 3600;
const HOURLY_PRICES: ApiHistoryList = Array.from({ length: 101 }, (_, index) => [
  PRICES[0][0] + index * HOUR, 200 + index,
]);

const originalResizeObserver = globalThis.ResizeObserver;

// The plot draws nothing until it knows its width
beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}

    observe() {
      this.callback([{ contentRect: { width: 300 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }

    unobserve() {}

    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterAll(() => {
  globalThis.ResizeObserver = originalResizeObserver;
});

async function renderPlot<T>(plot: VirtualElement, inspect: (root: HTMLElement) => T) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    TeactDOM.render(plot, root);
    await pause(50);

    return inspect(root);
  } finally {
    TeactDOM.render(undefined, root);
    root.remove();
  }
}

function renderSeriesOpacities(backfillCount: number) {
  return renderPlot(
    <Plot prices={PRICES} backfillCount={backfillCount} selectedIndex={-1} onSelectIndex={() => {}} />,
    (root) => {
      const paths = Array.from(root.querySelectorAll('path'));
      expect(paths.length).toBeGreaterThan(0);

      return paths.map((path) => path.closest('[opacity]')?.getAttribute('opacity') ?? '1');
    },
  );
}

it('draws a token-only series at full opacity', async () => {
  expect(new Set(await renderSeriesOpacities(0))).toEqual(new Set(['1']));
});

it('dims only the stock part of a series that has token prices', async () => {
  expect(new Set(await renderSeriesOpacities(1))).toEqual(new Set(['0.4', '1']));
});

it('dims the whole series when the token has no prices of its own', async () => {
  expect(new Set(await renderSeriesOpacities(PRICES.length))).toEqual(new Set(['0.4']));
});

function renderAnnotations(
  annotations: PlotAnnotations, inspect: (root: HTMLElement) => void, prices = PRICES,
) {
  return renderPlot(
    <Plot prices={prices} selectedIndex={-1} annotations={annotations} onSelectIndex={() => {}} />,
    inspect,
  );
}

function renderMarkerDetails(selectedIndex: number, markers: PlotMarker[]) {
  return renderPlot(
    <Plot
      prices={HOURLY_PRICES}
      selectedIndex={selectedIndex}
      annotations={{ markers, levels: [] }}
      renderMarkerDetails={(keys) => <span data-keys={keys.join(',')} />}
      onSelectIndex={() => {}}
    />,
    (root) => ({ keys: root.querySelector('[data-keys]')?.getAttribute('data-keys'), text: root.textContent }),
  );
}

function makeTrade(key: string, hour: number): PlotMarker {
  return { key, time: HOURLY_PRICES[hour][0], price: 250, icon: 'icon-trend-up', tone: 'positive' };
}

it('describes the three trades nearest to the selection, newest first, and counts the rest', async () => {
  const { keys, text } = await renderMarkerDetails(50, [
    makeTrade('before', 49),
    makeTrade('at', 50),
    makeTrade('after', 51),
    makeTrade('farther', 53),
    makeTrade('away', 90),
  ]);

  expect(keys).toBe('after,at,before');
  expect(text).toContain('+1');
});

it('describes no trades away from the selection or without one', async () => {
  const trades = [makeTrade('at', 50)];

  expect((await renderMarkerDetails(70, trades)).keys).toBeUndefined();
  expect((await renderMarkerDetails(-1, trades)).keys).toBeUndefined();
});

it('marks the events of the period and leaves out an earlier one', async () => {
  await renderAnnotations({
    markers: [
      { key: 'inside', time: 1704153600, price: 250, icon: 'icon-send-alt', tone: 'positive' },
      { key: 'earlier', time: 1703980800, price: 210, icon: 'icon-receive-alt', tone: 'negative' },
    ],
    levels: [],
  }, (root) => {
    expect(root.querySelectorAll('.icon-send-alt')).toHaveLength(1);
    expect(root.querySelector('.icon-receive-alt')).toBeNull();
  });
});

it('stretches the plotted range to the price of an event, so a line at that price is not pinned', async () => {
  await renderAnnotations({
    markers: [{ key: 'event', time: 1704153600, price: 400, icon: 'icon-arrow-up', tone: 'positive' }],
    levels: [{ key: 'level', price: 400, label: 'Level' }],
  }, (root) => {
    expect(root.querySelector('.icon-arrow-up')).not.toBeNull();
    expect(root.querySelector('.icon-chevron-down')).toBeNull();
    expect(root.querySelectorAll('line')).toHaveLength(1);
  });
});

it('pins the prices beyond the plotted range to its edges with a chevron and hides their lines', async () => {
  await renderAnnotations({
    markers: [],
    levels: [
      { key: 'above', price: 400, label: 'Above' },
      { key: 'inside', price: 250, label: 'Inside' },
      { key: 'below', price: 100, label: 'Below' },
    ],
  }, (root) => {
    const pinnedLabels = Array.from(
      root.querySelectorAll('.icon-chevron-down'),
      (chevron) => chevron.parentElement!.textContent,
    );

    expect(pinnedLabels.sort()).toEqual(['Above', 'Below']);
    expect(root.textContent).toContain('Inside');
    expect(root.querySelectorAll('line')).toHaveLength(1);
  });
});

it('pins a price above a flat series to the top edge', async () => {
  await renderAnnotations({
    markers: [],
    levels: [
      { key: 'above', price: 120, label: 'Above' },
      { key: 'flat', price: 100, label: 'Flat' },
    ],
  }, (root) => {
    const labelTops = Object.fromEntries(Array.from(
      root.querySelectorAll<HTMLElement>('[style*="top"]'),
      (label) => [label.textContent, parseFloat(label.style.top)],
    ));

    expect(labelTops.Above).toBeLessThan(labelTops.Flat);
  }, [[1704067200, 100]]);
});
