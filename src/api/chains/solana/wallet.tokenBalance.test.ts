import { fetchJson } from '../../../util/fetch';
import { getTokenBalance } from './wallet';

jest.mock('../../../util/fetch', () => ({
  ...jest.requireActual('../../../util/fetch'),
  fetchJson: jest.fn(),
}));

const WALLET_ADDRESS = 'So1anaWa11et1111111111111111111111111111111';
const MINT = 'VanityMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('Solana token balance', () => {
  it('treats an absent token account as a zero balance during transfer review', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce({ result: { token_accounts: [] } });
    await expect(getTokenBalance('mainnet', WALLET_ADDRESS, MINT)).resolves.toBe(0n);
  });

  it('preserves base units for a funded token account', async () => {
    jest.mocked(fetchJson).mockResolvedValueOnce({ result: { token_accounts: [{ amount: 10000001 }] } });
    await expect(getTokenBalance('mainnet', WALLET_ADDRESS, MINT)).resolves.toBe(10000001n);
  });

  it('does not turn a failed provider response into a zero balance', async () => {
    jest.mocked(fetchJson).mockRejectedValueOnce(new Error('RPC unavailable'));
    await expect(getTokenBalance('mainnet', WALLET_ADDRESS, MINT)).rejects.toThrow('RPC unavailable');
  });
});
