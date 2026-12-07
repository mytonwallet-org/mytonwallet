import type { ApiNft } from '../../api/types';
import type { GlobalState } from '../types';

import { MW_CARDS_COLLECTION } from '../../config';
import { INITIAL_STATE } from '../initialState';
import { updateAccountSettingsBackgroundNft } from './nfts';

const ACCOUNT_ID = 'mainnet-0';

function makeCard(ownerAddress: string): ApiNft {
  return {
    chain: 'ton',
    index: 1,
    name: 'Card',
    address: 'card-address',
    thumbnail: '',
    image: '',
    isOnSale: false,
    collectionAddress: MW_CARDS_COLLECTION,
    ownerAddress,
  } as ApiNft;
}

describe('updateAccountSettingsBackgroundNft', () => {
  const global = {
    ...INITIAL_STATE,
    accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'ton-address' } } } } },
    settings: {
      ...INITIAL_STATE.settings,
      byAccountId: { [ACCOUNT_ID]: { cardBackgroundNft: makeCard('ton-address') } },
    },
  } as GlobalState;

  it('keeps the settings when the loaded card equals the stored one', () => {
    expect(updateAccountSettingsBackgroundNft(global, makeCard('ton-address'))).toBe(global);
  });

  it('stores the loaded card when it changed', () => {
    const updated = updateAccountSettingsBackgroundNft(global, makeCard('new-owner'));

    expect(updated.settings.byAccountId[ACCOUNT_ID].cardBackgroundNft?.ownerAddress).toBe('new-owner');
  });
});
