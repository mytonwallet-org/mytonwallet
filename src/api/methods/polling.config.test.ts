import type {
  ApiAccountAny, ApiBalanceByTokenId, ApiChain, ApiForeignStakingProvider,
  ApiUpdateAccountBanners, ApiUpdateAccountConfig, ApiUpdateConfig, OnApiUpdate,
} from '../types';

import { TONCOIN, TONSTAKERS_JETTON, TRC20_USDT_MAINNET } from '../../config';
import * as chainUtils from '../../util/chain';
import Deferred from '../../util/Deferred';
import { setIsAppFocused } from '../../util/focusAwareDelay';
import { logDebugError } from '../../util/logs';
import { buildTokenId } from '../../util/tokenId';
import {
  applyPendingBalances, capturePendingTransferBalances, clearPendingBalances, registerPendingTransfer,
} from '../common/pendingBalances';
import { MINUTE } from '../constants';

const mockSubmitTransfer = jest.fn().mockResolvedValue({ error: 'chain-reached' });
const mockCallBackendGet = jest.fn();
const mockCallBackendPost = jest.fn();
const mockForeign = jest.fn();
const mockStakingCommon = jest.fn();
const mockAccount = jest.fn();
const mockAccounts = jest.fn();
const mockRefreshMfaStateAndNotify = jest.fn();
const mockSetPerpsAssetsUpdater = jest.fn();
const mockLoadPerpsAssetsCache = jest.fn();
const mockRefreshPerpsAssets = jest.fn();
const mockOnUpdate = jest.fn<void, Parameters<OnApiUpdate>>();
const mockSetupActivePolling = jest.fn(
  (_accountId: string, _account: ApiAccountAny, _onUpdate: OnApiUpdate) => jest.fn(),
);
const mockSetupInactivePolling = jest.fn(
  (_accountId: string, _account: ApiAccountAny, _onUpdate: OnApiUpdate) => jest.fn(),
);
let mockNoExtraFeatures = true;
let mockUseRealPollingLoop = false;
let mockIsIosApp = false;
let mockIsAirApp = false;
const mockStopAddonPolling = jest.fn();
const mockSetupAddonPolling = jest.fn(() => ({ stop: mockStopAddonPolling }));

jest.mock('../../config', () => ({
  ...jest.requireActual('../../config'),
  get NO_EXTRA_FEATURES() { return mockNoExtraFeatures; },
  get IS_AIR_APP() { return mockIsAirApp; },
}));

jest.mock('../../util/logs', () => ({
  ...jest.requireActual('../../util/logs'), logDebugError: jest.fn(),
}));

jest.mock('../chains', () => ({
  __esModule: true,
  default: {
    ton: {
      submitGasfullTransfer: mockSubmitTransfer,
      submitGaslessTransfer: mockSubmitTransfer,
      setupActivePolling: mockSetupActivePolling,
      setupInactivePolling: mockSetupInactivePolling,
    },
    ethereum: {
      setupActivePolling: mockSetupActivePolling,
      setupInactivePolling: mockSetupInactivePolling,
    },
    arbitrum: {
      setupActivePolling: mockSetupActivePolling,
      setupInactivePolling: mockSetupInactivePolling,
    },
  },
}));

jest.mock('./optional', () => ({
  requireAgentV2Lifecycle: () => ({
    reconcileAgentV2ProtocolVersion: jest.fn().mockResolvedValue(undefined),
    resolveAgentV2ProtocolVersionForRouting: (version?: string) => version,
  }),
  requireMfaMethods: () => ({
    refreshMfaStateAndNotify: (...args: unknown[]) => mockRefreshMfaStateAndNotify(...args),
  }),
  requireStakingMethods: () => ({
    fetchStakingForeign: (...args: unknown[]) => mockForeign(...args),
    tryUpdateStakingCommonData: jest.fn().mockResolvedValue(undefined),
  }),
  requireSwapMethods: () => ({ swapGetAssetsText: jest.fn().mockResolvedValue('[]') }),
  requirePerpsAssets: () => ({
    setPerpsAssetsUpdater: (...args: unknown[]) => mockSetPerpsAssetsUpdater(...args),
    loadPerpsAssetsCache: (...args: unknown[]) => mockLoadPerpsAssetsCache(...args),
    refreshPerpsAssets: (...args: unknown[]) => mockRefreshPerpsAssets(...args),
  }),
  requirePerpsPositions: () => ({ setupPerpsPositionsPolling: () => undefined }),
}));

jest.mock('../addons', () => ({
  getApiAddon: () => ({
    methods: {},
    isEnabled: (config: { enabledFeatures?: string[] }) => config.enabledFeatures?.includes('extra') ?? false,
    setupAccountPolling: mockSetupAddonPolling,
    getConfigFields: (isEnabled: boolean) => ({ isExtraEnabled: isEnabled }),
  }),
}));

jest.mock('../environment', () => ({ getEnvironment: () => ({ isIosApp: mockIsIosApp }) }));

jest.mock('../common/accounts', () => ({
  fetchStoredAddress: () => Promise.resolve('wallet-address'),
  fetchStoredAccount: (...args: unknown[]) => mockAccount(...args),
  fetchMaybeStoredAccount: (...args: unknown[]) => mockAccount(...args),
  fetchStoredAccounts: () => mockAccounts(),
  doesAccountHaveChain: (account: ApiAccountAny, chain: keyof ApiAccountAny['byChain']) => (
    Boolean(account.byChain[chain])
  ),
}));

jest.mock('../common/addresses', () => ({
  tryUpdateKnownAddresses: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../common/backend', () => ({
  callBackendGet: (...args: unknown[]) => mockCallBackendGet(...args),
  callBackendPost: (...args: unknown[]) => mockCallBackendPost(...args),
}));

jest.mock('../common/cache', () => ({
  ...jest.requireActual('../common/cache'),
  getBackendConfigCacheSync: jest.fn().mockReturnValue({}),
  getStakingCommonCacheSync: jest.fn(),
  getStakingCommonCache: (...args: unknown[]) => mockStakingCommon(...args),
}));

jest.mock('../common/polling/utils', () => ({
  pollingLoop: (options: { poll: () => Promise<void> }) => (mockUseRealPollingLoop
    ? jest.requireActual('../common/polling/utils').pollingLoop(options)
    : { poll: options.poll, stop: jest.fn() }),
}));

jest.mock('../common/tokens', () => ({
  buildTokenId: (...args: unknown[]) => jest.requireActual('../common/tokens').buildTokenId(...args),
  fetchNonBackendTokenDetails: jest.fn().mockResolvedValue([]),
  loadTokensCache: jest.fn().mockResolvedValue(undefined),
  pauseTokenUpdates: jest.fn(),
  resumeTokenUpdates: jest.fn(),
  sendUpdateTokens: jest.fn(),
  tokensPreload: { promise: Promise.resolve() },
  updateTokens: jest.fn(),
  updateTokensFromBackend: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../storages', () => ({
  storage: {
    getItem: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('./preload', () => ({
  resolveDataPreloadPromise: jest.fn(),
}));

describe('Perps catalogue polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockNoExtraFeatures = false;
    mockUseRealPollingLoop = true;
    mockAccounts.mockReset().mockResolvedValue({});
    mockCallBackendGet.mockReset().mockResolvedValue({});
    mockSetPerpsAssetsUpdater.mockClear();
    mockLoadPerpsAssetsCache.mockReset().mockResolvedValue(undefined);
    mockRefreshPerpsAssets.mockReset().mockResolvedValue({ assetsByChain: {} });
  });

  afterEach(async () => {
    const { destroyPolling } = await import('./polling');
    await destroyPolling();
    mockNoExtraFeatures = true;
    mockUseRealPollingLoop = false;
    mockIsIosApp = false;
    mockCallBackendGet.mockReset();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('restores the catalogue and refreshes it every minute in the iOS app', async () => {
    mockIsIosApp = true;
    mockCallBackendGet.mockResolvedValue({ enabledFeatures: ['futures'] });
    const { initPolling } = await import('./polling');
    initPolling(mockOnUpdate);

    await jest.advanceTimersByTimeAsync(0);
    expect(mockLoadPerpsAssetsCache).toHaveBeenCalledTimes(1);
    expect(mockRefreshPerpsAssets).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(mockRefreshPerpsAssets).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['missing', {}],
    ['empty', { enabledFeatures: [] }],
  ] as const)('stops iOS catalogue reads when the feature list becomes %s', async (_, withdrawnConfig) => {
    mockIsIosApp = true;
    const { initPolling, tryUpdateConfig } = await import('./polling');
    initPolling(mockOnUpdate);
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(mockRefreshPerpsAssets).not.toHaveBeenCalled();
    expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateConfig', isFuturesEnabled: false,
    }));

    mockCallBackendGet.mockResolvedValue({ enabledFeatures: ['futures'] });
    await tryUpdateConfig();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRefreshPerpsAssets).toHaveBeenCalledTimes(1);

    await tryUpdateConfig();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockLoadPerpsAssetsCache).toHaveBeenCalledTimes(1);
    expect(mockRefreshPerpsAssets).toHaveBeenCalledTimes(1);

    mockCallBackendGet.mockResolvedValue(withdrawnConfig);
    await tryUpdateConfig();
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(mockRefreshPerpsAssets).toHaveBeenCalledTimes(1);
  });

  it('does not read the catalogue on other clients but still publishes what they load', async () => {
    const { initPolling } = await import('./polling');
    initPolling(mockOnUpdate);

    await jest.advanceTimersByTimeAsync(2 * MINUTE);
    expect(mockSetPerpsAssetsUpdater).toHaveBeenCalledTimes(1);
    expect(mockLoadPerpsAssetsCache).not.toHaveBeenCalled();
    expect(mockRefreshPerpsAssets).not.toHaveBeenCalled();
  });
});

describe('addon availability', () => {
  const account: ApiAccountAny = { type: 'bip39', byChain: { ethereum: { address: '0xwallet', index: 0 } } };

  beforeEach(() => {
    jest.useFakeTimers();
    mockNoExtraFeatures = false;
    mockOnUpdate.mockClear();
    mockAccount.mockReset().mockResolvedValue(account);
    mockAccounts.mockReset().mockResolvedValue({ '0-mainnet': account });
    mockCallBackendGet.mockReset().mockResolvedValue({});
    mockSetupAddonPolling.mockClear();
    mockStopAddonPolling.mockClear();
  });

  afterEach(async () => {
    const { destroyPolling } = await import('./polling');
    await destroyPolling();
    mockNoExtraFeatures = true;
    mockCallBackendGet.mockReset();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('polls an addon only while the backend config enables it', async () => {
    const { initPolling, setActivePollingAccount, tryUpdateConfig } = await import('./polling');
    initPolling(mockOnUpdate);
    await setActivePollingAccount('0-mainnet', {});
    await jest.advanceTimersByTimeAsync(0);
    expect(mockSetupAddonPolling).not.toHaveBeenCalled();
    expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateConfig', isAddonEnabled: false, isExtraEnabled: false,
    }));

    mockCallBackendGet.mockResolvedValue({ enabledFeatures: ['futures', 'extra'] });
    await tryUpdateConfig();
    expect(mockSetupAddonPolling).toHaveBeenCalledTimes(1);
    expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateConfig', isAddonEnabled: true, isExtraEnabled: true,
    }));

    // An identical config leaves the running reads alone
    await tryUpdateConfig();
    expect(mockSetupAddonPolling).toHaveBeenCalledTimes(1);
    expect(mockStopAddonPolling).not.toHaveBeenCalled();

    mockCallBackendGet.mockResolvedValue({ enabledFeatures: ['futures'] });
    await tryUpdateConfig();
    expect(mockStopAddonPolling).toHaveBeenCalledTimes(1);
    expect(mockSetupAddonPolling).toHaveBeenCalledTimes(1);
  });
});

describe('backend config polling', () => {
  beforeEach(() => {
    mockNoExtraFeatures = true;
    mockAccounts.mockReset().mockResolvedValue({});
    mockRefreshMfaStateAndNotify.mockReset().mockResolvedValue(undefined);
    mockForeign.mockReset().mockResolvedValue([]);
    mockCallBackendPost.mockReset().mockResolvedValue({ cardsInfo: {} });
    mockStakingCommon.mockReset().mockResolvedValue({ liquid: { apy: 5 } });
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({
          agentProtocolVersion: 'v2',
          isAgentSupportEnabled: true,
          country: 'DE',
          isLimited: false,
          isUpdateRequired: false,
          now: Date.now(),
        });
      }

      if (path === '/currency-rates') {
        return Promise.resolve({ rates: {} });
      }

      if (path === '/staking/foreign') return Promise.resolve([]);

      return Promise.resolve({});
    });
  });

  afterEach(() => {
    mockCallBackendGet.mockReset();
  });

  it('forwards the agent settings from the backend config update', async () => {
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    await expect(updatePromise).resolves.toMatchObject({
      type: 'updateConfig',
      agentProtocolVersion: 'v2',
      isAgentSupportEnabled: true,
    });

    await destroyPolling();
  });

  it.each([
    ['the listed entry points it knows', { agentSupportEntryPoints: ['settings', 'futureEntryPoint', 'agentChatMenu'] },
      ['settings', 'agentChatMenu']],
    ['none for an empty list, whatever the older flag says',
      { agentSupportEntryPoints: [], isAgentSupportEnabled: true }, []],
    ['all of them for the older flag alone', { isAgentSupportEnabled: true },
      ['settings', 'agentChatMenu', 'agentStarterHint', 'agentChatListHint', 'agentChatListHeadset']],
    ['none without either', {}, []],
  ] as const)('opens in-app support at %s', async (_, supportConfig, agentSupportEntryPoints) => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({ ...supportConfig, isLimited: false, isUpdateRequired: false, now: Date.now() });
      }
      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    expect((await updatePromise).agentSupportEntryPoints).toEqual(agentSupportEntryPoints);

    await destroyPolling();
  });

  it('forwards the swap and on-ramp limit from the backend config update', async () => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({
          country: 'DE',
          isLimited: true,
          isSwapAndOnRampLimited: false,
          isUpdateRequired: false,
          now: Date.now(),
        });
      }

      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    await expect(updatePromise).resolves.toMatchObject({ isLimited: true, isSwapAndOnRampLimited: false });

    await destroyPolling();
  });

  it('forwards the list of restricted features', async () => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({
          country: 'DE',
          isLimited: false,
          isUpdateRequired: false,
          now: Date.now(),
          restrictedFeatures: ['dexSwap', 'offRamp'],
        });
      }

      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    await expect(updatePromise).resolves.toMatchObject({ restrictedFeatures: ['dexSwap', 'offRamp'] });

    await destroyPolling();
  });

  it('forwards what Futures allows in the region', async () => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({
          country: 'US',
          isLimited: false,
          isUpdateRequired: false,
          now: Date.now(),
          perpsRegionAccess: 'close_only',
        });
      }

      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    await expect(updatePromise).resolves.toMatchObject({ perpsRegionAccess: 'close_only' });

    await destroyPolling();
  });

  it('leaves the list absent when the backend sends none', async () => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({ country: 'DE', isLimited: false, isUpdateRequired: false, now: Date.now() });
      }

      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    expect((await updatePromise).restrictedFeatures).toBeUndefined();

    await destroyPolling();
  });

  it('does not forward an unsupported agent protocol version', async () => {
    mockCallBackendGet.mockImplementation((path: string) => {
      if (path === '/utils/get-config') {
        return Promise.resolve({
          agentProtocolVersion: 'v3',
          country: 'DE',
          isLimited: false,
          isUpdateRequired: false,
          now: Date.now(),
        });
      }

      if (path === '/currency-rates') return Promise.resolve({ rates: {} });
      return Promise.resolve({});
    });
    const { destroyPolling, initPolling } = await import('./polling');
    const updatePromise = new Promise<ApiUpdateConfig>((resolve) => {
      initPolling((update) => {
        if (update.type === 'updateConfig') resolve(update);
      });
    });

    await expect(updatePromise).resolves.toMatchObject({
      type: 'updateConfig',
      agentProtocolVersion: undefined,
      isAgentSupportEnabled: undefined,
    });

    await destroyPolling();
  });

  it('delivers SDK Home and Staking banners in one account-banners update', async () => {
    const provider: ApiForeignStakingProvider = {
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts',
      unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    };
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [
      provider, { ...provider, name: 'equal', apy: 5 }, { ...provider, name: 'higher', apy: 6 },
      { ...provider, name: 'empty', amount: 0n },
      { ...provider, name: 'future', provider: 'future' },
    ] }]);
    const { config, banners } = await pollAccount('0-mainnet');
    expect(config).toEqual({ cardsInfo: {} });
    expect(banners.stakingBanners[0]).toMatchObject({
      id: 'foreign-staking:ton:tonstakers',
      kind: 'foreignStaking',
      foreignStaking: {
        chain: 'ton',
        providerName: 'tonstakers',
        amount: '12\u202F345.67',
        symbol: TONCOIN.symbol,
        apy: 3,
        stakingApy: 5,
      },
      infoBanner: {
        title: '🔒 %amount% %symbol% staked elsewhere',
        textValues: { '%amount%': '12\u202F345.67', '%symbol%': TONCOIN.symbol },
        description: 'Unlock your %symbol% to access higher-yield staking.',
        actionButton: { title: 'Unstake', onClickAction: 'unstakeForeign', chain: 'ton', providerName: 'tonstakers' },
      },
      linkedBannerId: 'foreign-staking:ton',
    });
    expect(banners.homeBanners).toEqual([{
      id: 'foreign-staking:ton',
      kind: 'infoBanner',
      infoBanner: {
        title: '💎 Higher-yield staking available',
        textValues: { '%symbol%': TONCOIN.symbol },
        description: 'Tap to restake your %symbol% with higher returns.',
        actionButton: { title: 'Restake Now', onClickAction: 'openEarn' },
      },
    }]);
  });

  it.each([false, true])('keeps server banners across staking updates (foreign first: %s)', async (foreignFirst) => {
    const serverBanner = {
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Server offer', description: 'Earn rewards',
        actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    };
    const serverPromotion = {
      id: 'server-card', kind: 'cardOverlay', cardOverlay: { onClickAction: 'openMintCardModal' },
    };
    const nextServerPromotion = { ...serverPromotion, id: 'next-server-card' };
    mockCallBackendPost.mockResolvedValue({
      cardsInfo: {}, activePromotion: serverPromotion, infoBanners: [serverBanner],
    });
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [{
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    }] }]);
    const { config, banners, updates } = await pollAccount('0-mainnet', 'mnemonic', async (poll) => {
      mockCallBackendPost.mockResolvedValue({
        cardsInfo: {}, activePromotion: nextServerPromotion, infoBanners: [serverBanner],
      });
      await poll.config();
      mockForeign.mockResolvedValue([]);
      await poll.foreign();
    }, foreignFirst);

    expect(config).toEqual({ cardsInfo: {}, activePromotion: nextServerPromotion });
    expect(updates.at(-2)).toMatchObject({
      stakingBanners: [expect.objectContaining({ id: 'foreign-staking:ton:tonstakers' })],
    });
    expect(updates.at(-2)?.homeBanners.map(({ id }) => id)).toEqual(['foreign-staking:ton', 'server-banner']);
    expect(banners).toEqual({
      type: 'updateAccountBanners', accountId: '0-mainnet', homeBanners: [serverBanner], stakingBanners: [],
    });
  });

  it('clears staking banners when no foreign stake remains', async () => {
    mockForeign.mockResolvedValue([]);
    const { config, banners } = await pollAccount('0-mainnet');
    expect(config).toEqual({ cardsInfo: {} });
    expect(banners.homeBanners).toEqual([]);
    expect(banners.stakingBanners).toEqual([]);
  });

  describe('office home banners', () => {
    function buildBanner(id: string, onClickAction: string, url?: string) {
      return {
        id: `office-${id}`, kind: 'infoBanner',
        infoBanner: {
          title: 'Title', description: 'Description',
          actionButton: { title: 'Go', onClickAction, ...(url && { url }) },
        },
      };
    }

    const mint = buildBanner('mint', 'openMintCardModal');
    const store = buildBanner('update', 'openAppStore');
    const browser = buildBanner('news', 'openInAppBrowser', 'https://news.en.mywallet.io/posts?q=2#top');
    const explorer = buildBanner('tx', 'openInAppBrowser', 'https://testnet.tonviewer.com/tx');

    it('keeps allowed actions in order, drops unavailable mint and clears on explicit empty list', async () => {
      const infoBanners = [browser, mint, store, explorer];
      mockCallBackendPost.mockResolvedValue({ cardsInfo: { gold: { all: 10, notMinted: 1, price: 1 } }, infoBanners });
      const { updates } = await pollAccount('0-mainnet', 'mnemonic', async (poll) => {
        mockCallBackendPost.mockResolvedValue({ cardsInfo: {}, infoBanners });
        await poll.config();
        mockCallBackendPost.mockResolvedValue({ infoBanners: [] });
        await poll.config();
      });

      expect(updates.map(({ homeBanners }) => homeBanners)).toEqual([
        [browser, mint, explorer], [browser, explorer], [],
      ]);
    });

    it('allows the countdown, then drops mint when the last tier sells out', async () => {
      const gold = { all: 10, notMinted: 0, price: 1 };
      mockCallBackendPost.mockResolvedValue({
        cardsInfo: { gold: { ...gold, startsAt: '2030-01-01T12:00:00Z' } }, infoBanners: [mint],
      });
      const { updates } = await pollAccount('0-mainnet', 'mnemonic', async (poll) => {
        mockCallBackendPost.mockResolvedValue({ cardsInfo: { gold }, infoBanners: [mint] });
        await poll.config();
      });

      expect(updates.map(({ homeBanners }) => homeBanners)).toEqual([[mint], []]);
    });

    it('accepts store only on Air and rejects supplied store URLs', async () => {
      mockIsAirApp = true;
      mockIsIosApp = true;
      try {
        mockCallBackendPost.mockResolvedValue({ infoBanners: [
          store, buildBanner('custom', 'openAppStore', 'https://tonviewer.com'),
        ] });
        expect((await pollAccount('0-mainnet')).banners.homeBanners).toEqual([store]);
      } finally {
        mockIsAirApp = false;
        mockIsIosApp = false;
      }
    });

    it('discards unexpected actions, untrusted targets and non-plain copy', async () => {
      const invalidUrls = [
        'http://tonviewer.com', 'https://tonviewer.com.invalid', 'https://test.tonscan.org',
        'https://mywallet.io', 'https://-a.mywallet.io', 'https://a..mywallet.io',
        'https://b.mywallet.io:443', 'https://a@tonviewer.com', 'https://tonviewer.com/path\\a',
        'https://tonviewer.com/hi there', 'https://tonviewer.com/я', 'https://tonviewer.com/' + 'a'.repeat(1024),
      ];
      mockCallBackendPost.mockResolvedValue({ infoBanners: [
        ...invalidUrls.map((url, index) => buildBanner(String(index), 'openInAppBrowser', url)),
        buildBanner('missing', 'openInAppBrowser'), buildBanner('unknown', 'openPayment'),
        { ...browser, id: 'invalid-prefix' },
        { ...browser, infoBanner: { ...browser.infoBanner, title: 'Hello %name%' } },
        { ...browser, infoBanner: { ...browser.infoBanner, description: '[link](https://example.org)' } },
        explorer,
      ] });
      expect((await pollAccount('0-mainnet')).banners.homeBanners).toEqual([explorer]);
    });
  });

  /* eslint-disable no-null/no-null */
  it('keeps only supported server banners alongside foreign staking banners', async () => {
    const serverBanner = {
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Server offer', description: 'Earn rewards',
        actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    };
    mockCallBackendPost.mockResolvedValue({ cardsInfo: {}, infoBanners: [
      serverBanner,
      { ...serverBanner, id: 'unknown-kind', kind: 'futureBanner' },
      { ...serverBanner, id: 'unknown-action', infoBanner: {
        ...serverBanner.infoBanner, actionButton: { title: 'Swap', onClickAction: 'openSwap' },
      } },
      { ...serverBanner, id: 'server-unstake', infoBanner: {
        ...serverBanner.infoBanner,
        actionButton: { title: 'Unstake', onClickAction: 'unstakeForeign', chain: 'ton', providerName: 'tonstakers' },
      } },
      null,
      { ...serverBanner, id: 'missing-info', infoBanner: null },
      { ...serverBanner, id: 'invalid-title', infoBanner: { ...serverBanner.infoBanner, title: 1 } },
      { ...serverBanner, id: 'invalid-description', infoBanner: { ...serverBanner.infoBanner, description: 1 } },
      { ...serverBanner, id: 'missing-action', infoBanner: { ...serverBanner.infoBanner, actionButton: null } },
      { ...serverBanner, id: 'invalid-action-title', infoBanner: {
        ...serverBanner.infoBanner, actionButton: { title: 1, onClickAction: 'openEarn' },
      } },
    ] });
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [{
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    }] }]);

    const { banners } = await pollAccount('0-mainnet');

    expect(banners.homeBanners).toEqual([
      expect.objectContaining({ id: 'foreign-staking:ton' }), serverBanner,
    ]);
    expect(banners.stakingBanners).toEqual([
      expect.objectContaining({ id: 'foreign-staking:ton:tonstakers' }),
    ]);
  });

  it.each([null, undefined, {}, 'invalid'])('treats non-array server banners (%p) as empty', async (infoBanners) => {
    const serverBanner = {
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Server offer', description: 'Earn rewards',
        actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    };
    mockCallBackendPost.mockResolvedValue({ cardsInfo: {}, infoBanners: [serverBanner] });

    const { banners, updates } = await pollAccount('0-mainnet', 'mnemonic', async (poll) => {
      mockCallBackendPost.mockResolvedValue({ cardsInfo: {}, infoBanners });
      await poll.config();
    });

    expect(updates[0].homeBanners).toEqual([serverBanner]);
    expect(banners.homeBanners).toEqual([]);
  });
  /* eslint-enable no-null/no-null */

  it('clears cached foreign banners when the first balance after reactivation is zero', async () => {
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [{
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    }] }]);
    const serverBanner = {
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Offer', description: 'Details', actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    };
    const { updates } = await pollAccount('0-mainnet', 'mnemonic', async (poll) => {
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('1-mainnet', {});
      await poll.config();
      await setActivePollingAccount('0-mainnet', {});
      mockCallBackendPost.mockResolvedValue({ infoBanners: [serverBanner] });
      await poll.config();
      const requestCount = mockForeign.mock.calls.length;
      mockSetupActivePolling.mock.lastCall![2]({
        type: 'updateBalances', accountId: '0-mainnet', chain: 'ton', balances: {},
      });
      expect(mockForeign).toHaveBeenCalledTimes(requestCount);
      await setActivePollingAccount('1-mainnet', {});
      await setActivePollingAccount('0-mainnet', {});
      await poll.config();
      mockSetupActivePolling.mock.lastCall![2]({
        type: 'updateBalances', accountId: '0-mainnet', chain: 'ton', balances: {},
      });
    });
    expect(updates.at(-3)).toMatchObject({
      accountId: '0-mainnet',
      stakingBanners: [expect.objectContaining({ id: 'foreign-staking:ton:tonstakers' })],
    });
    expect(updates.at(-3)?.homeBanners.map(({ id }) => id)).toEqual(['foreign-staking:ton', 'server-banner']);
    expect(updates.at(-2)).toMatchObject({ homeBanners: [serverBanner], stakingBanners: [] });
    expect(updates.at(-1)).toMatchObject({ homeBanners: [serverBanner], stakingBanners: [] });
  });

  it('reports banners only after both sources answer', async () => {
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [{
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    }] }]);
    mockCallBackendPost.mockResolvedValue({ infoBanners: [{
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Offer', description: 'Details', actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    }] });

    const { updates } = await pollAccount('0-mainnet');

    expect(updates.map(({ homeBanners }) => homeBanners.map(({ id }) => id))).toEqual([
      ['foreign-staking:ton', 'server-banner'],
    ]);
  });

  it('reports no banners while the foreign staking request fails', async () => {
    mockForeign.mockRejectedValue(new Error('Network error'));
    mockCallBackendPost.mockResolvedValue({ infoBanners: [{
      id: 'server-banner', kind: 'infoBanner',
      infoBanner: {
        title: 'Offer', description: 'Details', actionButton: { title: 'Earn', onClickAction: 'openEarn' },
      },
    }] });

    const { updates } = await pollAccount('0-mainnet');

    expect(updates).toEqual([]);
  });

  it('reports no banners while the account config request fails', async () => {
    mockForeign.mockResolvedValue([{ chain: 'ton', providers: [{
      name: 'tonstakers', amount: 500000000000n, amountNative: 12345678900000n, apy: 3,
      provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
    }] }]);
    mockCallBackendPost.mockRejectedValue(new Error('Network error'));

    const { updates } = await pollAccount('0-mainnet');

    expect(updates).toEqual([]);
  });

  it.each([
    ['0-testnet', 'mnemonic'], ['0-mainnet', 'view'],
  ] as const)('does not fetch foreign staking for %s %s accounts', async (accountId, type) => {
    const { banners } = await pollAccount(accountId, type);
    expect(banners.stakingBanners).toEqual([]);
    expect(mockForeign).not.toHaveBeenCalled();
  });

  describe('pending balance delivery', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      mockOnUpdate.mockClear();
      mockSetupActivePolling.mockClear();
      mockSetupInactivePolling.mockClear();
      const account: ApiAccountAny = {
        type: 'bip39',
        byChain: {
          ethereum: { address: '0xwallet', index: 0 },
          arbitrum: { address: '0xwallet', index: 0 },
        },
      };
      const accounts = { '0-mainnet': account, '1-mainnet': account };
      mockAccount.mockResolvedValue(account);
      mockAccounts.mockResolvedValue(accounts);
      const { initPolling, setActivePollingAccount } = await import('./polling');
      initPolling(mockOnUpdate);
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
    });

    afterEach(async () => {
      const { destroyPolling } = await import('./polling');
      await destroyPolling();
      clearPendingBalances('0-mainnet');
      clearPendingBalances('1-mainnet');
      clearPendingBalances('0-testnet');
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    it.each([
      { kind: 'active', accountId: '0-mainnet' },
      { kind: 'inactive', accountId: '1-mainnet' },
    ])('applies debits to cross-chain balances from $kind polling', ({ kind, accountId }) => {
      const setup = kind === 'active' ? mockSetupActivePolling : mockSetupInactivePolling;
      // The first chain poller is Ethereum; it may report Arbitrum assets from a cross-chain fetch.
      const emit = setup.mock.calls.find(([id]) => id === accountId)![2];
      const tokenId = chainUtils.getChainConfig('arbitrum').nativeToken.tokenId;
      const stale = { type: 'updateBalances', accountId, chain: 'arbitrum', balances: { [tokenId]: 1000n } } as const;
      emit(stale);
      const balancesBeforeTransfer = capturePendingTransferBalances(accountId, 'arbitrum', tokenId);
      registerPendingTransfer(
        accountId, 'arbitrum', { tokenId, amount: 200n, fee: 10n }, balancesBeforeTransfer, mockOnUpdate,
      );
      mockOnUpdate.mockClear();

      emit(stale);
      expect(mockOnUpdate).toHaveBeenLastCalledWith({ ...stale, balances: { [tokenId]: 790n } });
      expect(stale.balances).toEqual({ [tokenId]: 1000n });

      emit({ ...stale, balances: { [tokenId]: 900n } });
      expect(mockOnUpdate).toHaveBeenLastCalledWith({ ...stale, balances: { [tokenId]: 900n } });
    });

    it('preserves pending balances while an account switches to inactive polling and back', async () => {
      const accountId = '0-mainnet';
      const tokenId = chainUtils.getChainConfig('ethereum').nativeToken.tokenId;
      const stale = { type: 'updateBalances', accountId, chain: 'ethereum', balances: { [tokenId]: 1000n } } as const;
      const emitActive = mockSetupActivePolling.mock.calls.find(([id]) => id === accountId)![2];
      emitActive(stale);
      const balancesBeforeTransfer = capturePendingTransferBalances(accountId, 'ethereum', tokenId);
      registerPendingTransfer(
        accountId, 'ethereum', { tokenId, amount: 200n, fee: 10n }, balancesBeforeTransfer, mockOnUpdate,
      );
      const { setActivePollingAccount } = await import('./polling');
      mockSetupInactivePolling.mockClear();
      await setActivePollingAccount('1-mainnet', {});
      mockOnUpdate.mockClear();
      const emitInactive = mockSetupInactivePolling.mock.calls.find(([id]) => id === accountId)![2];
      emitInactive(stale);
      expect(mockOnUpdate).toHaveBeenLastCalledWith({ ...stale, balances: { [tokenId]: 790n } });

      mockSetupActivePolling.mockClear();
      await setActivePollingAccount(accountId, {});
      mockOnUpdate.mockClear();
      const emitReactivated = mockSetupActivePolling.mock.calls.find(([id]) => id === accountId)![2];
      emitReactivated(stale);
      expect(mockOnUpdate).toHaveBeenLastCalledWith({ ...stale, balances: { [tokenId]: 790n } });
    });

    it.each(['account', 'network', 'all'] as const)('clears pending balances during %s removal', async (scope) => {
      const accountId = '1-mainnet';
      const tokenId = chainUtils.getChainConfig('ethereum').nativeToken.tokenId;
      const emit = mockSetupInactivePolling.mock.calls.find(([id]) => id === accountId)![2];
      emit({ type: 'updateBalances', accountId, chain: 'ethereum', balances: { [tokenId]: 1000n } });
      const balancesBeforeTransfer = capturePendingTransferBalances(accountId, 'ethereum', tokenId);
      registerPendingTransfer(
        accountId, 'ethereum', { tokenId, amount: 200n, fee: 10n }, balancesBeforeTransfer, mockOnUpdate,
      );
      const otherNetworkUpdate = {
        type: 'updateBalances', accountId: '0-testnet', chain: 'ethereum', balances: { [tokenId]: 1000n },
      } as const;
      applyPendingBalances(otherNetworkUpdate);
      const otherNetworkBalances = capturePendingTransferBalances('0-testnet', 'ethereum', tokenId);
      const {
        removePollingAccount, removeNetworkPollingAccounts, removeAllPollingAccounts,
      } = await import('./polling');
      if (scope === 'account') await removePollingAccount(accountId);
      else if (scope === 'network') await removeNetworkPollingAccounts('mainnet');
      else await removeAllPollingAccounts();
      mockOnUpdate.mockClear();

      await jest.advanceTimersByTimeAsync(15 * MINUTE);
      registerPendingTransfer(
        accountId, 'ethereum', { tokenId, amount: 200n, fee: 10n }, balancesBeforeTransfer, mockOnUpdate,
      );
      expect(mockOnUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'updateBalances' }));

      registerPendingTransfer(
        '0-testnet', 'ethereum', { tokenId, amount: 200n, fee: 10n }, otherNetworkBalances, mockOnUpdate,
      );
      if (scope === 'all') {
        expect(mockOnUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'updateBalances' }));
      } else {
        expect(mockOnUpdate).toHaveBeenLastCalledWith({ ...otherNetworkUpdate, balances: { [tokenId]: 790n } });
      }
    });
  });

  describe('idle account polling', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      setIsAppFocused(true);
      mockUseRealPollingLoop = true;
      mockAccount.mockResolvedValue({ type: 'ton', byChain: { ton: { address: 'wallet-address' } } });
      mockOnUpdate.mockClear();
      const { initPolling } = await import('./polling');
      initPolling(mockOnUpdate);
      mockNoExtraFeatures = false;
    });

    afterEach(async () => {
      const { destroyPolling } = await import('./polling');
      await destroyPolling();
      mockUseRealPollingLoop = false;
      jest.clearAllTimers();
      setIsAppFocused(true);
      jest.useRealTimers();
    });

    it('sends account config the type and chain addresses and none of the stored secrets', async () => {
      mockAccount.mockResolvedValue({
        type: 'bip39',
        mnemonicEncrypted: 'legacy-ciphertext',
        byChain: {
          ton: { address: 'UQ-ton', publicKey: 'pk', authToken: 'bearer' },
          ethereum: { address: '0xeth' },
        },
      });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);

      const [, body] = mockCallBackendPost.mock.calls.find(([path]) => path === '/account-config')!;
      const { langCode, ...rest } = body;
      expect(Object.keys(body).sort()).toEqual([
        'byChain', 'langCode', 'supportsGramCardMint', 'supportsHomeBanners', 'type',
      ]);
      expect(rest).toStrictEqual({
        supportsGramCardMint: true,
        supportsHomeBanners: true,
        type: 'bip39',
        byChain: { ton: { address: 'UQ-ton' }, ethereum: { address: '0xeth' } },
      });
    });

    it.each([
      { isFocused: true, period: 5 * MINUTE },
      { isFocused: false, period: 10 * MINUTE },
    ])('polls account config every $period ms with focus=$isFocused and stops on destroy', async ({
      isFocused, period,
    }) => {
      setIsAppFocused(isFocused);
      const { destroyPolling, setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(period - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(period);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(3);

      await setActivePollingAccount('1-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(4);
      await jest.advanceTimersByTimeAsync(period);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(5);

      await destroyPolling();
      await jest.advanceTimersByTimeAsync(2 * period);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(5);
    });

    it('polls a focused app at the interval the account config sets, and at its own pace without it', async () => {
      mockCallBackendPost.mockResolvedValue({ accountConfigPollIntervalMs: MINUTE });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);
      mockCallBackendPost.mockResolvedValue({});
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);

      await jest.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(3);
    });

    it('switches from idle polling to the 30-second mint cadence and keeps it through a failed poll', async () => {
      const { pollAccountConfig, setActivePollingAccount } = await import('./polling');
      mockCallBackendPost.mockResolvedValueOnce({});
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(1);
      const countdown = {
        cardsInfo: { gold: { all: 10, notMinted: 0, price: 2, startsAt: '2027-01-15T08:00:00Z' } },
        accountConfigPollIntervalMs: 30_000,
      };
      mockCallBackendPost.mockResolvedValueOnce(countdown);
      pollAccountConfig();
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      mockCallBackendPost.mockRejectedValueOnce(new Error('Offline'));
      await jest.advanceTimersByTimeAsync(29_998);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(2);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(3);

      const gold = { all: 10, notMinted: 1, price: 2, paymentTokenId: 'ton:native' };
      mockCallBackendPost.mockResolvedValue({ ...countdown, cardsInfo: { gold } });
      await jest.advanceTimersByTimeAsync(30_000);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(4);
      expect(mockOnUpdate).toHaveBeenCalledWith({
        type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: { cardsInfo: { gold } },
      });

      setIsAppFocused(false);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(4);
      setIsAppFocused(true);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(5);
    });

    it('keeps an unfocused app at 10 minutes whatever interval the account config sets', async () => {
      setIsAppFocused(false);
      mockCallBackendPost.mockResolvedValue({ accountConfigPollIntervalMs: MINUTE });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);

      await jest.advanceTimersByTimeAsync(10 * MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
    });

    it.each([
      { value: 14_999 },
      { value: 5 * MINUTE + 1 },
      { value: 60_000.5 },
      { value: '60000' },
      { value: NaN },
    ])('polls every 5 minutes when the account config sets the interval to $value', async ({ value }) => {
      mockCallBackendPost.mockResolvedValue({ accountConfigPollIntervalMs: value });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);

      await jest.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
    });

    it('returns to its own pace after a failed poll', async () => {
      mockCallBackendPost.mockResolvedValue({ accountConfigPollIntervalMs: MINUTE });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);

      mockCallBackendPost.mockRejectedValue(new Error('Offline'));
      await jest.advanceTimersByTimeAsync(MINUTE);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);

      await jest.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(3);
    });

    it('leaves the interval out of the account config update', async () => {
      mockCallBackendPost.mockResolvedValue({ isMfaEnabled: true, accountConfigPollIntervalMs: MINUTE });
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);

      expect(mockOnUpdate).toHaveBeenCalledWith({
        type: 'updateAccountConfig',
        accountId: '0-mainnet',
        accountConfig: { isMfaEnabled: true },
      });
    });

    describe('card mint waves', () => {
      const tier = {
        all: 100, notMinted: 2, price: 19.99, tokenAddress: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
      };
      const wave = {
        cardsInfo: { gold: tier },
        accountConfigPollIntervalMs: 15_000,
        cardMintWave: { current: 1, total: 3, mintId: 7, remaining: 2 },
      };
      const payment = {
        accountId: '0-mainnet',
        mintCardType: 'gold',
        toAddress: 'EQBpst3ZWJ9Dqq5gE2YH-yPsFK_BqMOmgi7Z_qK6v7WbrPWv',
        tokenAddress: tier.tokenAddress,
        amount: 19_990_000n,
        payload: { type: 'comment', text: 'Mint card' },
      } as const;

      beforeEach(async () => {
        mockSubmitTransfer.mockClear();
        mockCallBackendPost.mockResolvedValue(wave);
        const { setActivePollingAccount } = await import('./polling');
        await setActivePollingAccount('0-mainnet', {});
        await jest.advanceTimersByTimeAsync(1);
      });

      it('keeps polling through a temporary zero, an offline poll and a short background stay', async () => {
        mockCallBackendPost.mockResolvedValueOnce({
          ...wave, cardsInfo: { gold: { ...tier, notMinted: 0 } }, cardMintWave: { ...wave.cardMintWave, remaining: 0 },
        });
        await jest.advanceTimersByTimeAsync(15_000);
        expect(mockOnUpdate).toHaveBeenCalledWith({
          type: 'updateAccountConfig', accountId: '0-mainnet',
          accountConfig: expect.objectContaining({
            cardsInfo: { gold: { ...tier, notMinted: 0, isAwaitingWave: true } },
          }),
        });

        mockCallBackendPost.mockRejectedValueOnce(new Error('Offline'));
        await jest.advanceTimersByTimeAsync(30_000);
        expect(mockCallBackendPost).toHaveBeenCalledTimes(4);

        setIsAppFocused(false);
        mockCallBackendPost.mockResolvedValue({
          ...wave, cardsInfo: { gold: { ...tier, notMinted: 0 } },
          cardMintWave: { ...wave.cardMintWave, current: 3, remaining: 0 },
          accountConfigPollIntervalMs: undefined,
        });
        setIsAppFocused(true);
        await jest.advanceTimersByTimeAsync(1);
        expect(mockCallBackendPost).toHaveBeenCalledTimes(5);
        expect(mockOnUpdate).toHaveBeenCalledWith({
          type: 'updateAccountConfig', accountId: '0-mainnet',
          accountConfig: expect.objectContaining({ cardsInfo: { gold: { ...tier, notMinted: 0 } } }),
        });
      });

      it('submits a USD₮ gasless mint only while the backend still allows it', async () => {
        const { submitTransfer } = await import('./transfer');
        const gasless = { ...payment, isGasless: true, dieselAmount: 30_000n, noFeeCheck: true };
        mockCallBackendPost.mockResolvedValue({ ...wave, isMintGaslessEnabled: false });
        await expect(submitTransfer('ton', gasless)).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
        mockCallBackendPost.mockResolvedValue({ ...wave, isMintGaslessEnabled: true });
        const submission = submitTransfer('ton', gasless);
        await jest.advanceTimersByTimeAsync(1);
        await expect(submission).resolves.toEqual({ error: 'chain-reached' });
        expect(mockSubmitTransfer).toHaveBeenCalledWith(expect.objectContaining({
          tokenAddress: tier.tokenAddress, amount: payment.amount, dieselAmount: 30_000n,
        }));
      });

      it.each([
        ['repriced', { ...tier, price: 29.99 }],
        ['sold out', { ...tier, notMinted: 0 }],
        ['switched token', { ...tier, tokenAddress: 'unknown' }],
        ['missing', undefined],
      ])('does not sign a %s tier even while another tier matches the amount', async (_, gold) => {
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold, silver: tier } });
        await expect(submitTransfer('ton', payment)).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('requires a successful refresh for the paying account', async () => {
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockRejectedValueOnce(new Error('Offline'));
        await expect(submitTransfer('ton', payment)).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        await expect(submitTransfer('ton', { ...payment, accountId: '1-mainnet' }))
          .resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('rejects a late successful check after an account switch', async () => {
        const { setActivePollingAccount } = await import('./polling');
        const { submitTransfer } = await import('./transfer');
        const response = new Deferred<typeof wave>();
        mockCallBackendPost.mockReturnValueOnce(response.promise);
        const submission = submitTransfer('ton', payment);
        await jest.advanceTimersByTimeAsync(1);

        await setActivePollingAccount('1-mainnet', {});
        response.resolve(wave);
        await jest.advanceTimersByTimeAsync(1);
        await expect(submission).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('coalesces repeated mint screen refreshes while a request is in flight', async () => {
        const { pollAccountConfig } = await import('./polling');
        const pending = new Deferred<typeof wave>();
        mockCallBackendPost.mockReturnValueOnce(pending.promise);
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(3000);
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(3000);
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(3000);
        expect(mockCallBackendPost).toHaveBeenCalledTimes(2);

        pending.resolve(wave);
        await jest.advanceTimersByTimeAsync(10);
        expect(mockCallBackendPost).toHaveBeenCalledTimes(3);
      });

      it('checks again after a poll that began before confirmation', async () => {
        const { pollAccountConfig } = await import('./polling');
        const { submitTransfer } = await import('./transfer');
        const oldResponse = new Deferred<typeof wave>();
        mockCallBackendPost.mockReturnValueOnce(oldResponse.promise);
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(1);
        const submission = submitTransfer('ton', payment);
        await jest.advanceTimersByTimeAsync(1);

        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold: { ...tier, price: 29.99 } } });
        oldResponse.resolve(wave);
        await jest.advanceTimersByTimeAsync(10);
        await expect(submission).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      const gramTier = { all: 100, notMinted: 2, price: 1.234567891, paymentTokenId: 'ton:native' };
      const gramPayment = {
        accountId: payment.accountId,
        mintCardType: payment.mintCardType,
        toAddress: payment.toAddress,
        amount: 1_234_567_891n,
        payload: payment.payload,
      };

      it('disables GRAM offers on testnet and rejects one even if the backend returns it', async () => {
        const { setActivePollingAccount } = await import('./polling');
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold: gramTier } });
        await setActivePollingAccount('0-testnet', {});
        await jest.advanceTimersByTimeAsync(1);
        await expect(submitTransfer('ton', { ...gramPayment, accountId: '0-testnet' }))
          .resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
        expect(mockCallBackendPost).toHaveBeenLastCalledWith('/account-config', expect.objectContaining({
          supportsGramCardMint: false,
        }));
      });

      it('keeps paying testnet USD₮ by its testnet master', async () => {
        const { setActivePollingAccount } = await import('./polling');
        const { submitTransfer } = await import('./transfer');
        const gold = { ...tier, tokenAddress: 'EQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPnc4' };
        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold } });
        await setActivePollingAccount('0-testnet', {});
        await jest.advanceTimersByTimeAsync(1);
        const tokenAddress = 'kQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPsyy';
        await expect(submitTransfer('ton', { ...payment, accountId: '0-testnet', tokenAddress }))
          .resolves.toEqual({ error: 'chain-reached' });
        expect(mockSubmitTransfer).toHaveBeenCalledWith(expect.objectContaining({ tokenAddress, amount: 19_990_000n }));
      });

      it('sends a fresh GRAM quote exactly, even if the balance drops to the price', async () => {
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold: gramTier } });
        await expect(submitTransfer('ton', gramPayment)).resolves.toEqual({ error: 'chain-reached' });
        expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
        expect(mockSubmitTransfer.mock.calls[0][0]).toStrictEqual({
          accountId: '0-mainnet', toAddress: payment.toAddress, amount: 1_234_567_891n,
          payload: payment.payload, isAmountExact: true,
        });
      });

      it.each([
        { amount: 1_234_567_890n },
        { tokenAddress: tier.tokenAddress },
        { tokenAddress: 'native' },
        { tokenAddress: '' },
        { toAddress: 'elsewhere' },
        { payload: { ...payment.payload, text: 'other' } },
        { payload: { ...payment.payload, shouldEncrypt: true } },
        { isGasless: true },
        { noFeeCheck: true },
        { fee: 0n },
        { stateInit: 'extra' },
      ])('refuses changed GRAM payment details %# before signing', async (changes) => {
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockResolvedValue({ ...wave, cardsInfo: { gold: gramTier } });
        await expect(submitTransfer('ton', { ...gramPayment, ...changes }))
          .resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('refuses another native chain', async () => {
        const { submitTransfer } = await import('./transfer');
        mockCallBackendPost.mockResolvedValueOnce({ ...wave, cardsInfo: { gold: gramTier } });
        await expect(submitTransfer('ethereum', gramPayment)).resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('refuses a switch to USD₮ with the same base amount', async () => {
        const { submitTransfer } = await import('./transfer');
        await expect(submitTransfer('ton', { ...gramPayment, amount: 19_990_000n }))
          .resolves.toEqual({ error: 'MintCardQuoteExpired' });
        expect(mockSubmitTransfer).not.toHaveBeenCalled();
      });

      it('sends an unchanged confirmed amount after a fresh check', async () => {
        const { submitTransfer } = await import('./transfer');
        await expect(submitTransfer('ton', payment)).resolves.toEqual({ error: 'chain-reached' });
        expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
        expect(mockSubmitTransfer).toHaveBeenCalledWith(expect.objectContaining({ amount: 19_990_000n }));
      });
    });

    describe('at a mint start', () => {
      const MINT_START = Date.parse('2027-01-15T08:00:00Z');
      const SOLD_OUT_TIER = { all: 100, notMinted: 0, price: 5, startsAt: '2027-01-15T08:00:00Z' };
      const CLOSED_CONFIG = { cardsInfo: { silver: SOLD_OUT_TIER, gold: { ...SOLD_OUT_TIER, notMinted: 3 } } };
      const OPEN_CONFIG = { cardsInfo: { silver: { ...SOLD_OUT_TIER, notMinted: 100 } } };
      let random: jest.SpyInstance;

      beforeEach(() => {
        jest.setSystemTime(MINT_START);
        // A random draw of 0.5 waits half the window, and keeps each retry delay at its base value
        random = jest.spyOn(Math, 'random').mockReturnValue(0.5);
      });

      afterEach(async () => {
        // Lets the polls a test leaves running see the polling stop and end, before the timers are cleared
        const { destroyPolling } = await import('./polling');
        await destroyPolling();
        await jest.advanceTimersByTimeAsync(2 * MINUTE);
        random.mockRestore();
      });

      function countAccountConfigPolls() {
        return mockCallBackendPost.mock.calls.filter(([path]) => path === '/account-config').length;
      }

      async function activateAccount(accountConfig: object = CLOSED_CONFIG) {
        mockCallBackendPost.mockResolvedValue(accountConfig);
        const { setActivePollingAccount } = await import('./polling');
        await setActivePollingAccount('0-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(1);
      }

      /** Advances to just before `ms` from now, checks no poll came yet, then advances to it */
      async function expectPollAfter(ms: number, polls: number) {
        await jest.advanceTimersByTimeAsync(ms - 1);
        expect(countAccountConfigPolls()).toBe(polls - 1);
        await jest.advanceTimersByTimeAsync(1);
        expect(countAccountConfigPolls()).toBe(polls);
      }

      it('polls once after a random part of 15 seconds and stops when the sale is open', async () => {
        await activateAccount();
        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await polled;
        expect(mockCallBackendPost).toHaveBeenLastCalledWith('/account-config', expect.anything());

        // Less than the five-minute scheduled poll
        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(2);
      });

      it('takes the window from the account config and keeps it from the apps', async () => {
        await activateAccount({ ...OPEN_CONFIG, mintStartPollJitterMs: 4000 });
        expect(mockOnUpdate).toHaveBeenCalledWith({
          type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: OPEN_CONFIG,
        });
        const { pollAccountConfigAtMintStart } = await import('./polling');

        void pollAccountConfigAtMintStart();
        await expectPollAfter(2000, 2);
      });

      it('keeps the window of the next account from a response that comes after the account changed', async () => {
        await activateAccount({ ...OPEN_CONFIG, mintStartPollJitterMs: 4000 });
        const previousRequest = new Deferred<object>();
        mockCallBackendPost.mockReturnValueOnce(previousRequest.promise);
        const { pollAccountConfig, pollAccountConfigAtMintStart, setActivePollingAccount } = await import('./polling');
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(2);

        mockCallBackendPost.mockResolvedValue({ ...OPEN_CONFIG, mintStartPollJitterMs: 6000 });
        await setActivePollingAccount('1-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(3);
        previousRequest.resolve({ ...OPEN_CONFIG, mintStartPollJitterMs: 0 });
        await jest.advanceTimersByTimeAsync(0);

        void pollAccountConfigAtMintStart();
        await expectPollAfter(3000, 4);
      });

      it('takes 15 seconds for the next account until its account config comes', async () => {
        await activateAccount({ ...OPEN_CONFIG, mintStartPollJitterMs: 4000 });
        mockCallBackendPost.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(OPEN_CONFIG);
        const { pollAccountConfigAtMintStart, setActivePollingAccount } = await import('./polling');
        await setActivePollingAccount('1-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(2);

        void pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 3);
      });

      it.each([
        { value: undefined },
        { value: -1 },
        { value: 60_001 },
        { value: 1.5 },
        { value: '4000' },
        { value: Infinity },
      ])('falls back to 15 seconds when the account config sets $value', async ({ value }) => {
        await activateAccount({ ...OPEN_CONFIG, mintStartPollJitterMs: 4000 });
        mockCallBackendPost.mockResolvedValue({ ...OPEN_CONFIG, mintStartPollJitterMs: value });
        const { pollAccountConfig, pollAccountConfigAtMintStart } = await import('./polling');
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(2);

        void pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 3);
      });

      it('polls again after a failed request with a growing delay', async () => {
        await activateAccount();
        const error = new Error('Offline');
        mockCallBackendPost
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(error)
          .mockResolvedValue(OPEN_CONFIG);
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await expectPollAfter(9500, 3);
        await expectPollAfter(11_500, 4);
        await expectPollAfter(15_500, 5);
        await polled;

        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(5);
      });

      it('spreads a retry delay over half to one and a half of its base value plus a part of the window', async () => {
        await activateAccount();
        // The jitter, then for each retry the factor of its base delay and the part of the window
        random.mockReturnValueOnce(0.5).mockReturnValueOnce(0).mockReturnValueOnce(0.2)
          .mockReturnValueOnce(0.99)
          .mockReturnValueOnce(0);
        const { pollAccountConfigAtMintStart } = await import('./polling');

        void pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        // 2 s × 0.5 + 15 s × 0.2
        await expectPollAfter(4000, 3);
        // 4 s × 1.49 + 15 s × 0
        await expectPollAfter(5960, 4);
      });

      it('polls again while a tier still counts down at zero, and stops once it is open', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await expectPollAfter(9500, 3);
        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        await expectPollAfter(11_500, 4);
        await polled;

        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(4);
      });

      it('stops when the next start of a sold-out tier is still ahead', async () => {
        await activateAccount();
        mockCallBackendPost.mockResolvedValue({
          cardsInfo: { silver: { ...SOLD_OUT_TIER, startsAt: '2027-01-22T08:00:00Z' } },
        });
        const { pollAccountConfigAtMintStart } = await import('./polling');

        void pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(2);
      });

      it('gives up after six polls and leaves the rest to the scheduled poll', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await expectPollAfter(9500, 3);
        await expectPollAfter(11_500, 4);
        await expectPollAfter(15_500, 5);
        await expectPollAfter(23_500, 6);
        await expectPollAfter(39_500, 7);
        await polled;

        // A seventh poll would come after 71.5 seconds, the scheduled one five minutes after the last poll
        await jest.advanceTimersByTimeAsync(5 * MINUTE - 1);
        expect(countAccountConfigPolls()).toBe(7);
        await jest.advanceTimersByTimeAsync(1);
        expect(countAccountConfigPolls()).toBe(8);
      });

      it('runs one set of polls at a time and starts anew after it ends', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await jest.advanceTimersByTimeAsync(1000);
        expect(pollAccountConfigAtMintStart()).toBe(polled);
        await expectPollAfter(6500, 2);
        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        expect(pollAccountConfigAtMintStart()).toBe(polled);
        await expectPollAfter(9500, 3);
        await polled;
        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(3);

        void pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 4);
      });

      it('stops when the active account changes', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart, setActivePollingAccount } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await setActivePollingAccount('1-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(3);

        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        await polled;
        expect(countAccountConfigPolls()).toBe(3);
      });

      it('ends when the active account changes while its request is in flight', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart, setActivePollingAccount } = await import('./polling');
        mockCallBackendPost.mockReturnValueOnce(new Promise(() => undefined));

        let isDone = false;
        void pollAccountConfigAtMintStart().then(() => {
          isDone = true;
        });
        await expectPollAfter(7500, 2);
        await setActivePollingAccount('1-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);

        expect(isDone).toBe(true);
      });

      it('starts anew for the next account while the polls for the previous one wait', async () => {
        await activateAccount();
        const { pollAccountConfigAtMintStart, setActivePollingAccount } = await import('./polling');

        const previous = pollAccountConfigAtMintStart();
        let isPreviousDone = false;
        void previous.then(() => {
          isPreviousDone = true;
        });
        await jest.advanceTimersByTimeAsync(1000);
        await setActivePollingAccount('1-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(2);

        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        const next = pollAccountConfigAtMintStart();
        expect(next).not.toBe(previous);
        // The polls for the previous account ended with its polling, without waiting out their delay
        expect(isPreviousDone).toBe(true);
        await expectPollAfter(7500, 3);
        await next;
      });

      it('takes the result of a poll that starts after it, not of the one in flight', async () => {
        await activateAccount();
        const request = new Deferred<object>();
        mockCallBackendPost.mockReturnValueOnce(request.promise);
        random.mockReturnValue(0);
        const { pollAccountConfig, pollAccountConfigAtMintStart } = await import('./polling');
        pollAccountConfig();
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(2);

        const polled = pollAccountConfigAtMintStart();
        await jest.advanceTimersByTimeAsync(0);
        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        request.resolve(CLOSED_CONFIG);
        await jest.advanceTimersByTimeAsync(0);
        expect(countAccountConfigPolls()).toBe(3);
        await polled;

        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(3);
      });

      it.each([
        // eslint-disable-next-line no-null/no-null -- a JSON response can hold it
        { cardsInfo: { silver: null, gold: SOLD_OUT_TIER } },
        { cardsInfo: { silver: 'sold out', gold: SOLD_OUT_TIER } },
      ])('skips a tier that is not an object and still sees the others', async ({ cardsInfo }) => {
        await activateAccount();
        mockCallBackendPost.mockResolvedValue({ cardsInfo });
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        mockCallBackendPost.mockResolvedValue(OPEN_CONFIG);
        await expectPollAfter(9500, 3);
        await polled;
      });

      it('ends when the account config holds no tiers object', async () => {
        await activateAccount();
        // eslint-disable-next-line no-null/no-null -- a JSON response can hold it
        mockCallBackendPost.mockResolvedValue({ cardsInfo: null });
        const { pollAccountConfigAtMintStart } = await import('./polling');

        const polled = pollAccountConfigAtMintStart();
        await expectPollAfter(7500, 2);
        await polled;
        await jest.advanceTimersByTimeAsync(4 * MINUTE);
        expect(countAccountConfigPolls()).toBe(2);
      });

      it('ends when the polling stops before the poll it waits for starts', async () => {
        const request = new Deferred<object>();
        mockCallBackendPost.mockReturnValueOnce(request.promise);
        await activateAccount();
        random.mockReturnValue(0);
        const { destroyPolling, pollAccountConfigAtMintStart } = await import('./polling');

        // The poll waits for the one in flight, which ends after the polling has stopped
        const polled = pollAccountConfigAtMintStart();
        await jest.advanceTimersByTimeAsync(0);
        await destroyPolling();
        request.resolve(CLOSED_CONFIG);

        await jest.advanceTimersByTimeAsync(10 * MINUTE);
        await polled;
        expect(countAccountConfigPolls()).toBe(1);
      });
    });

    it.each(['omission', 'wrong owner', 'invalid list', 'expired', 'offline', 'deactivation'] as const)(
      'withdraws test card returns on %s without dropping mint data', async (reason) => {
        const { setActivePollingAccount } = await import('./polling');
        const ownerAddress = 'UQABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAZAm';
        const nftAddresses = ['EQACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAsoi'];
        const testCardReturns = { ownerAddress, nftAddresses, expiresAt: Date.now() + 10 * MINUTE };
        mockAccount.mockResolvedValue({ type: 'ton', byChain: { ton: { address: ownerAddress } } });
        mockCallBackendPost.mockResolvedValueOnce({ cardsInfo: {}, testCardReturns });
        await setActivePollingAccount('0-mainnet', {});
        await jest.advanceTimersByTimeAsync(0);
        expect(mockOnUpdate).toHaveBeenCalledWith({
          type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: { cardsInfo: {}, testCardReturns },
        });
        mockOnUpdate.mockClear();

        if (reason === 'deactivation') {
          await setActivePollingAccount(undefined, {});
        } else if (reason === 'offline') {
          mockCallBackendPost.mockRejectedValueOnce(new Error('Offline'));
        } else if (reason !== 'omission') {
          const invalid = {
            'wrong owner': { ownerAddress: 'other' },
            'invalid list': { nftAddresses: [nftAddresses[0], 10] },
            expired: { expiresAt: Date.now() + 5 * MINUTE },
          }[reason];
          mockCallBackendPost.mockResolvedValueOnce({
            cardsInfo: {}, testCardReturns: { ...testCardReturns, ...invalid },
          });
        }
        await jest.advanceTimersByTimeAsync(5 * MINUTE);
        expect(mockOnUpdate).toHaveBeenCalledWith({
          type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: { cardsInfo: {} },
        });
      },
    );

    it('keeps account config on failure and recovers at the next five-minute poll', async () => {
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount('0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      expect(mockOnUpdate).toHaveBeenCalledWith({
        type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: { cardsInfo: {} },
      });
      mockOnUpdate.mockClear();
      const error = new Error('Offline');
      mockCallBackendPost.mockRejectedValueOnce(error);

      await jest.advanceTimersByTimeAsync(5 * MINUTE);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      expect(logDebugError).toHaveBeenCalledWith('setupBackendAccountPolling', error);
      expect(mockOnUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'updateAccountConfig' }));
      expect(mockOnUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'updateAccountBanners' }));

      mockCallBackendPost.mockResolvedValue({ cardsInfo: {}, isMfaEnabled: true });
      await jest.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(3);
      expect(mockOnUpdate).toHaveBeenCalledWith({
        type: 'updateAccountConfig', accountId: '0-mainnet', accountConfig: { cardsInfo: {}, isMfaEnabled: true },
      });
    });

    it.each([
      { type: 'view', isActive: true },
      { type: 'view', isActive: false },
      { type: 'ton', isActive: true },
      { type: 'ton', isActive: false },
    ] as const)('polls MFA only for signing accounts: type=$type active=$isActive', async ({ type, isActive }) => {
      const accounts: Record<string, ApiAccountAny> = {
        '0-mainnet': { type, byChain: { ton: { address: 'wallet-address', index: 0 } } },
        '1-mainnet': { type: 'view', byChain: { ton: { address: 'other-wallet-address', index: 0 } } },
      };
      mockAccount.mockImplementation((accountId: string) => Promise.resolve(accounts[accountId]));
      mockAccounts.mockResolvedValue(accounts);
      const { destroyPolling, setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount(isActive ? '0-mainnet' : '1-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      const isSigning = type !== 'view';
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 1 : 0);

      await jest.advanceTimersByTimeAsync(MINUTE - 1);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 1 : 0);
      const error = new Error('Offline');
      if (isSigning) mockRefreshMfaStateAndNotify.mockRejectedValueOnce(error);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 2 : 0);
      if (isSigning) expect(logDebugError).toHaveBeenCalledWith('setupMfaPolling', error);
      await jest.advanceTimersByTimeAsync(MINUTE);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 3 : 0);

      await setActivePollingAccount(isActive ? '1-mainnet' : '0-mainnet', {});
      await jest.advanceTimersByTimeAsync(0);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 4 : 0);
      await jest.advanceTimersByTimeAsync(MINUTE);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 5 : 0);
      expect(mockRefreshMfaStateAndNotify.mock.calls.every(([accountId]) => accountId === '0-mainnet')).toBe(true);

      await destroyPolling();
      await jest.advanceTimersByTimeAsync(10 * MINUTE);
      expect(mockRefreshMfaStateAndNotify).toHaveBeenCalledTimes(isSigning ? 5 : 0);
    });
  });

  describe('foreign staking balance refresh', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      setIsAppFocused(true);
      mockUseRealPollingLoop = true;
      mockAccount.mockResolvedValue({ type: 'mnemonic', byChain: { ton: { address: 'wallet-address' } } });
      mockForeign.mockImplementation(jest.requireActual('./staking').fetchStakingForeign);
      mockOnUpdate.mockClear();
      const { initPolling } = await import('./polling');
      initPolling(mockOnUpdate);
      mockNoExtraFeatures = false;
    });

    afterEach(async () => {
      const { destroyPolling } = await import('./polling');
      await destroyPolling();
      mockUseRealPollingLoop = false;
      jest.clearAllTimers();
      jest.restoreAllMocks();
      setIsAppFocused(true);
      jest.useRealTimers();
    });

    it('skips unknown and zero balances for initial, periodic and explicit polls', async () => {
      await activate();
      expect(chainUtils.getChainConfig('ton').foreignStakingTokenAddresses).toEqual([TONSTAKERS_JETTON]);
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      const { pollForeignStakingPromotion } = await import('./polling');
      expectForeignPolls(0);

      pollForeignStakingPromotion();
      await jest.advanceTimersByTimeAsync(30 * MINUTE);
      expectForeignPolls(0);

      emitBalances({ [tokenId]: 0n });
      pollForeignStakingPromotion();
      await jest.advanceTimersByTimeAsync(30 * MINUTE);
      expectForeignPolls(0);

      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);
    });

    it('fetches on the first positive balance and non-zero changes, then clears locally at zero', async () => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      const position = [{ chain: 'ton', providers: [{
        name: 'tonstakers', amount: '1', amountNative: '1', apy: 3,
        provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
      }] }];
      mockCallBackendGet.mockResolvedValueOnce(position);
      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);
      expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
        type: 'updateAccountBanners', stakingBanners: [expect.objectContaining({ kind: 'foreignStaking' })],
      }));

      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);

      const pending = new Deferred<typeof position>();
      mockCallBackendGet.mockReturnValueOnce(pending.promise);
      emitBalances({ [tokenId]: 2n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);

      mockOnUpdate.mockClear();
      emitBalances({});
      expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
        type: 'updateAccountBanners', homeBanners: [], stakingBanners: [],
      }));
      pending.resolve(position);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);
      expect(mockOnUpdate.mock.calls.filter(([update]) => update.type === 'updateAccountBanners')).toHaveLength(1);
    });

    it('ignores unchanged amounts, unrelated tokens and other accounts', async () => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 10n });
      emitBalances({ [tokenId]: 10n, [TONCOIN.tokenId]: 1n, 'ton-other': 100n });
      emitBalances({ [tokenId]: 20n }, '1-mainnet');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);

      emitBalances({ [tokenId]: 10n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);
    });

    it('ignores chains without declared foreign staking tokens', async () => {
      await activate();
      expect(chainUtils.getChainConfig('tron').foreignStakingTokenAddresses).toBeUndefined();
      emitBalances({ [TRC20_USDT_MAINNET.tokenId]: 1n }, '0-mainnet', 'tron');
      emitBalances({ [TRC20_USDT_MAINNET.tokenId]: 2n }, '0-mainnet', 'tron');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(0);
    });

    it('keeps foreign staking banners while any declared chain balance is positive', async () => {
      await activate();
      const getChainConfig = chainUtils.getChainConfig;
      const tronConfig = {
        ...getChainConfig('tron'),
        foreignStakingTokenAddresses: [TRC20_USDT_MAINNET.tokenAddress],
      };
      jest.spyOn(chainUtils, 'getChainConfig').mockImplementation((chain) => (
        chain === 'tron' ? tronConfig : getChainConfig(chain)
      ));
      const tonTokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      const tronTokenId = buildTokenId('tron', TRC20_USDT_MAINNET.tokenAddress);
      const position = [{ chain: 'ton', providers: [{
        name: 'tonstakers', amount: '1', amountNative: '1', apy: 3,
        provider: 'ts', unstake: { builder: 'ts', tokenAddress: TONSTAKERS_JETTON, ownerAddress: 'wallet-address' },
      }] }];
      const callBackendGet = mockCallBackendGet.getMockImplementation()!;
      mockCallBackendGet.mockImplementation((path: string, ...args: unknown[]) => (
        path === '/staking/foreign' ? Promise.resolve(position) : callBackendGet(path, ...args)
      ));

      emitBalances({ [tonTokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);
      expect(mockOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
        type: 'updateAccountBanners', stakingBanners: [expect.objectContaining({ kind: 'foreignStaking' })],
      }));

      emitBalances({ [tronTokenId]: 2n }, '0-mainnet', 'tron');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);

      emitBalances({ [tronTokenId]: 3n }, '0-mainnet', 'tron');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(3);

      emitBalances({ [tonTokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(3);

      mockOnUpdate.mockClear();
      const pending = new Deferred<typeof position>();
      mockCallBackendGet.mockReturnValueOnce(pending.promise);
      emitBalances({ [tronTokenId]: 0n }, '0-mainnet', 'tron');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(4);

      pending.resolve(position);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(4);
      expect(mockOnUpdate).not.toHaveBeenCalledWith(expect.objectContaining({
        type: 'updateAccountBanners', stakingBanners: [],
      }));
    });

    it('resets the observation on account switches and ignores the previous account', async () => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);

      await activate('1-mainnet');
      emitBalances({ [tokenId]: 2n }, '1-mainnet');
      emitBalances({ [tokenId]: 3n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);

      emitBalances({ [tokenId]: 3n }, '1-mainnet');
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(3);

      await activate();
      emitBalances({ [tokenId]: 10n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(4);
    });

    it('removes the balance trigger when polling stops', async () => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      const { destroyPolling } = await import('./polling');
      await destroyPolling();

      emitBalances({ [tokenId]: 2n });
      await jest.advanceTimersByTimeAsync(30 * MINUTE);
      expectForeignPolls(1);
    });

    it('coalesces changes during an in-flight request into one serial follow-up poll', async () => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);

      const pending = new Deferred<[]>();
      mockCallBackendGet.mockReturnValueOnce(pending.promise);
      emitBalances({ [tokenId]: 2n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);

      emitBalances({ [tokenId]: 3n });
      emitBalances({ [tokenId]: 4n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(2);

      pending.resolve([]);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(3);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(3);
    });

    it.each([
      ['0-testnet', 'mnemonic', false], ['0-mainnet', 'view', false], ['0-mainnet', 'mnemonic', true],
    ] as const)('ignores balances for %s %s (no extra features: %s)', async (accountId, type, noExtraFeatures) => {
      mockNoExtraFeatures = noExtraFeatures;
      mockAccount.mockResolvedValue({ type, byChain: { ton: { address: 'wallet-address' } } });
      await activate(accountId);
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 1n }, accountId);
      emitBalances({ [tokenId]: 2n }, accountId);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(0);
    });

    it.each([true, false])('uses a 15/30-minute foreign staking interval (focused: %s)', async (isFocused) => {
      await activate();
      const tokenId = buildTokenId('ton', TONSTAKERS_JETTON);
      emitBalances({ [tokenId]: 1n });
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(1);
      setIsAppFocused(isFocused);

      await jest.advanceTimersByTimeAsync(MINUTE - 1);
      expect(mockCallBackendPost).toHaveBeenCalledTimes(1);
      expectForeignPolls(1);

      await jest.advanceTimersByTimeAsync(14 * MINUTE - 1);
      expectForeignPolls(1);
      await jest.advanceTimersByTimeAsync(1);
      expectForeignPolls(isFocused ? 2 : 1);
      await jest.advanceTimersByTimeAsync(15 * MINUTE);
      expectForeignPolls(isFocused ? 3 : 2);
    });

    async function activate(accountId = '0-mainnet') {
      const { setActivePollingAccount } = await import('./polling');
      await setActivePollingAccount(accountId, {});
      await jest.advanceTimersByTimeAsync(0);
    }

    function emitBalances(balances: ApiBalanceByTokenId, accountId = '0-mainnet', chain: ApiChain = 'ton') {
      mockSetupActivePolling.mock.lastCall![2]({ type: 'updateBalances', accountId, chain, balances });
    }

    function expectForeignPolls(count: number) {
      expect(mockCallBackendGet.mock.calls.filter(([path]) => path === '/staking/foreign')).toHaveLength(count);
    }
  });
});

async function pollAccount(
  accountId: string,
  type = 'mnemonic',
  exercise?: (poll: { config: () => Promise<unknown>; foreign: () => Promise<unknown> }) => Promise<void>,
  foreignFirst = false,
) {
  mockAccount.mockResolvedValue({ type, byChain: { ton: { address: 'wallet-address' } } });
  const {
    initPolling, destroyPolling, setActivePollingAccount, pollAccountConfig, pollForeignStakingPromotion,
  } = await import('./polling');
  let ready!: VoidFunction;
  const initialized = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let config: ApiUpdateAccountConfig['accountConfig'] | undefined;
  const updates: ApiUpdateAccountBanners[] = [];
  initPolling((update) => {
    if (update.type === 'updateConfig') ready();
    if (update.type === 'updateAccountConfig') config = update.accountConfig;
    if (update.type === 'updateAccountBanners') updates.push(update);
  });
  await initialized;
  mockNoExtraFeatures = false;
  try {
    await setActivePollingAccount(accountId, {});
    const poll = {
      config: () => Promise.resolve(pollAccountConfig()),
      foreign: () => {
        mockSetupActivePolling.mock.lastCall![2]({
          type: 'updateBalances', accountId, chain: 'ton',
          balances: { [buildTokenId('ton', TONSTAKERS_JETTON)]: 1n },
        });
        return Promise.resolve(pollForeignStakingPromotion());
      },
    };
    if (foreignFirst) {
      await poll.foreign();
      await poll.config();
    } else {
      await poll.config();
      await poll.foreign();
    }
    await exercise?.(poll);
    return {
      config,
      banners: updates.at(-1)!,
      updates,
    };
  } finally {
    mockNoExtraFeatures = true;
    await destroyPolling();
  }
}
