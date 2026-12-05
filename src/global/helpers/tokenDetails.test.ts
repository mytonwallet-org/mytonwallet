import type { TokenDetailsState, UserToken } from '../types';

import { MINUTE } from '../../util/dateFormat';
import { pickTokenDetailsTokenIdsToPreload } from './tokenDetails';

const NOW = 1_800_000_000_000;

function makeTokens(count: number): UserToken[] {
  return Array.from({ length: count }, (_, index) => ({ tokenId: `token${index}` } as UserToken));
}

describe('pickTokenDetailsTokenIdsToPreload', () => {
  it('takes the top 50 tokens of the visible list', () => {
    const tokens = [{ tokenId: 'hidden', isDisabled: true } as UserToken, ...makeTokens(60)];

    const tokenIds = pickTokenDetailsTokenIdsToPreload(tokens, {}, 'en', NOW);

    expect(tokenIds).toHaveLength(50);
    expect(tokenIds).not.toContain('hidden');
    expect(tokenIds[0]).toBe('token0');
    expect(tokenIds[49]).toBe('token49');
  });

  it('skips only the details that are fresh and in the current language', () => {
    const detailsByTokenId: Record<string, TokenDetailsState> = {
      token0: { langCode: 'en', fetchedAt: NOW - MINUTE },
      token1: { langCode: 'en', fetchedAt: NOW - 20 * MINUTE },
      token2: { langCode: 'ru', fetchedAt: NOW - MINUTE },
      token3: { hasError: true },
    };

    expect(pickTokenDetailsTokenIdsToPreload(makeTokens(4), detailsByTokenId, 'en', NOW))
      .toEqual(['token1', 'token2', 'token3']);
  });
});
