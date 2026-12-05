import type { EvmGaslessSendUserOperation } from './evmDieselBackend';

import { DEFAULT_TIMEOUT } from '../../../../config';
import { sendPimlicoUserOp, waitForPimlicoUserOpOutcome } from './pimlicoOutcome';

const mockFetchWithTimeout = jest.fn();

jest.mock('../../../../config', () => ({
  ...jest.requireActual('../../../../config'),
  BRILLIANT_API_BASE_URL: 'https://api.example.test',
}));
jest.mock('../../../../util/fetch', () => ({
  ...jest.requireActual('../../../../util/fetch'),
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));
jest.mock('../../../environment', () => ({ getEnvironment: () => ({ apiHeaders: {} }) }));
jest.mock('../../../common/other', () => ({ getClientId: () => 'test-client-id' }));

const USER_OP_HASH = `0x${'ab'.repeat(32)}`;
const TX_HASH = `0x${'cd'.repeat(32)}`;
const USER_OPERATION = { sender: `0x${'11'.repeat(20)}` } as EvmGaslessSendUserOperation;

function answer(status: number, body: unknown) {
  return { ok: status < 400, status, json: () => Promise.resolve(body) };
}

function getRequest(index: number) {
  const [url, init, timeout] = mockFetchWithTimeout.mock.calls[index] as [string, RequestInit, number | undefined];
  return { path: new URL(url).pathname, body: JSON.parse(init.body as string), timeout };
}

beforeEach(() => {
  mockFetchWithTimeout.mockReset();
});

describe('gasless requests to the backend', () => {
  it('asks the backend not to hold the send until the block', async () => {
    mockFetchWithTimeout.mockResolvedValue(answer(200, { userOpHash: USER_OP_HASH, status: 'pending' }));

    const sent = await sendPimlicoUserOp('ethereum', 'mainnet', USER_OPERATION, USER_OP_HASH);

    expect(sent).toEqual({ userOpHash: USER_OP_HASH });
    expect(getRequest(0)).toEqual({
      path: '/diesel/evm/send',
      body: {
        chain: 'ethereum', network: 'mainnet', userOperation: USER_OPERATION, shouldWaitForReceipt: false,
      },
      timeout: expect.any(Number),
    });
    expect(getRequest(0).timeout).toBeGreaterThan(DEFAULT_TIMEOUT);
  });

  it('takes a refusal the bundler answered for a send that did not happen, without asking again', async () => {
    mockFetchWithTimeout.mockResolvedValue(
      answer(502, { error: 'AA25 invalid account nonce', code: 'userOperationRefused' }),
    );

    expect(await sendPimlicoUserOp('ethereum', 'mainnet', USER_OPERATION, USER_OP_HASH)).toBeUndefined();
    expect(mockFetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it('reads the outcome by the operation hash', async () => {
    jest.useFakeTimers();
    mockFetchWithTimeout.mockResolvedValue(
      answer(200, { userOpHash: USER_OP_HASH, status: 'included', success: true, txHash: TX_HASH }),
    );

    const outcome = waitForPimlicoUserOpOutcome('base', 'mainnet', USER_OP_HASH);
    await jest.advanceTimersByTimeAsync(5000);
    jest.useRealTimers();

    expect(await outcome).toEqual({ status: 'executed', txHash: TX_HASH });
    expect(getRequest(0)).toEqual({
      path: '/diesel/evm/status',
      body: { chain: 'base', network: 'mainnet', userOpHash: USER_OP_HASH },
      timeout: undefined,
    });
  });
});
