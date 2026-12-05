import type { Connector } from '../../util/PostMessageConnector';

import { initSolanaConnect } from './SolanaConnector';

const ACCOUNT = {
  address: '11111111111111111111111111111112',
  chains: ['solana:mainnet'],
  features: ['solana:signTransaction'],
};

function createConnector(result: { result: string; results?: string[] }) {
  const request = jest.fn(() => Promise.resolve({ success: true, result: { ...result, id: '1' } }));

  return { request, connector: { request } as unknown as Connector };
}

beforeEach(() => {
  jest.useFakeTimers();
  delete (window as Partial<Window>).solana;
});

afterEach(() => {
  jest.useRealTimers();
});

it('signs several transactions as one batch and returns them in order', async () => {
  // Base58 `3` and `4` are the single bytes 2 and 3
  const { request, connector } = createConnector({ result: '3', results: ['3', '4'] });
  const wallet = initSolanaConnect(connector);

  const outputs = await wallet.features['solana:signTransaction'].signTransaction(
    { account: ACCOUNT, transaction: new Uint8Array([1]) },
    { account: ACCOUNT, transaction: new Uint8Array([5]) },
  );

  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith({
    name: 'walletConnect_sendTransaction',
    args: [expect.objectContaining({
      chain: 'solana',
      payload: expect.objectContaining({ isSignOnly: true, address: ACCOUNT.address, data: ['AQ==', 'BQ=='] }),
    })],
  });
  expect(outputs.map(({ signedTransaction }) => Array.from(signedTransaction))).toEqual([[2], [3]]);
});

it('signs a single transaction without a batch', async () => {
  const { request, connector } = createConnector({ result: '3' });
  const wallet = initSolanaConnect(connector);

  const outputs = await wallet.features['solana:signTransaction'].signTransaction(
    { account: ACCOUNT, transaction: new Uint8Array([1]) },
  );

  expect(request).toHaveBeenCalledWith({
    name: 'walletConnect_sendTransaction',
    args: [expect.objectContaining({ payload: expect.objectContaining({ data: 'AQ==' }) })],
  });
  expect(outputs.map(({ signedTransaction }) => Array.from(signedTransaction))).toEqual([[2]]);
});
