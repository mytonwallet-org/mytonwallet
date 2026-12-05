import type { ApiTokenWithPrice } from '../types';

import { buildTokenId } from '../../util/tokenId';
import { callBackendPost } from '../common/backend';
import { tokensPreload, updateTokens } from '../common/tokens';
import { fetchTokenInfo } from './tokens';

jest.mock('../chains', () => ({}));
jest.mock('../db', () => ({
  tokenRepository: { bulkPut: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../common/backend', () => ({
  callBackendGet: jest.fn().mockResolvedValue([]),
  callBackendPost: jest.fn(),
}));
jest.mock('../storages', () => ({
  storage: { getItem: jest.fn().mockResolvedValue('en') },
}));

// Tokens with the same former short prefix retain separate full identities.
const CATALOG_TOKEN = makeToken('0x00000000efe302beaa2b3e6e1b18d08d69a9012a');
const SPAM_ADDRESS = '0x00000000f9fd50c832d79facfe6f4e8ce90a5efb';
const SPAM_TOKEN = makeToken(SPAM_ADDRESS);
const OTHER_TOKEN = makeToken('0x11111111d0c5e1b2f3a4958677a8b9c0d1e2f3a4');

describe('fetchTokenInfo', () => {
  beforeAll(async () => {
    tokensPreload.resolve();
    await updateTokens([CATALOG_TOKEN, SPAM_TOKEN, OTHER_TOKEN]);
  });

  beforeEach(() => {
    jest.mocked(callBackendPost).mockClear();
  });

  it('requests the tokens in one batch and gives each its own details', async () => {
    jest.mocked(callBackendPost).mockResolvedValue([
      { tokenId: CATALOG_TOKEN.tokenId, tokenInfo: { description: 'Catalog token' } },
      { tokenId: OTHER_TOKEN.tokenId, tokenInfo: { description: 'Other token' } },
    ]);

    const result = await fetchTokenInfo([CATALOG_TOKEN.tokenId, OTHER_TOKEN.tokenId]);

    expect(callBackendPost).toHaveBeenCalledWith(expect.any(String), {
      assets: [CATALOG_TOKEN.tokenId, OTHER_TOKEN.tokenId],
    });
    expect(result).toEqual({
      detailsByTokenId: {
        [CATALOG_TOKEN.tokenId]: expect.objectContaining({ description: 'Catalog token' }),
        [OTHER_TOKEN.tokenId]: expect.objectContaining({ description: 'Other token' }),
      },
    });
  });

  it('keeps full identities separate when the backend omits one token', async () => {
    jest.mocked(callBackendPost).mockResolvedValue([
      { tokenId: CATALOG_TOKEN.tokenId, tokenInfo: { description: 'Catalog token' } },
    ]);

    const result = await fetchTokenInfo([CATALOG_TOKEN.tokenId, SPAM_TOKEN.tokenId]);

    expect(callBackendPost).toHaveBeenCalledWith(
      expect.any(String),
      { assets: [CATALOG_TOKEN.tokenId, SPAM_TOKEN.tokenId] },
    );
    expect(result).toEqual({
      detailsByTokenId: { [CATALOG_TOKEN.tokenId]: expect.objectContaining({ description: 'Catalog token' }) },
    });
  });
});

function makeToken(tokenAddress: string): ApiTokenWithPrice {
  const tokenId = buildTokenId('ethereum', tokenAddress);
  return {
    tokenId, chain: 'ethereum', tokenAddress, name: tokenId, symbol: tokenId,
    decimals: 18, priceUsd: 0, percentChange24h: 0,
  };
}
