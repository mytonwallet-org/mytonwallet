import type { ApiActivity, ApiSwapActivity, OnApiUpdate } from '../types';

import { setIsBackendTransportEnabled } from '../transport/config';
import { initActivities, refreshHeldActivities } from './activities';

const mockTransportRequest = jest.fn();

jest.mock('../transport/BackendTransportSdk', () => ({
  getBackendTransportSdk: () => ({ refreshHeldActivities: mockTransportRequest }),
}));

const ACCOUNT_ID = '0-mainnet';

const swapRow = (backendId: string, patch: Partial<ApiSwapActivity> = {}): ApiSwapActivity => ({
  kind: 'swap',
  id: `${backendId}::backend-swap`,
  timestamp: 1_700_000_000_000,
  from: 'ton:native',
  fromAmount: '10',
  fromAddress: 'UQwallet',
  to: 'tron:native',
  toAmount: '100',
  networkFee: '0',
  swapFee: '0',
  status: 'pending',
  hashes: [],
  cex: {
    payinAddress: 'UQpayin',
    payoutAddress: 'Tpayout',
    transactionId: `changelly-${backendId}`,
    status: 'waiting',
  },
  ...patch,
} as ApiSwapActivity);

describe('refreshHeldActivities', () => {
  let onUpdate: jest.MockedFunction<OnApiUpdate>;

  beforeEach(() => {
    jest.clearAllMocks();
    onUpdate = jest.fn();
    initActivities(onUpdate);
    setIsBackendTransportEnabled(true);
  });

  it('ends as expired a held exchange the backend has no row of, as a 404 of the swap history did', async () => {
    const unpaidExchange = swapRow('2078');
    const foundExchange = swapRow('2079');
    const dexSwap = swapRow('2080', { cex: undefined });
    const perpsRow = { kind: 'perps', id: 'journal-1::backend-perps', status: 'pendingTrusted' } as ApiActivity;
    mockTransportRequest.mockResolvedValue({ missingActivityIds: [unpaidExchange.id, dexSwap.id, perpsRow.id] });

    await refreshHeldActivities(ACCOUNT_ID, [unpaidExchange, foundExchange, dexSwap, perpsRow]);

    expect(mockTransportRequest).toHaveBeenCalledWith({
      accountId: ACCOUNT_ID,
      activityIds: [unpaidExchange.id, foundExchange.id, dexSwap.id, perpsRow.id],
    });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledWith({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [{ ...unpaidExchange, status: 'expired' }],
    });
  });

  it('names a local swap or perps row by the backend row that replaces it', async () => {
    const localExchange = swapRow('2081', {
      id: '2081::local',
      extra: {
        reconciliation: {
          operationId: 'swap:2081', sourceActionIds: ['2081::local'], hiddenSourceActionIds: [], reason: 'local-intent',
        },
      },
    });
    const localWithdrawal = { kind: 'perps', id: 'journal-2::local', status: 'pending' } as ApiActivity;
    mockTransportRequest.mockResolvedValue({ missingActivityIds: ['2081::backend-swap'] });

    await refreshHeldActivities(ACCOUNT_ID, [localExchange, localWithdrawal]);

    expect(mockTransportRequest).toHaveBeenCalledWith({
      accountId: ACCOUNT_ID,
      activityIds: ['2081::backend-swap', 'journal-2::backend-perps'],
    });
    // The exchange the backend has deleted ends as expired, as its backend row would
    expect(onUpdate).toHaveBeenCalledWith({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [{ ...localExchange, status: 'expired' }],
    });
  });

  it('ends nothing when the backend has a row of every held exchange', async () => {
    mockTransportRequest.mockResolvedValue({ missingActivityIds: [] });

    await refreshHeldActivities(ACCOUNT_ID, [swapRow('2078')]);

    expect(onUpdate).not.toHaveBeenCalled();
  });
});
