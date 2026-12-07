import type { StoredDappConnection } from '../../../api/dappProtocols/storage';
import type {
  ApiNft, ApiPerpsAccountPosition, ApiPerpsMarketAsset, ApiSite, ApiWalletWithVersionInfo,
} from '../../../api/types';
import type { Account } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { SearchActionAvailability, SearchResultDocument, SearchSettingAvailability } from './sources';
import { SettingsState } from '../../../global/types';

import { searchDocuments } from '../../../util/search/searchEngine';
import {
  buildActionDocuments,
  buildAppDocuments,
  buildExternalWalletDocument,
  buildFuturesMarketDocuments,
  buildSettingDocuments,
  buildSiteDocuments,
  buildWalletDocuments,
  getHasHiddenNfts,
} from './sources';

const lang = ((key: string) => key) as unknown as LangFn;

const ACTIONS_AVAILABLE: SearchActionAvailability = {
  isViewMode: false,
  isSwapDisabled: false,
  isStakingDisabled: false,
  canBuyWithCard: true,
};

const SETTINGS_BASE: SearchSettingAvailability = {
  isViewMode: false,
  isMultichain: false,
  hasPassword: false,
  hasConnectedApps: false,
  hasHiddenNfts: false,
};

const ALWAYS_AVAILABLE_SETTINGS = [
  SettingsState.Appearance,
  SettingsState.PushNotifications,
  SettingsState.Assets,
  SettingsState.Language,
  SettingsState.Disclaimer,
  SettingsState.About,
];

const MNEMONIC_ACCOUNT: Account = { type: 'mnemonic', byChain: { ton: { address: 'UQ-ton' } } };
const MULTICHAIN_ACCOUNT: Account = {
  type: 'mnemonic',
  byChain: { ton: { address: 'UQ-ton' }, tron: { address: 'T-tron' } },
};
const VIEW_ACCOUNT: Account = { type: 'view', byChain: { ton: { address: 'UQ-view' } } };
const TEMPORARY_VIEW_ACCOUNT: Account = { ...VIEW_ACCOUNT, isTemporary: true };
const HARDWARE_ACCOUNT: Account = { type: 'hardware', byChain: { ton: { address: 'UQ-ledger' } } };

function getIds(documents: SearchResultDocument[]) {
  return documents.map(({ id }) => id);
}

function findIds(documents: SearchResultDocument[], query: string) {
  return searchDocuments(documents, query).map(({ document }) => document.id);
}

function getSettingStates(availability: Partial<SearchSettingAvailability>) {
  return buildSettingDocuments(lang, { ...SETTINGS_BASE, ...availability }).map(({ payload }) => (
    payload.kind === 'setting' ? payload.entry.state : undefined
  ));
}

function makeVersion(version: ApiWalletWithVersionInfo['version'], lastTxId?: string) {
  return { address: `UQ-${version}`, balance: 0n, version, lastTxId } as ApiWalletWithVersionInfo;
}

function makeNft(partial: Partial<ApiNft> = {}): ApiNft {
  return {
    chain: 'ton',
    interface: 'default',
    index: 0,
    address: 'EQ-nft',
    isOnSale: false,
    metadata: {},
    ...partial,
  };
}

describe('buildActionDocuments', () => {
  it('offers every action of the home screen', () => {
    expect(getIds(buildActionDocuments(lang, ACTIONS_AVAILABLE))).toEqual([
      'action:fund',
      'action:send',
      'action:swap',
      'action:earn',
      'action:buyWithCard',
    ]);
  });

  it('offers no actions for a view-only wallet', () => {
    expect(buildActionDocuments(lang, { ...ACTIONS_AVAILABLE, isViewMode: true })).toEqual([]);
  });

  it('drops the actions that the home screen hides', () => {
    const documents = buildActionDocuments(lang, {
      isViewMode: false,
      isSwapDisabled: true,
      isStakingDisabled: true,
      canBuyWithCard: false,
    });

    expect(getIds(documents)).toEqual(['action:fund', 'action:send']);
  });

  it('finds an action by its title, alias and keyword', () => {
    const documents = buildActionDocuments(lang, ACTIONS_AVAILABLE);

    expect(findIds(documents, 'Fund')[0]).toBe('action:fund');
    expect(findIds(documents, 'receive')[0]).toBe('action:fund');
    expect(findIds(documents, 'deposit')[0]).toBe('action:fund');
    expect(findIds(documents, 'trade')[0]).toBe('action:swap');
    expect(findIds(documents, 'stake')[0]).toBe('action:earn');
  });
});

describe('buildSettingDocuments', () => {
  it('offers only the settings that are always in Settings by default', () => {
    expect(getSettingStates({})).toEqual(ALWAYS_AVAILABLE_SETTINGS);
  });

  it('offers Security to a wallet with a password that is not view-only', () => {
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT, hasPassword: true })).toContain(SettingsState.Security);
    expect(getSettingStates({ account: VIEW_ACCOUNT, hasPassword: true })).not.toContain(SettingsState.Security);
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT })).not.toContain(SettingsState.Security);
  });

  it('offers Subwallets to a multichain wallet with secret words', () => {
    expect(getSettingStates({ account: MULTICHAIN_ACCOUNT, isMultichain: true }))
      .toContain(SettingsState.WalletVariants);
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT })).not.toContain(SettingsState.WalletVariants);
  });

  it('offers Wallet Versions only when another version has assets', () => {
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT, walletVersions: [makeVersion('v4R2', 'tx')] }))
      .toContain(SettingsState.WalletVersions);
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT, walletVersions: [makeVersion('W5')] }))
      .toContain(SettingsState.WalletVersions);
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT, walletVersions: [makeVersion('v4R2')] }))
      .not.toContain(SettingsState.WalletVersions);
  });

  it('offers Wallet Versions to a saved view wallet but not to a temporary one or a Ledger wallet', () => {
    const walletVersions = [makeVersion('v4R2', 'tx')];

    expect(getSettingStates({ account: VIEW_ACCOUNT, walletVersions })).toContain(SettingsState.WalletVersions);
    expect(getSettingStates({ account: TEMPORARY_VIEW_ACCOUNT, walletVersions }))
      .not.toContain(SettingsState.WalletVersions);
    expect(getSettingStates({ account: HARDWARE_ACCOUNT, walletVersions }))
      .not.toContain(SettingsState.WalletVersions);
  });

  it('offers Hidden NFTs when there are hidden NFTs', () => {
    expect(getSettingStates({ hasHiddenNfts: true })).toContain(SettingsState.HiddenNfts);
  });

  it('offers Connected Apps only where the app connects to dapps', () => {
    expect(getSettingStates({ account: MNEMONIC_ACCOUNT, hasConnectedApps: true })).not.toContain(SettingsState.Dapps);
  });

  it('finds a setting by its alias and keyword', () => {
    const documents = buildSettingDocuments(lang, SETTINGS_BASE);

    expect(findIds(documents, 'theme')[0]).toBe(`setting:${SettingsState.Appearance}`);
    expect(findIds(documents, 'dark mode')[0]).toBe(`setting:${SettingsState.Appearance}`);
    expect(findIds(documents, 'sounds')[0]).toBe(`setting:${SettingsState.PushNotifications}`);
  });
});

describe('getHasHiddenNfts', () => {
  it('counts the NFTs hidden by the user, by the indexer and as unverified', () => {
    const plainNft = makeNft({ address: 'EQ-plain' });
    const unverifiedNft = makeNft({ address: 'EQ-unverified', isUnverified: true });

    expect(getHasHiddenNfts({ [plainNft.address]: plainNft })).toBe(false);
    expect(getHasHiddenNfts({ [plainNft.address]: plainNft }, [plainNft.address])).toBe(true);
    expect(getHasHiddenNfts({ [unverifiedNft.address]: unverifiedNft }, undefined, true)).toBe(true);
    expect(getHasHiddenNfts({ [unverifiedNft.address]: unverifiedNft }, undefined, false)).toBe(false);
  });
});

describe('buildWalletDocuments', () => {
  const ADDRESS = 'UQBnLc7bHRVzrZ0bmwNSqBp4uwhdqgzNAmBLFxM8FQ7GGn9X';
  const accounts: Array<[string, Account]> = [
    ['0-mainnet', { title: 'Main', type: 'mnemonic', byChain: { ton: { address: ADDRESS, domain: 'alice.ton' } } }],
    ['1-mainnet', { title: 'Savings', type: 'view', byChain: { tron: { address: 'TXYZ1234567890' } } }],
  ];
  const documents = buildWalletDocuments(accounts);

  it('ranks own wallets above view-only ones', () => {
    expect(documents.map(({ typePriority }) => typePriority)).toEqual([1000, 900]);
  });

  it('finds a wallet by its name and its exact domain', () => {
    expect(findIds(documents, 'sav')).toEqual(['wallet:1-mainnet']);
    expect(findIds(documents, 'alice.ton')).toEqual(['wallet:0-mainnet']);
    expect(findIds(documents, 'alice')).toEqual([]);
  });

  it('finds a wallet by a part of its address from 4 characters', () => {
    expect(findIds(documents, 'VzrZ')).toEqual(['wallet:0-mainnet']);
    expect(findIds(documents, 'Vzr')).toEqual([]);
    expect(findIds(documents, ADDRESS)).toEqual(['wallet:0-mainnet']);
  });
});

describe('buildSiteDocuments', () => {
  const CATALOG_URL = 'https://app.example.com';
  const catalogSites = [{ url: CATALOG_URL, name: 'Example App', isExternal: true } as ApiSite];

  it('titles a site from the catalog, or by its host', () => {
    const documents = buildSiteDocuments([CATALOG_URL, 'https://news.site.org/today'], {}, catalogSites);

    expect(documents.map(({ payload }) => payload)).toEqual([
      { kind: 'site', url: CATALOG_URL, title: 'Example App', isExternal: true, visitedAt: undefined },
      { kind: 'site', url: 'https://news.site.org/today', title: 'news.site.org', visitedAt: undefined },
    ]);
  });

  it('carries the date of the last visit', () => {
    const [document] = buildSiteDocuments([CATALOG_URL], { [CATALOG_URL]: 1000 }, catalogSites);

    expect(document.payload).toMatchObject({ visitedAt: 1000 });
  });

  it('finds a site by its title and its address', () => {
    const documents = buildSiteDocuments([CATALOG_URL, 'https://news.site.org/today'], {}, catalogSites);

    expect(findIds(documents, 'example')).toEqual([`site:${CATALOG_URL}`]);
    expect(findIds(documents, 'today')).toEqual(['site:https://news.site.org/today']);
  });
});

describe('buildAppDocuments', () => {
  const catalogSites = [
    { url: 'https://app.ston.fi', name: 'STON.fi', description: 'DEX' } as ApiSite,
    { url: 'https://getgems.io', name: 'Getgems', description: 'NFT marketplace', isExternal: true } as ApiSite,
  ];
  const dapps = [
    { url: 'https://app.ston.fi', name: 'STON.fi', connectedAt: 1 } as StoredDappConnection,
    { url: 'https://dedust.io', name: 'DeDust', connectedAt: 2 } as StoredDappConnection,
  ];

  it('ranks a connected app above a catalog one and adds the connected apps missing from the catalog', () => {
    const documents = buildAppDocuments(catalogSites, dapps);

    expect(documents.map(({ id, typePriority }) => [id, typePriority])).toEqual([
      ['app:https://app.ston.fi', 1500],
      ['app:https://getgems.io', 500],
      ['app:https://dedust.io', 1500],
    ]);
  });

  it('tells the Telegram mini apps apart by their bots, and ignores `www.` in a host', () => {
    const documents = buildAppDocuments([
      { url: 'https://t.me/wallet', name: 'Wallet', description: '' } as ApiSite,
      { url: 'https://t.me/notcoin_bot/app', name: 'Notcoin', description: '' } as ApiSite,
      { url: 'https://www.getgems.io', name: 'Getgems', description: '' } as ApiSite,
    ], [
      { url: 'https://t.me/Wallet?startapp=1', name: 'Wallet', connectedAt: 1 } as StoredDappConnection,
      { url: 'https://getgems.io', name: 'Getgems', connectedAt: 2 } as StoredDappConnection,
    ]);

    expect(documents.map(({ id, typePriority }) => [id, typePriority])).toEqual([
      ['app:https://t.me/wallet', 1500],
      ['app:https://t.me/notcoin_bot/app', 500],
      ['app:https://www.getgems.io', 1500],
    ]);
  });
});

describe('buildExternalWalletDocument', () => {
  it('is found only by its exact domain or address, above every other result', () => {
    const byDomain = buildExternalWalletDocument({
      kind: 'externalWallet', chain: 'ton', address: 'UQ-durov', addressName: 'Pavel Durov', domain: 'wolf.t.me',
    });
    const byAddress = buildExternalWalletDocument({ kind: 'externalWallet', chain: 'tron', address: 'T-someone' });
    const documents = [...buildSiteDocuments(['https://wolf.t.me']), byDomain, byAddress];

    expect(findIds(documents, 'wolf.t.me')).toEqual([byDomain.id, 'site:https://wolf.t.me']);
    expect(findIds(documents, 'Pavel')).not.toContain(byDomain.id);
    expect(findIds(documents, 't-someone')[0]).toBe(byAddress.id);
    expect(findIds(documents, 'T-some')).not.toContain(byAddress.id);
  });
});

describe('buildFuturesMarketDocuments', () => {
  const BTC = makePerpsAsset({
    id: 'hyperliquid:hl:BTC', symbol: 'BTC', displayName: 'Bitcoin', keywords: ['digital gold'],
  });
  const TSLA = makePerpsAsset({ id: 'hyperliquid:xyz:TSLA', symbol: 'TSLA', label: 'Stock' });
  const DELISTED = makePerpsAsset({ id: 'hyperliquid:hl:OLD', symbol: 'OLD', isDelisted: true });

  it('finds a market by its name, ticker, label and keyword', () => {
    const documents = buildFuturesMarketDocuments([BTC, TSLA]);

    expect(findIds(documents, 'bitcoin')).toEqual(['futuresMarket:hyperliquid:hl:BTC']);
    expect(findIds(documents, 'btc')).toEqual(['futuresMarket:hyperliquid:hl:BTC']);
    expect(findIds(documents, 'digital gold')).toEqual(['futuresMarket:hyperliquid:hl:BTC']);
    expect(findIds(documents, 'stock')).toEqual(['futuresMarket:hyperliquid:xyz:TSLA']);
  });

  it('leaves out a delisted market, unless the account holds a position in it', () => {
    expect(getIds(buildFuturesMarketDocuments([BTC, DELISTED]))).toEqual(['futuresMarket:hyperliquid:hl:BTC']);

    const position = makePerpsPosition(DELISTED.id);
    expect(buildFuturesMarketDocuments([BTC, DELISTED], [position]).map(({ payload }) => payload)).toEqual([
      { kind: 'futuresMarket', asset: BTC, position: undefined },
      { kind: 'futuresMarket', asset: DELISTED, position },
    ]);
  });

  it('ranks a market with a position above one without', () => {
    const documents = buildFuturesMarketDocuments([BTC, TSLA], [makePerpsPosition(TSLA.id)]);

    expect(documents.map(({ typePriority }) => typePriority)).toEqual([-200, -100]);
  });
});

function makePerpsAsset(partial: Partial<ApiPerpsMarketAsset>) {
  return { chain: 'hyperliquid', context: { markPx: '1' }, ...partial } as ApiPerpsMarketAsset;
}

function makePerpsPosition(assetId: string) {
  return { id: `position-${assetId}`, assetId } as ApiPerpsAccountPosition;
}
