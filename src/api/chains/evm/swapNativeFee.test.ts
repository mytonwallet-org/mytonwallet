import { Interface } from 'ethers';

import { fetchEvmWallet } from './util/account';
import { getEvmProvider } from './util/client';
import { quoteBatchUserOpMaxCost } from './smartAccount/batch';
import { UNISWAP_PERMIT2_ADDRESS } from './constants';
import { estimateEvmSwapNativeFee } from './swapNativeFee';

jest.mock('./util/account', () => ({ fetchEvmWallet: jest.fn() }));
jest.mock('./util/client', () => ({ getEvmProvider: jest.fn() }));
jest.mock('./smartAccount/batch', () => ({ quoteBatchUserOpMaxCost: jest.fn() }));

const NVDA = '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC';
// What Uniswap quotes for a swap call, and a wallet that covers it with little to spare
const QUOTED_FEE = 7_200_000_000_000n;
const WALLET_BALANCE = 11_490_000_000_000n;
const BATCH_MAX_COST = 30_000_000_000_000n;

const erc20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const permit2 = new Interface([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
]);

const provider = { getFeeData: jest.fn() };
let walletIndex = 0;

beforeEach(() => {
  jest.clearAllMocks();
  // The quotes are cached per wallet, so every test prices a wallet of its own
  walletIndex += 1;
  const address = `0x${walletIndex.toString(16).padStart(40, '0')}`;
  jest.mocked(fetchEvmWallet).mockResolvedValue({ address } as never);
  jest.mocked(getEvmProvider).mockReturnValue(provider as never);
  provider.getFeeData.mockResolvedValue({ gasPrice: 100n, maxFeePerGas: 200n });
  jest.mocked(quoteBatchUserOpMaxCost).mockResolvedValue({ maxCost: BATCH_MAX_COST });
});

function estimate(options: Partial<Parameters<typeof estimateEvmSwapNativeFee>[2]> = {}) {
  return estimateEvmSwapNativeFee('robinhood', 'account-mainnet', { quotedFee: QUOTED_FEE, ...options });
}

describe('estimateEvmSwapNativeFee', () => {
  it('asks more than a wallet holds when it covers the swap call but not the batch', async () => {
    const fee = await estimate({ tokenAddress: NVDA, needsApprove: true, needsBatch: true });

    expect(WALLET_BALANCE).toBeGreaterThan(QUOTED_FEE);
    expect(fee).toBeGreaterThan(WALLET_BALANCE);
    // The batch overhead plus the swap call at 1.5x its gas and twice its gas price
    expect(fee).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
  });

  it('prices the approval and the Permit2 allowance a first token sale sends before the swap', async () => {
    await estimate({ tokenAddress: NVDA, needsApprove: true, needsBatch: true });

    const [chain, network, , calls] = jest.mocked(quoteBatchUserOpMaxCost).mock.calls[0];
    expect([chain, network]).toEqual(['robinhood', 'mainnet']);
    expect(calls).toHaveLength(2);
    expect(calls[0].to).toBe(NVDA);
    expect(erc20.decodeFunctionData('approve', calls[0].data!)[0]).toBe(UNISWAP_PERMIT2_ADDRESS);
    expect(calls[1].to).toBe(UNISWAP_PERMIT2_ADDRESS);
    expect(permit2.decodeFunctionData('approve', calls[1].data!)[0]).toBe(NVDA);
  });

  it('prices a token sale as a batch even from a delegated wallet with an approval, for its permit', async () => {
    const fee = await estimate({ tokenAddress: NVDA, needsApprove: false, needsBatch: false });

    const calls = jest.mocked(quoteBatchUserOpMaxCost).mock.calls[0][3];
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe(UNISWAP_PERMIT2_ADDRESS);
    expect(fee).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
  });

  it('prices the first delegation of a wallet that sells the native coin', async () => {
    const fee = await estimate({ needsBatch: true });

    const calls = jest.mocked(quoteBatchUserOpMaxCost).mock.calls[0][3];
    expect(calls).toHaveLength(1);
    expect(calls[0].value ?? 0n).toBe(0n);
    expect(fee).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
  });

  it('asks only the signed gas ceiling of a swap sent as a plain transaction', async () => {
    const fee = await estimate({ needsBatch: false });

    expect(quoteBatchUserOpMaxCost).not.toHaveBeenCalled();
    expect(fee).toBe(QUOTED_FEE * 3n);
  });

  it('follows the fee cap the chain really signs for', async () => {
    // A chain with no EIP-1559 fees signs for the gas price itself
    provider.getFeeData.mockResolvedValue({ gasPrice: 100n });

    expect(await estimate({ needsBatch: false })).toBe(QUOTED_FEE * 3n / 2n);
  });

  it('assumes a doubled gas price when the fee data is unavailable', async () => {
    provider.getFeeData.mockRejectedValue(new Error('RPC unavailable'));

    expect(await estimate({ needsBatch: false })).toBe(QUOTED_FEE * 3n);
  });

  it.each([
    ['fails', () => jest.mocked(quoteBatchUserOpMaxCost).mockRejectedValue(new Error('Alchemy unavailable'))],
    ['is refused', () => jest.mocked(quoteBatchUserOpMaxCost).mockResolvedValue({ error: 'WrongNetwork' as never })],
  ])('keeps the signed gas ceiling when the batch quote %s', async (_name, breakQuote) => {
    breakQuote();

    expect(await estimate({ tokenAddress: NVDA, needsApprove: true, needsBatch: true })).toBe(QUOTED_FEE * 3n);
  });

  it('asks a failed batch quote again after a short while, not after the whole life of a quote', async () => {
    const options = { tokenAddress: NVDA, needsApprove: true, needsBatch: true };
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    jest.mocked(quoteBatchUserOpMaxCost).mockRejectedValueOnce(new Error('Alchemy unavailable'));

    expect(await estimate(options)).toBe(QUOTED_FEE * 3n);
    now.mockReturnValue(1_004_000);
    expect(await estimate(options)).toBe(QUOTED_FEE * 3n);
    expect(quoteBatchUserOpMaxCost).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_006_000);
    expect(await estimate(options)).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
    expect(quoteBatchUserOpMaxCost).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('goes on without a batch quote that hangs, and takes it once it answers', async () => {
    jest.useFakeTimers();
    const options = { tokenAddress: NVDA, needsApprove: true, needsBatch: true };
    let answer!: (quote: { maxCost: bigint }) => void;
    jest.mocked(quoteBatchUserOpMaxCost).mockReturnValue(new Promise((resolve) => {
      answer = resolve;
    }));

    const first = estimate(options);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(await first).toBe(QUOTED_FEE * 3n);

    // The estimates that follow do not wait for it again
    expect(await estimate(options)).toBe(QUOTED_FEE * 3n);

    answer({ maxCost: BATCH_MAX_COST });
    await jest.advanceTimersByTimeAsync(0);
    expect(await estimate(options)).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
    expect(quoteBatchUserOpMaxCost).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('keeps the batch cost when the gas price hangs, and falls back only for the price', async () => {
    jest.useFakeTimers();
    provider.getFeeData.mockReturnValue(new Promise(() => undefined));

    const fee = estimate({ tokenAddress: NVDA, needsApprove: true, needsBatch: true });
    await jest.advanceTimersByTimeAsync(3_000);

    expect(await fee).toBe(BATCH_MAX_COST + QUOTED_FEE * 3n);
    jest.useRealTimers();
  });

  it('quotes the batch once for the estimates a swap form polls in a row', async () => {
    const options = { tokenAddress: NVDA, needsApprove: true, needsBatch: true };

    await estimate(options);
    const fee = await estimate({ ...options, quotedFee: QUOTED_FEE * 2n });

    expect(quoteBatchUserOpMaxCost).toHaveBeenCalledTimes(1);
    expect(provider.getFeeData).toHaveBeenCalledTimes(1);
    expect(fee).toBe(BATCH_MAX_COST + QUOTED_FEE * 6n);
  });
});
