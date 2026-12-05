import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { pause } from '../../util/schedulers';

import ChartPage from './ChartPage';

const RENDER_WAIT_MS = 50;

const mockCharts: { destroy: jest.Mock }[] = [];

jest.mock('lovely-chart', () => ({
  __esModule: true,
  default: jest.fn(() => {
    const chart = { destroy: jest.fn() };
    mockCharts.push(chart);
    return chart;
  }),
}));

let root: HTMLDivElement;

beforeEach(() => {
  mockCharts.length = 0;
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  TeactDOM.render(undefined, root);
  root.remove();
});

function renderChartPage(netWorthData: unknown) {
  TeactDOM.render(
    <ChartPage netWorthData={netWorthData} pnlCumulativeData={undefined} pnlData={undefined} baseCurrency="USD" />,
    root,
  );
}

it('destroys its charts when it draws them again and when it unmounts', async () => {
  renderChartPage({ points: [[1, 10], [2, 20]] });
  await pause(RENDER_WAIT_MS);
  renderChartPage({ points: [[1, 10], [2, 30]] });
  await pause(RENDER_WAIT_MS);

  expect(mockCharts).toHaveLength(2);
  expect(mockCharts[0].destroy).toHaveBeenCalledTimes(1);
  expect(mockCharts[1].destroy).not.toHaveBeenCalled();

  TeactDOM.render(undefined, root);

  expect(mockCharts[1].destroy).toHaveBeenCalledTimes(1);
});
