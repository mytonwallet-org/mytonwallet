import type { ApiSwapActivity } from '../../types';

import { fetchJson } from '../../../util/fetch';
import { fetchActivityDetails } from './activities';

jest.mock('../../../util/fetch', () => ({
  ...jest.requireActual('../../../util/fetch'),
  fetchJson: jest.fn(),
}));
jest.mock('../../environment', () => ({
  getEnvironment: () => ({ apiHeaders: {} }),
}));
jest.mock('../../common/accounts', () => ({
  fetchStoredWallet: jest.fn().mockResolvedValue({ address: 'A748r1SoLWaLLet1111111111111111111111111111' }),
}));

const SIGNATURE = '361A9zqLCccnU5BSumtgqTwbwt9f5LHYMckGQwkVwkGZRfqXBPiKydYJ3v47EJz8vZQcKoVPTbSRuMVMae5CzEVB';

const swapRow: ApiSwapActivity = {
  id: '2600000::backend-swap',
  kind: 'swap',
  fromAddress: 'BMmB77RxSM9NxhijYxe8Vco8UTb8QRD8xWv5HTNmnuHa',
  timestamp: 1793708030000,
  from: 'solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  fromAmount: '1',
  to: 'solana-xsqe9crrpz',
  toAmount: '0.00368102',
  networkFee: '0',
  swapFee: '0.011008',
  status: 'completed',
  hashes: [SIGNATURE],
  transactionIds: {},
  externalMsgHashNorm: SIGNATURE,
  shouldLoadDetails: true,
};

const WALLET = 'A748r1SoLWaLLet1111111111111111111111111111';
const PAYIN = '2hqq9aPayin111111111111111111111111111111111';
const RELAYER = 'BkVfRKReLayer1111111111111111111111111111111';
const RELAYER_FEE_OWNER = 'A6WzL1FeeOwner11111111111111111111111111111';
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

const cexRow: ApiSwapActivity = {
  ...swapRow,
  from: `solana:${USDT_MINT}`,
  fromAmount: '49.388364',
  to: 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
  networkFee: '0.005',
  externalMsgHashNorm: undefined,
  cex: {
    payinAddress: PAYIN,
    payoutAddress: 'UQ-payout',
    status: 'finished',
    transactionId: 'changelly-id',
  },
};

const tokenTransfer = (toUserAccount: string, tokenAmount: number) => ({
  fromUserAccount: WALLET,
  toUserAccount,
  fromTokenAccount: 'wallet-ata',
  toTokenAccount: `${toUserAccount}-ata`,
  tokenAmount,
  mint: USDT_MINT,
  tokenStandard: 'Fungible',
});

describe('fetchActivityDetails', () => {
  afterEach(() => {
    jest.mocked(fetchJson).mockReset();
  });

  it('takes the network fee of a swap row from its transaction', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce([{ signature: SIGNATURE, fee: 5020 }]);

    const detailed = await fetchActivityDetails('0-mainnet', swapRow);

    expect(detailed).toEqual({ ...swapRow, networkFee: '0.00000502', shouldLoadDetails: undefined });
    expect(jest.mocked(fetchJson).mock.calls[0][2]?.body).toBe(JSON.stringify({ transactions: [SIGNATURE] }));
  });

  it('adds nothing when the transaction is not found', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce([]);

    await expect(fetchActivityDetails('0-mainnet', swapRow)).resolves.toBeUndefined();
  });

  it('adds nothing when the transaction request fails', async () => {
    jest.mocked(fetchJson).mockRejectedValueOnce(new Error('HTTP Error 429'));

    await expect(fetchActivityDetails('0-mainnet', swapRow)).resolves.toBeUndefined();
  });

  it('rejects when the caller aborts the request', async () => {
    const controller = new AbortController();
    jest.mocked(fetchJson).mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(new Error('Aborted'));
    });

    await expect(fetchActivityDetails('0-mainnet', swapRow, controller.signal)).rejects.toBeDefined();
  });

  it('does not look up a swap sent from another chain', async () => {
    const swapFromBase = {
      ...swapRow,
      from: 'base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      externalMsgHashNorm: '0xabc',
    };

    await expect(fetchActivityDetails('0-mainnet', swapFromBase)).resolves.toBeUndefined();
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('does not look up a swap that waits for no details', async () => {
    const chainSwap = { ...swapRow, id: SIGNATURE, networkFee: '0.00000502', shouldLoadDetails: undefined };

    await expect(fetchActivityDetails('0-mainnet', chainSwap)).resolves.toBeUndefined();
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('shows the token the relayer took for a gasless CEX deposit as its fee', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce([{
      signature: SIGNATURE,
      fee: 10000,
      feePayer: RELAYER,
      tokenTransfers: [tokenTransfer(PAYIN, 49.388364), tokenTransfer(RELAYER_FEE_OWNER, 0.503762)],
    }]);

    const detailed = await fetchActivityDetails('0-mainnet', cexRow);

    expect(detailed).toEqual({
      ...cexRow,
      networkFee: '0.503762',
      extra: { isGasless: true },
      shouldLoadDetails: undefined,
    });
    expect(jest.mocked(fetchJson).mock.calls[0][2]?.body).toBe(JSON.stringify({ transactions: [SIGNATURE] }));
  });

  it('keeps the native fee of a CEX deposit the wallet paid for itself', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce([{
      signature: SIGNATURE,
      fee: 5000,
      feePayer: WALLET,
      tokenTransfers: [tokenTransfer(PAYIN, 49.388364)],
    }]);

    const detailed = await fetchActivityDetails('0-mainnet', cexRow);

    expect(detailed).toEqual({ ...cexRow, extra: { isGasless: false }, shouldLoadDetails: undefined });
  });

  it('keeps a CEX deposit waiting while its transaction cannot be read', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('HTTP Error 429'));

    await expect(fetchActivityDetails('0-mainnet', cexRow)).resolves.toBe(cexRow);
    await expect(fetchActivityDetails('0-mainnet', cexRow)).resolves.toBe(cexRow);
  });

  it('reads the deposit the exchange reports when the wallet recorded none', async () => {
    jest.mocked(fetchJson).mockResolvedValue([]);
    const transactionIds = { outgoing: { hash: 'payin-signature', chain: 'solana' as const } };

    await fetchActivityDetails('0-mainnet', { ...cexRow, transactionIds });
    await fetchActivityDetails('0-mainnet', { ...cexRow, transactionIds, hashes: [] });

    expect(jest.mocked(fetchJson).mock.calls.map(([, , options]) => options?.body)).toEqual([
      JSON.stringify({ transactions: [SIGNATURE] }),
      JSON.stringify({ transactions: ['payin-signature'] }),
    ]);
  });
});
