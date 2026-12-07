import type { ApiStakingState, ApiTokenWithPrice } from '../../../api/types';

import { MYCOIN_MAINNET, TONCOIN } from '../../../config';
import { getStakingTokens } from './useTokenDropdown';

const tokenByTokenId = {
  [MYCOIN_MAINNET.tokenId]: { tokenId: MYCOIN_MAINNET.tokenId } as ApiTokenWithPrice,
  [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as ApiTokenWithPrice,
};

const activeMyState = {
  id: 'my-1', type: 'jetton', tokenId: MYCOIN_MAINNET.tokenId, balance: 1n,
} as unknown as ApiStakingState;
const tonState = {
  id: 'ton-1', type: 'liquid', tokenId: TONCOIN.tokenId, balance: 0n,
} as unknown as ApiStakingState;

function getTokenIds(...args: Parameters<typeof getStakingTokens>) {
  return getStakingTokens(...args).map((token) => token.id);
}

describe('getStakingTokens', () => {
  it('keeps an active blocked position selectable in the info view even when it is not selected', () => {
    // Viewing the TON position; the active MY position must stay navigable in the dropdown
    expect(getTokenIds(tokenByTokenId, [activeMyState, tonState], undefined, 'ton-1', true)).toContain('my-1');
  });

  it('excludes a blocked token from the new-stake form when it is not selected', () => {
    const ids = getTokenIds(tokenByTokenId, [activeMyState, tonState], undefined, 'ton-1');
    expect(ids).not.toContain('my-1');
    expect(ids).toContain('ton-1');
  });

  it('keeps a blocked token when it is the currently selected position', () => {
    expect(getTokenIds(tokenByTokenId, [activeMyState, tonState], undefined, 'my-1')).toContain('my-1');
  });
});
