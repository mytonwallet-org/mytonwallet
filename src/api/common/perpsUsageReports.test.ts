import type { ApiPerpsOrderOperation } from '../types';

import { fetchWithTimeout } from '../../util/fetch';
import { reportPerpsOrder } from './perpsUsageReports';

jest.mock('../../util/fetch', () => ({ fetchWithTimeout: jest.fn() }));
jest.mock('./backend', () => ({ getBackendHeaders: () => ({}) }));

const ADDRESS = `0x${'11'.repeat(20)}`;
const USDT_ON_TON = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';

const started: ApiPerpsOrderOperation = {
  id: 'op-1', kind: 'perpsOrder', accountId: '0-ton-mainnet', state: 'running', createdAt: 1, updatedAt: 1,
  steps: [{ id: 'deposit', state: 'running' }, { id: 'trade', state: 'pending' }],
  order: {
    kind: 'open', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5, address: ADDRESS, amount: '25',
    deposit: { tokenId: USDT_ON_TON, symbol: 'USD₮', amount: '25.4' },
  },
};

function readReports() {
  return jest.mocked(fetchWithTimeout).mock.calls.map(([, init]) => JSON.parse(init!.body as string));
}

beforeEach(() => {
  jest.mocked(fetchWithTimeout).mockReset().mockResolvedValue({ ok: true, status: 200 } as Response);
});

it('reports each state or step of an order once, with what it deposited', async () => {
  const deposited = { ...started, updatedAt: 2,
    steps: [{ id: 'deposit', state: 'done' }, { id: 'trade', state: 'running' }] } as ApiPerpsOrderOperation;
  const failed = { ...deposited, updatedAt: 3, state: 'needsAttention',
    steps: [{ id: 'deposit', state: 'done' }, { id: 'trade', state: 'failed' }],
    error: { code: 'order_failed', message: 'Order rejected' } } as ApiPerpsOrderOperation;

  reportPerpsOrder(undefined, started);
  reportPerpsOrder(started, { ...started, updatedAt: 5 });
  reportPerpsOrder(started, deposited);
  reportPerpsOrder(deposited, failed);
  await Promise.resolve();

  expect(jest.mocked(fetchWithTimeout).mock.calls[0][0]).toMatch(/\/perps\/operations\/report$/);
  expect(readReports()).toEqual([
    {
      address: ADDRESS, operationId: 'op-1', kind: 'open', state: 'running', step: 'deposit',
      steps: 'deposit:running,trade:pending', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5,
      amountUsd: 25, chain: 'ton', token: 'USD₮', tokenAmount: '25.4', at: 1,
    },
    expect.objectContaining({ state: 'running', step: 'trade', steps: 'deposit:done,trade:running', at: 2 }),
    expect.objectContaining({
      state: 'needsAttention', step: 'trade', errorCode: 'order_failed', message: 'Order rejected', at: 3,
    }),
  ]);
});

it('leaves the balance out of the market of a withdrawal', async () => {
  reportPerpsOrder(undefined, { ...started, order: { kind: 'withdraw', assetId: 'USDC', address: ADDRESS,
    amount: '12' } } as ApiPerpsOrderOperation);
  await Promise.resolve();

  expect(readReports()[0]).toEqual(expect.objectContaining({ kind: 'withdraw', amountUsd: 12 }));
  expect(readReports()[0]).not.toHaveProperty('assetId');
});

it('sends a report again after a timeout or a server error, and drops one the backend refuses', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(fetchWithTimeout)
      .mockResolvedValueOnce({ ok: false, status: 408 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response);
    reportPerpsOrder(undefined, started);
    await jest.advanceTimersByTimeAsync(60000);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(3);

    jest.mocked(fetchWithTimeout).mockClear().mockResolvedValue({ ok: false, status: 404 } as Response);
    reportPerpsOrder(undefined, started);
    await jest.advanceTimersByTimeAsync(10 * 60000);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
