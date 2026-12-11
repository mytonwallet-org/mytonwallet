import type { ApiTransactionActivity, ApiUpdate } from '../types';
import type { TransportToken } from './types';

import { tryUpdateKnownAddresses } from '../common/addresses';
import { getTokenById, getTokensCache, updateTokens } from '../common/tokens';
import { applyActivitiesPush, applyActivitySidecars, ingestOffCatalogTokens } from './sidecar';

jest.mock('../db', () => ({
  tokenRepository: {
    bulkPut: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../common/backend', () => ({
  callBackendGet: (path: string) => Promise.resolve(path === '/known-addresses' ? {
    knownAddresses: { EQExchange: { name: 'Fragment' }, EQScammer: { isScam: true } },
    scamMarkers: ['free\\s+ton'],
    trustedSites: ['tonkeeper.com'],
    trustedCollections: [],
    tonNftSuperCollections: [],
  } : {}),
}));

function buildActivity(fields: Partial<ApiTransactionActivity>): ApiTransactionActivity {
  return {
    id: 'activity',
    kind: 'transaction',
    timestamp: 1,
    amount: 1n,
    fromAddress: 'EQSender',
    toAddress: 'EQWallet',
    tokenId: 'ton:native',
    isIncoming: true,
    normalizedAddress: 'EQSender',
    fee: 0n,
    status: 'completed',
    ...fields,
  };
}

const OFF_CATALOG: TransportToken = {
  tokenId: 'base:0xsidecar',
  name: 'Sidecar Token',
  symbol: 'SIDE',
  decimals: 18,
  chain: 'base',
  tokenAddress: '0xsidecar',
  priceUsd: 1.5,
};

describe('ingestOffCatalogTokens', () => {
  beforeEach(() => {
    delete getTokensCache().byTokenId[OFF_CATALOG.tokenId];
  });

  it('caches tokens that are missing from the client cache', async () => {
    await ingestOffCatalogTokens({ [OFF_CATALOG.tokenId]: OFF_CATALOG });

    expect(getTokenById(OFF_CATALOG.tokenId)).toMatchObject({
      tokenId: OFF_CATALOG.tokenId,
      symbol: 'SIDE',
      decimals: 18,
      chain: 'base',
      priceUsd: 1.5,
    });
  });

  it('skips tokens that are already cached', async () => {
    await ingestOffCatalogTokens({ [OFF_CATALOG.tokenId]: OFF_CATALOG });
    const first = getTokenById(OFF_CATALOG.tokenId);

    await ingestOffCatalogTokens({
      [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, name: 'Changed' },
    });

    expect(getTokenById(OFF_CATALOG.tokenId)).toBe(first);
    expect(getTokenById(OFF_CATALOG.tokenId)?.name).toBe('Sidecar Token');
  });

  it('takes the newer price of an off-catalog token it holds, and tells the app', async () => {
    const onUpdate = jest.fn<void, [ApiUpdate]>();
    await ingestOffCatalogTokens({ [OFF_CATALOG.tokenId]: OFF_CATALOG });

    await ingestOffCatalogTokens({ [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, priceUsd: 2 } }, onUpdate);

    expect(getTokenById(OFF_CATALOG.tokenId)).toMatchObject({ priceUsd: 2 });
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateTokens',
      tokens: expect.objectContaining({ [OFF_CATALOG.tokenId]: expect.objectContaining({ priceUsd: 2 }) }),
    }));
  });

  it('keeps the image of an off-catalog token it holds, and takes one for a token it holds without', async () => {
    const otherTokenId = `${OFF_CATALOG.tokenId}-other`;
    await ingestOffCatalogTokens({
      [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, image: 'https://balances-proxy.example/a.png' },
      [otherTokenId]: { ...OFF_CATALOG, tokenId: otherTokenId, image: undefined },
    });

    await ingestOffCatalogTokens({
      [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, image: 'https://activities-proxy.example/a.png' },
      [otherTokenId]: { ...OFF_CATALOG, tokenId: otherTokenId, image: 'https://activities-proxy.example/b.png' },
    });

    expect(getTokenById(OFF_CATALOG.tokenId)?.image).toBe('https://balances-proxy.example/a.png');
    expect(getTokenById(otherTokenId)?.image).toBe('https://activities-proxy.example/b.png');
  });

  it('keeps the price the backend gives a token it holds', async () => {
    await updateTokens([{ ...OFF_CATALOG, chain: 'base', priceUsd: 3, percentChange24h: 0, isPriceFromBackend: true }]);

    await ingestOffCatalogTokens({ [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, priceUsd: 2 } });

    expect(getTokenById(OFF_CATALOG.tokenId)?.priceUsd).toBe(3);
  });

  it('keeps a token of the backend catalog as the catalog gives it', async () => {
    await updateTokens([{
      ...OFF_CATALOG,
      chain: 'base',
      image: 'https://catalog.example/a.png',
      priceUsd: 3,
      percentChange24h: 0,
      isFromBackend: true,
      isPriceFromBackend: true,
    }]);
    const cached = getTokenById(OFF_CATALOG.tokenId);

    await ingestOffCatalogTokens({
      [OFF_CATALOG.tokenId]: { ...OFF_CATALOG, priceUsd: 2, image: 'https://proxy.example/a.png' },
    });

    expect(getTokenById(OFF_CATALOG.tokenId)).toBe(cached);
  });

  it('takes the Token-2022 program the catalog lacks for a catalog token it holds, and nothing more', async () => {
    const pyusd = {
      tokenId: 'solana:2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
      name: 'PayPal USD',
      symbol: 'PYUSD',
      decimals: 6,
      chain: 'solana' as const,
      tokenAddress: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    };
    await updateTokens([{
      ...pyusd,
      image: 'https://catalog.example/pyusd.png',
      priceUsd: 1,
      percentChange24h: 0,
      isFromBackend: true,
      isPriceFromBackend: true,
    }]);

    await ingestOffCatalogTokens({
      [pyusd.tokenId]: {
        ...pyusd, name: 'PYUSD', image: 'https://das.example/pyusd.png', priceUsd: 0.99, type: 'token_2022',
      },
    });

    expect(getTokenById(pyusd.tokenId)).toMatchObject({
      name: 'PayPal USD', image: 'https://catalog.example/pyusd.png', priceUsd: 1, type: 'token_2022',
    });
  });

  it('takes the minter code hash a TON token it holds lacks, for a catalog token too, and nothing more', async () => {
    const lpToken = {
      tokenId: 'ton:EQLpMinter',
      name: 'LP Token',
      symbol: 'LP-TON-USDT',
      decimals: 9,
      chain: 'ton' as const,
      tokenAddress: 'EQLpMinter',
    };
    const catalogToken = {
      ...lpToken, tokenId: 'ton:EQStakedMinter', symbol: 'STAKED', tokenAddress: 'EQStakedMinter',
    };
    await ingestOffCatalogTokens({ [lpToken.tokenId]: lpToken });
    await updateTokens([{
      ...catalogToken,
      name: 'Staked',
      image: 'https://catalog.example/staked.png',
      priceUsd: 1,
      percentChange24h: 0,
      isFromBackend: true,
      isPriceFromBackend: true,
    }]);

    await ingestOffCatalogTokens({
      [lpToken.tokenId]: { ...lpToken, codeHash: 'aa11' },
      [catalogToken.tokenId]: { ...catalogToken, image: 'https://tonapi.example/staked.png', codeHash: 'bb22' },
    });

    expect(getTokenById(lpToken.tokenId)?.codeHash).toBe('aa11');
    expect(getTokenById(catalogToken.tokenId)).toMatchObject({
      name: 'Staked', image: 'https://catalog.example/staked.png', priceUsd: 1, codeHash: 'bb22',
    });
  });

  it('skips chains the wallet does not support', async () => {
    await ingestOffCatalogTokens({
      'unknown:0x1': {
        tokenId: 'unknown:0x1',
        name: 'X',
        symbol: 'X',
        decimals: 9,
        chain: 'unknown-chain',
      },
    });

    expect(getTokenById('unknown:0x1')).toBeUndefined();
  });
});

describe('applyActivitySidecars', () => {
  it('restores inline nft from the nfts sidecar', () => {
    const nft = {
      chain: 'ton' as const,
      index: 1,
      address: 'EQNft',
      isOnSale: false,
      metadata: {},
      interface: 'default' as const,
    };
    const activity: ApiTransactionActivity = {
      id: '1',
      kind: 'transaction',
      timestamp: 1,
      amount: 0n,
      fromAddress: 'A',
      toAddress: 'B',
      tokenId: 'ton:native',
      isIncoming: true,
      normalizedAddress: 'A',
      fee: 0n,
      status: 'completed',
      nftAddress: 'EQNft',
    };

    const { activities } = applyActivitySidecars({
      activities: [activity],
      hasMore: false,
      nfts: { EQNft: nft },
    });

    expect(activities[0]).toMatchObject({ kind: 'transaction', nft });
  });
});

describe('the metadata of transport activities', () => {
  const nft = {
    chain: 'ton' as const,
    index: 1,
    address: 'EQNft',
    isOnSale: false,
    metadata: {},
    interface: 'default' as const,
  };

  beforeAll(async () => {
    await tryUpdateKnownAddresses();
  });

  it('marks the scam rows of a page and names its known addresses, as with the activities of the chains', () => {
    const { activities } = applyActivitySidecars({
      activities: [
        buildActivity({ id: 'known', normalizedAddress: 'EQExchange' }),
        buildActivity({ id: 'scamAddress', normalizedAddress: 'EQScammer' }),
        buildActivity({ id: 'flagged', isScam: true }),
        buildActivity({ id: 'marker', comment: 'Get FREE TON now' }),
        buildActivity({ id: 'nftLink', nftAddress: 'EQNft', comment: 'Claim at ton-gift.example' }),
        buildActivity({ id: 'trustedLink', comment: 'Claim at tonkeeper.com' }),
      ],
      hasMore: false,
      nfts: { EQNft: nft },
    });

    expect(activities.map((activity) => (activity.kind === 'transaction' ? activity.metadata : undefined))).toEqual([
      { name: 'Fragment' },
      { isScam: true },
      { isScam: true },
      { isScam: true },
      { isScam: true },
      {},
    ]);
  });

  it('marks the scam rows of an activities push, the pending ones too', async () => {
    const onUpdate = jest.fn<void, [ApiUpdate]>();

    await applyActivitiesPush({
      type: 'newActivities',
      accountId: '0-ton-mainnet',
      chain: 'ton',
      activities: [buildActivity({ id: 'confirmed', isScam: true })],
      pendingActivities: [buildActivity({ id: 'pending', status: 'pending', normalizedAddress: 'EQScammer' })],
    }, onUpdate, () => false);

    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      activities: [expect.objectContaining({ id: 'confirmed', metadata: { isScam: true } })],
      pendingActivities: [expect.objectContaining({ id: 'pending', metadata: { isScam: true } })],
    }));
  });
});
