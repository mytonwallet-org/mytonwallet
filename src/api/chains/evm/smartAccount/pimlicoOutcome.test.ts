import type { EvmGaslessBatchStatus, EvmGaslessSendUserOperation } from './evmDieselBackend';

import { ApiServerError } from '../../../errors';
import { getEvmGaslessBatchStatus, sendEvmGaslessBatch } from './evmDieselBackend';
import { sendPimlicoUserOp, waitForPimlicoUserOpOutcome } from './pimlicoOutcome';

jest.mock('./evmDieselBackend', () => ({ getEvmGaslessBatchStatus: jest.fn(), sendEvmGaslessBatch: jest.fn() }));

const USER_OP_HASH = `0x${'ab'.repeat(32)}`;
const TX_HASH = `0x${'cd'.repeat(32)}`;
const USER_OPERATION = { sender: `0x${'11'.repeat(20)}` } as EvmGaslessSendUserOperation;
const PENDING: EvmGaslessBatchStatus = { userOpHash: USER_OP_HASH, status: 'pending' };
const NOT_FOUND: EvmGaslessBatchStatus = { userOpHash: USER_OP_HASH, status: 'notFound' };
const INCLUDED: EvmGaslessBatchStatus = {
  userOpHash: USER_OP_HASH, status: 'included', success: true, txHash: TX_HASH,
};

const status = jest.mocked(getEvmGaslessBatchStatus);
const send = jest.mocked(sendEvmGaslessBatch);

beforeEach(() => {
  jest.useFakeTimers();
  status.mockReset();
  send.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

/** Resolves with the outcome and with how long the wallet waited for it */
async function settle<T>(promise: Promise<T>, step = 500) {
  const startedAt = Date.now();
  let result: { value: T; waited: number } | undefined;
  void promise.then((value) => {
    result = { value, waited: Date.now() - startedAt };
  });

  for (let i = 0; i < 2000 && !result; i++) {
    await jest.advanceTimersByTimeAsync(step);
  }
  if (!result) throw new Error('The outcome never settled');

  return result;
}

describe('waitForPimlicoUserOpOutcome', () => {
  const wait = (timeout?: number) => settle(waitForPimlicoUserOpOutcome('ethereum', 'mainnet', USER_OP_HASH, timeout));

  it('reports an operation included long after a single request would have timed out', async () => {
    // 18 seconds is how long the block took in the report: every read before it says pending
    status.mockImplementation(() => Promise.resolve(Date.now() < START + 18_000 ? PENDING : INCLUDED));
    const START = Date.now();

    const { value, waited } = await wait();

    expect(value).toEqual({ status: 'executed', txHash: TX_HASH });
    expect(waited).toBeGreaterThanOrEqual(18_000);
  });

  it('reports the hash of an operation whose calls reverted', async () => {
    status.mockResolvedValue({ ...INCLUDED, success: false });

    expect((await wait()).value).toEqual({ status: 'reverted', txHash: TX_HASH });
  });

  it('reports an operation the bundler rejected as not executed', async () => {
    status.mockResolvedValue({ userOpHash: USER_OP_HASH, status: 'rejected' });

    expect((await wait()).value).toEqual({ status: 'notExecuted' });
  });

  it('gives no verdict while the status cannot be read', async () => {
    status.mockRejectedValue(new ApiServerError('HTTP Error 504', 504));

    const { value, waited } = await wait(30_000);

    expect(value).toEqual({ status: 'unknown' });
    expect(waited).toBeGreaterThanOrEqual(30_000);
  });

  it('gives no verdict on an operation still pending at the deadline', async () => {
    status.mockResolvedValue(PENDING);

    expect((await wait(30_000)).value).toEqual({ status: 'unknown' });
  });

  it('treats an operation the bundler keeps not knowing as not executed', async () => {
    status.mockResolvedValue(NOT_FOUND);

    const { value, waited } = await wait();

    expect(value).toEqual({ status: 'notExecuted' });
    expect(waited).toBeGreaterThanOrEqual(30_000);
  });

  it('does not give up on an operation the bundler is slow to take in', async () => {
    // Twenty seconds of "not found" is many reads in a row, and still within what a send may take
    status.mockImplementation(() => Promise.resolve(Date.now() < START + 20_000 ? NOT_FOUND : INCLUDED));
    const START = Date.now();

    expect((await wait()).value).toEqual({ status: 'executed', txHash: TX_HASH });
  });

  it('stops asking a backend that refuses the question itself', async () => {
    status.mockRejectedValue(new ApiServerError('Not found', 404));

    const { value, waited } = await wait();

    expect(value).toEqual({ status: 'unknown' });
    expect(waited).toBeLessThan(5000);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('settles an operation that stays pending far longer than a blocking wait lasts', async () => {
    status.mockImplementation(() => Promise.resolve(Date.now() < START + 40 * 60_000 ? PENDING : INCLUDED));
    const START = Date.now();

    const { value } = await settle(
      waitForPimlicoUserOpOutcome('ethereum', 'mainnet', USER_OP_HASH, 90 * 60_000),
      10_000,
    );

    expect(value).toEqual({ status: 'executed', txHash: TX_HASH });
    // Slower reads once the first minutes are over keep one stuck transfer from costing thousands of requests
    expect(status.mock.calls.length).toBeLessThan(300);
  });

  it('does not take a single unknown answer for a verdict', async () => {
    status
      .mockResolvedValueOnce(NOT_FOUND)
      .mockResolvedValueOnce(NOT_FOUND)
      .mockResolvedValueOnce(PENDING)
      .mockResolvedValueOnce(NOT_FOUND)
      .mockResolvedValue(INCLUDED);

    expect((await wait()).value).toEqual({ status: 'executed', txHash: TX_HASH });
  });

  it('keeps waiting when an included operation has no transaction hash yet', async () => {
    status
      .mockResolvedValueOnce({ userOpHash: USER_OP_HASH, status: 'included', success: true })
      .mockResolvedValue(INCLUDED);

    expect((await wait()).value).toEqual({ status: 'executed', txHash: TX_HASH });
    expect(status).toHaveBeenCalledTimes(2);
  });
});

describe('sendPimlicoUserOp', () => {
  const sendOp = () => settle(sendPimlicoUserOp('ethereum', 'mainnet', USER_OPERATION, USER_OP_HASH));

  it('returns as soon as the bundler has the operation, without reading its outcome', async () => {
    send.mockResolvedValue(PENDING);

    const { value, waited } = await sendOp();

    expect(value).toEqual({ userOpHash: USER_OP_HASH });
    expect(waited).toBeLessThan(1000);
    expect(status).not.toHaveBeenCalled();
  });

  it('carries the receipt of a backend that still answers with it', async () => {
    send.mockResolvedValue({ userOpHash: USER_OP_HASH, success: true, txHash: TX_HASH });

    expect((await sendOp()).value).toEqual({
      userOpHash: USER_OP_HASH,
      outcome: { status: 'executed', txHash: TX_HASH },
    });
  });

  it('reports a refused operation as not sent', async () => {
    send.mockRejectedValue(new ApiServerError('AA50 insufficient balance', 400));

    expect((await sendOp()).value).toBeUndefined();
    expect(status).not.toHaveBeenCalled();
  });

  it('treats a send whose answer was lost as sent once the bundler knows the operation', async () => {
    send.mockRejectedValue(new Error('Request timeout'));
    status.mockResolvedValue(PENDING);

    expect((await sendOp()).value).toEqual({ userOpHash: USER_OP_HASH });
  });

  it('treats a send whose answer was lost as sent when the bundler cannot be asked', async () => {
    send.mockRejectedValue(new Error('Request timeout'));
    status.mockRejectedValue(new Error('Request timeout'));

    expect((await sendOp()).value).toEqual({ userOpHash: USER_OP_HASH });
  });

  it('reports an operation the bundler refused as not sent, without asking what became of it', async () => {
    send.mockRejectedValue(new ApiServerError('AA25 invalid account nonce', 502, 'userOperationRefused'));

    const { value, waited } = await sendOp();

    expect(value).toBeUndefined();
    expect(waited).toBeLessThan(1000);
    expect(status).not.toHaveBeenCalled();
  });

  it('counts a send whose answer was lost as sent while the bundler may still be taking it in', async () => {
    send.mockRejectedValue(new ApiServerError('HTTP Error 502', 502));
    status.mockResolvedValue(NOT_FOUND);

    expect((await sendOp()).value).toEqual({ userOpHash: USER_OP_HASH });
  });

  it('reports a send whose answer was lost as not sent once the bundler has rejected the operation', async () => {
    send.mockRejectedValue(new Error('Request timeout'));
    status.mockResolvedValue({ userOpHash: USER_OP_HASH, status: 'rejected' });

    expect((await sendOp()).value).toBeUndefined();
  });

  it('carries the outcome of an operation that executed while its send went unanswered', async () => {
    send.mockRejectedValue(new Error('Request timeout'));
    status.mockResolvedValue(INCLUDED);

    expect((await sendOp()).value).toEqual({
      userOpHash: USER_OP_HASH,
      outcome: { status: 'executed', txHash: TX_HASH },
    });
  });
});
