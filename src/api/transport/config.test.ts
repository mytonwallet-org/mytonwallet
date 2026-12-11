import type { ApiChain } from '../types';

import { isTransportServingChain, setIsBackendTransportEnabled } from './config';

jest.mock('../../util/chain', () => {
  const actual = jest.requireActual<typeof import('../../util/chain')>('../../util/chain');

  return {
    ...actual,
    // Base as a release of the app that adds it before the backend transport serves it has it
    getChainConfig: (chain: ApiChain) => (chain === 'base'
      ? { ...actual.getChainConfig(chain), doesBackendTransportSupport: undefined }
      : actual.getChainConfig(chain)),
  };
});

describe('the chains the backend transport serves', () => {
  beforeEach(() => {
    setIsBackendTransportEnabled(true);
  });

  afterEach(() => {
    setIsBackendTransportEnabled(false);
  });

  it('leave an EVM chain the backend does not serve yet to the SDK, as the EVM chains of the testnet', () => {
    expect((['ethereum', 'base'] as const).map((chain) => isTransportServingChain(chain, 'mainnet')))
      .toEqual([true, false]);
  });
});
