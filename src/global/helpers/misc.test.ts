import type { ApiChain } from '../../api/types';
import type { GlobalState } from '../types';

import { BASE_USDC_MAINNET, BITCOIN, BITCOINCASH, SOLANA } from '../../config';
import { getChainConfig } from '../../util/chain';
import { INITIAL_STATE } from '../initialState';
import { parsePlainAddressQr } from './misc';

const ACCOUNT_ID = 'test-account';
const EVM_ADDRESS = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e';
const BITCOIN_LEGACY_ADDRESS = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';

function buildQrGlobal(tokenId: string, chains: ApiChain[]): GlobalState {
  const byChain = Object.fromEntries(chains.map((chain) => [chain, {
    address: getChainConfig(chain).feeCheckAddress,
  }]));

  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    currentTransfer: { ...INITIAL_STATE.currentTransfer, tokenId },
    accounts: {
      byId: { [ACCOUNT_ID]: { title: 'Test', type: 'mnemonic', byChain } },
    } as GlobalState['accounts'],
  };
}

describe('parsePlainAddressQr', () => {
  it('keeps the selected Base token when scanning an address shared with Ethereum', () => {
    const global = buildQrGlobal(BASE_USDC_MAINNET.tokenId, ['ethereum', 'base']);

    expect(parsePlainAddressQr(global, EVM_ADDRESS)).toEqual({
      toAddress: EVM_ADDRESS,
      tokenId: BASE_USDC_MAINNET.tokenId,
    });
  });

  it('keeps BCH when scanning a legacy address shared with Bitcoin', () => {
    const global = buildQrGlobal(BITCOINCASH.tokenId, ['bitcoin', 'bitcoincash']);

    expect(parsePlainAddressQr(global, BITCOIN_LEGACY_ADDRESS)).toEqual({
      toAddress: BITCOIN_LEGACY_ADDRESS,
      tokenId: BITCOINCASH.tokenId,
    });
  });

  it('selects BTC when a scanned legacy Bitcoin address also matches Solana', () => {
    const global = buildQrGlobal(SOLANA.tokenId, ['bitcoin', 'solana']);

    expect(parsePlainAddressQr(global, BITCOIN_LEGACY_ADDRESS)).toEqual({
      toAddress: BITCOIN_LEGACY_ADDRESS,
      tokenId: BITCOIN.tokenId,
    });
  });

  it('rejects an address whose chain is unavailable', () => {
    const global = buildQrGlobal(SOLANA.tokenId, ['solana']);

    expect(parsePlainAddressQr(global, EVM_ADDRESS)).toBeUndefined();
  });

  it('rejects an invalid address', () => {
    const global = buildQrGlobal(BITCOINCASH.tokenId, ['bitcoin', 'bitcoincash']);

    expect(parsePlainAddressQr(global, 'invalid-address')).toBeUndefined();
  });
});
