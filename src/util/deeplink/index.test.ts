import { Address } from '@ton/core/dist/address/Address';
import { getActions, getGlobal } from '../../global';

import type { ApiWalletWithVersionInfo } from '../../api/types';
import type { Account, GlobalState } from '../../global/types';
import { ContentTab, SettingsState } from '../../global/types';

import * as config from '../../config';
import {
  DEFAULT_SWAP_AMOUNT,
  DEFAULT_SWAP_SECOND_TOKEN_ID,
  MULTISEND_DAPP_URL,
  TON_USDT_MAINNET,
  TONCOIN,
  TRC20_USDT_MAINNET,
  TRC20_USDT_TESTNET,
  TRX,
} from '../../config';
import { reloadExploreCatalog } from '../../global/helpers/exploreCatalog';
import { INITIAL_STATE } from '../../global/initialState';
import { callApi } from '../../api';
import { loadLegacyTokenAliases } from '../../api/db/dexie';
import { getEvmChains } from '../chain';
import { openUrl } from '../openUrl';
import { pause } from '../schedulers';
import { getAgentNewsShareUrl } from '../url';
import * as deeplinkConstants from './constants';
import {
  getDeeplinkFromLocation,
  isSelfDeeplink,
  parseDeeplinkTransferParams,
  parseTonDeeplink,
  processDeeplink,
  processDeeplinkAfterSignIn,
  processSelfDeeplink,
} from './index';

// Mock modules
jest.mock('../../global', () => ({
  getActions: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

jest.mock('../../api', () => ({
  callApi: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../openUrl', () => ({
  openUrl: jest.fn(),
  isSubproject: jest.fn().mockReturnValue(false),
}));

jest.mock('../../global/helpers/exploreCatalog', () => ({
  reloadExploreCatalog: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../renderPromise', () => ({
  waitRender: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../api/db/dexie', () => ({
  loadLegacyTokenAliases: jest.fn().mockResolvedValue({}),
}));

// Test constants
const TEST_TON_ADDRESS = 'EQAIsixsrb93f9kDyplo_bK5OdgW5r0WCcIJZdGOUG1B282S';
const TEST_TRON_ADDRESS = 'TBvwz11CKdgBymTtF7Q6UfhGWQyEqNrodT';
const TEST_EVM_ADDRESS = '0x9429C8Af1089efD542b313156Af2DFA35c7e0a81';
const TEST_BASE_ADDRESS = '0x0000000000000000000000000000000000000001';
const TEST_DNS_NAME = 'testmywallet.ton';
const TEST_BIN_PAYLOAD = 'te6ccgEBAQEANwAAaV0r640BleSq4Ql3m5OrdlSApYTNRMdDGUFXwTpwZ1oe1G8cPlS_Zym8CwoAdO4mWSned-Fg';
const TEST_STATE_INIT = 'te6ccgEBAgEACwACATQBAQAI_____w\\=\\=';
const TEST_COMMENT = 'My Wallet';
const TEST_AMOUNT = 1n;
const TEST_TRON_AMOUNT_77 = 77000000n; // 77 TRX in smallest units (6 decimals)
// Notcoin, whose short backend slug `ton-eqavlwfdxg` the static legacy map lacks
const TEST_NOT_TOKEN_ADDRESS = 'EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT';
const TEST_NOT_TOKEN_ID = `ton:${TEST_NOT_TOKEN_ADDRESS}`;

// Test timestamps
const EXPIRED_TIMESTAMP = 946684800; // 1 January 2000 (definitely in the past)
const VALID_TIMESTAMP = 2147483647; // 19 January 2038 (definitely in the future)

// Mock global state for testing
const EXAMPLE_SITE = {
  url: 'https://example.com',
  name: 'Example',
  icon: '',
  manifestUrl: '',
  description: '',
  canBeRestricted: false,
  isExternal: false,
};

const createMockGlobalState = (): GlobalState => {
  return {
    ...INITIAL_STATE,
    isFuturesEnabled: true,
    currentAccountId: 'test-account-id',
    accounts: {
      byId: {
        'test-account-id': {
          title: 'Test Account',
          type: 'mnemonic',
          byChain: {
            ton: {
              address: 'EQAIsixsrb93f9kDyplo_bK5OdgW5r0WCcIJZdGOUG1B282S',
            },
            tron: {
              address: TEST_TRON_ADDRESS,
            },
          },
        },
      },
    },
    tokenInfo: {
      byTokenId: {
        [TONCOIN.tokenId]: {
          ...TONCOIN,
          priceUsd: 1,
          percentChange24h: 1,
        },
        [TON_USDT_MAINNET.tokenId]: {
          ...TON_USDT_MAINNET,
          priceUsd: 1,
          percentChange24h: 1,
        },
        [TRX.tokenId]: {
          ...TRX,
          priceUsd: 1,
          percentChange24h: 1,
        },
        [TRC20_USDT_MAINNET.tokenId]: {
          ...TRC20_USDT_MAINNET,
          priceUsd: 1,
          percentChange24h: 1,
        },
        [TRC20_USDT_TESTNET.tokenId]: {
          ...TRC20_USDT_TESTNET,
          priceUsd: 1,
          percentChange24h: 1,
        },
      },
    },
    byAccountId: {
      'test-account-id': {
        balances: {
          byTokenId: {
            [TONCOIN.tokenId]: 1000000000n, // 1 TON
            [TON_USDT_MAINNET.tokenId]: 1000000n, // 1 USDT
            [TRX.tokenId]: 1000000n, // 1 TRX
            [TRC20_USDT_MAINNET.tokenId]: 1000000n, // 1 USDT TRC20
          },
        },
        nfts: {
          byAddress: {},
        },
      },
    },
    settings: {
      ...INITIAL_STATE.settings,
      isTestnet: false,
      byAccountId: {
        'test-account-id': {},
      },
    },
  };
};

describe('offramp legacy asset codes', () => {
  it.each(['trx', 'TRX', 'ton-eqcxe6mutq'])('resolves %s without a legacy model key', async (code) => {
    const global = createMockGlobalState();
    jest.mocked(getGlobal).mockReturnValue(global);
    const actions = { startTransfer: jest.fn(), addSavedAddress: jest.fn(), showError: jest.fn() };
    jest.mocked(getActions).mockReturnValue(actions as unknown as ReturnType<typeof getActions>);
    await processSelfDeeplink(`mtw://offramp?depositWalletAddress=${TEST_TRON_ADDRESS}&baseCurrencyCode=${code}`);
    expect(actions.startTransfer).toHaveBeenCalledWith(expect.objectContaining({
      tokenId: code.toLowerCase() === 'trx' ? TRX.tokenId : TON_USDT_MAINNET.tokenId,
      isTransferReadonly: true,
    }));
  });
});

describe('parseTonDeeplink', () => {
  it.each([
    {
      name: 'parse TON transfer with binary payload',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&bin=${TEST_BIN_PAYLOAD}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        binPayload: TEST_BIN_PAYLOAD,
      },
    },
    {
      name: 'return error for expired transfer link',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&exp=${EXPIRED_TIMESTAMP}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        error: '$transfer_link_expired',
      },
    },
    {
      name: 'parse transfer to DNS domain name',
      url: `ton://transfer/${TEST_DNS_NAME}?amount=1`,
      expected: {
        toAddress: TEST_DNS_NAME,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
      },
    },
    {
      name: 'parse jetton token transfer',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&jetton=${TON_USDT_MAINNET.tokenAddress}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TON_USDT_MAINNET.tokenId,
        amount: TEST_AMOUNT,
      },
    },
    {
      name: 'parse jetton transfer with binary payload',
      url:
        `ton://transfer/${TEST_TON_ADDRESS}?amount=1&jetton=${TON_USDT_MAINNET.tokenAddress}&bin=${TEST_BIN_PAYLOAD}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TON_USDT_MAINNET.tokenId,
        amount: TEST_AMOUNT,
        binPayload: TEST_BIN_PAYLOAD,
      },
    },
    {
      name: 'parse transfer with valid expiration timestamp',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&exp=${VALID_TIMESTAMP}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
      },
    },
    {
      name: 'parse transfer with state initialization data',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&init=${TEST_STATE_INIT}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        stateInit: TEST_STATE_INIT,
      },
    },
    {
      name: 'parse jetton transfer with text comment',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&jetton=${TON_USDT_MAINNET.tokenAddress}&text=${TEST_COMMENT}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TON_USDT_MAINNET.tokenId,
        amount: TEST_AMOUNT,
        comment: TEST_COMMENT,
      },
    },
    {
      name: 'parse TON transfer with text comment',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&text=${TEST_COMMENT}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        comment: TEST_COMMENT,
      },
    },
    {
      name: 'parse transfer with state initialization and binary payload',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&init=${TEST_STATE_INIT}&bin=${TEST_BIN_PAYLOAD}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        stateInit: TEST_STATE_INIT,
        binPayload: TEST_BIN_PAYLOAD,
      },
    },
    {
      name: 'parse transfer with state initialization and text comment',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&init=${TEST_STATE_INIT}&text=${TEST_COMMENT}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        stateInit: TEST_STATE_INIT,
        comment: TEST_COMMENT,
      },
    },
    {
      name: 'return error when both text and binary parameters are provided',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&text=${TEST_COMMENT}&bin=${TEST_BIN_PAYLOAD}`,
      expected: {
        toAddress: TEST_TON_ADDRESS,
        tokenId: TONCOIN.tokenId,
        amount: TEST_AMOUNT,
        comment: TEST_COMMENT,
        binPayload: TEST_BIN_PAYLOAD,
        error: '$transfer_text_and_bin_exclusive',
      },
    },
    {
      name: 'return error when unsupported parameters are provided',
      url: `ton://transfer/${TEST_TON_ADDRESS}?amount=1&unsupported=value&another=param`,
      expected: {
        error: '$unsupported_deeplink_parameter',
      },
    },
  ])('should $name', ({ url, expected }) => {
    const global = createMockGlobalState();
    const result = parseTonDeeplink(url, global);
    expect(result).toEqual(expected);
  });
});

describe('processSelfDeeplink', () => {
  let mockActions: Record<string, jest.Mock>;
  let mockGlobal: GlobalState;

  beforeEach(() => {
    // Reset all mocks before each test
    jest.clearAllMocks();

    // Setup mock actions
    mockActions = {
      startSwap: jest.fn(),
      setSwapAmountOut: jest.fn(),
      showError: jest.fn(),
      openOnRampWidgetModal: jest.fn(),
      openOffRampWidgetModal: jest.fn(),
      startStaking: jest.fn(),
      startTransfer: jest.fn(),
      closeSettings: jest.fn(),
      openExplore: jest.fn(),
      setActiveContentTab: jest.fn(),
      openReceiveModal: jest.fn(),
      openTemporaryViewAccount: jest.fn(),
      switchToPortfolio: jest.fn(),
      switchToMarket: jest.fn(),
      switchToAgent: jest.fn(),
      openAgentNewsDiscussion: jest.fn(),
      openMintCardModal: jest.fn(),
      addSavedAddress: jest.fn(),
      switchAccount: jest.fn(),
      showTokenActivity: jest.fn(),
      changeNetwork: jest.fn(),
    };

    // Setup mock global state
    mockGlobal = createMockGlobalState();

    // Setup getActions and getGlobal mocks
    (getActions as jest.Mock).mockReturnValue(mockActions);
    (getGlobal as jest.Mock).mockReturnValue(mockGlobal);
  });

  it('captures attribution on an installed get entry without launching an action', async () => {
    expect(await processSelfDeeplink('https://my.tt/get/android?utm_source=partner&utm_campaign=launch')).toBe(true);
    expect(callApi).toHaveBeenCalledWith('captureInstallAttribution', {
      channel: 'partner', attributionKind: 'utm', utmCampaign: 'launch',
    });
    expect(mockActions.startTransfer).not.toHaveBeenCalled();
  });

  it('captures marketed transfer entry and retains its business parameters', async () => {
    const url = `https://my.tt/transfer/${TEST_TON_ADDRESS}?amount=1&text=Hello&utm_source=partner&utm_content=button`;
    expect(await processSelfDeeplink(url)).toBe(true);
    expect(callApi).toHaveBeenCalledWith('captureInstallAttribution', {
      channel: 'partner', attributionKind: 'utm', utmContent: 'button',
    });
    expect(mockActions.startTransfer).toHaveBeenCalledWith(expect.objectContaining({
      toAddress: TEST_TON_ADDRESS, amount: 1n, comment: 'Hello',
    }));
    expect(mockActions.showError).not.toHaveBeenCalled();
  });

  it('does not capture rejected explorer commands or installed get entries', async () => {
    const explorer = jest.replaceProperty(config, 'IS_EXPLORER', true);
    try {
      expect(await processSelfDeeplink('https://my.tt/swap?utm_source=partner')).toBe(false);
      expect(await processSelfDeeplink('https://my.tt/get?utm_source=partner')).toBe(false);
      expect(callApi).not.toHaveBeenCalledWith('captureInstallAttribution', expect.anything());
    } finally {
      explorer.restore();
    }
  });

  it('does not capture handled errors, invalid routes, or blocked browser provenance', async () => {
    mockGlobal.settings.isTestnet = true;
    expect(await processSelfDeeplink('https://my.tt/swap?utm_source=partner')).toBe(true);
    expect(await processSelfDeeplink('https://my.tt/not-a-command?utm_source=partner')).toBe(false);
    expect(await processSelfDeeplink('https://my.tt/offramp?utm_source=partner', true)).toBe(true);
    expect(callApi).not.toHaveBeenCalledWith('captureInstallAttribution', expect.anything());
  });
  it.each([
    `https://my.tt/transfer/${TEST_TON_ADDRESS}?unsupported=1&utm_source=partner`,
    `https://my.tt/send/ton:${TEST_TON_ADDRESS}?text=hello&bin=abc&utm_source=partner`,
  ])('does not capture a transfer handled only by showing a parsing error: %s', async (url) => {
    expect(await processSelfDeeplink(url)).toBe(true);
    expect(mockActions.showError).toHaveBeenCalled();
    expect(mockActions.startTransfer).not.toHaveBeenCalled();
    expect(callApi).not.toHaveBeenCalledWith('captureInstallAttribution', expect.anything());
  });

  it('captures a marketed Multisend entry after removing only marketing parameters', async () => {
    expect(await processSelfDeeplink('https://my.tt/multisend?utm_source=partner')).toBe(true);
    expect(openUrl).toHaveBeenCalledWith(MULTISEND_DAPP_URL, expect.anything());
    expect(callApi).toHaveBeenCalledWith('captureInstallAttribution', {
      channel: 'partner', attributionKind: 'utm',
    });
  });

  it.each(['mtw://multisend', 'https://my.tt/multisend'])(
    'opens the configured Multisend application from %s without preparing a transfer',
    async (url) => {
      expect(await processSelfDeeplink(url)).toBe(true);
      expect(openUrl).toHaveBeenCalledWith(MULTISEND_DAPP_URL, {
        title: 'Multisend',
        subtitle: new URL(MULTISEND_DAPP_URL).hostname,
      });
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
      expect(callApi).not.toHaveBeenCalled();
    },
  );

  it.each(['mtw://multisend?amount=1', 'mtw://multisend/recipient', 'mtw://multisend#send'])(
    'rejects unsupported Multisend parameters in %s',
    async (url) => {
      expect(await processSelfDeeplink(url)).toBe(false);
      expect(openUrl).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
      expect(mockActions.showError).toHaveBeenCalledWith({ error: '$unsupported_deeplink_parameter' });
    },
  );

  describe('Swap command', () => {
    it('should start swap with default parameters using mtw:// protocol', async () => {
      const result = await processSelfDeeplink('mtw://swap');

      expect(result).toBe(true);
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: TONCOIN.tokenId,
        tokenOutId: DEFAULT_SWAP_SECOND_TOKEN_ID,
        amountIn: DEFAULT_SWAP_AMOUNT,
      });
      expect(mockActions.showError).not.toHaveBeenCalled();
    });

    it('should start swap with custom parameters using https://my.tt protocol', async () => {
      mockGlobal.swapTokenInfo = {
        byTokenId: {
          [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
        },
      };

      const result = await processSelfDeeplink('https://my.tt/swap?in=ton-eqcxe6mutq&out=toncoin&amount=50');

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: TON_USDT_MAINNET.tokenId,
        tokenOutId: TONCOIN.tokenId,
        amountIn: '50',
      });
    });

    it('resolves the backend\'s short slug of a token the static legacy map does not know', async () => {
      mockGlobal.swapTokenInfo = { byTokenId: {
        [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
        [TEST_NOT_TOKEN_ID]: { tokenId: TEST_NOT_TOKEN_ID, chain: 'ton', tokenAddress: TEST_NOT_TOKEN_ADDRESS } as any,
      } };

      expect(await processSelfDeeplink('https://my.tt/swap?in=toncoin&out=ton-eqavlwfdxg')).toBe(true);

      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startSwap).toHaveBeenCalledWith(expect.objectContaining({
        tokenInId: TONCOIN.tokenId, tokenOutId: TEST_NOT_TOKEN_ID,
      }));
    });

    it('resolves a legacy token ID that only the aliases in the database know', async () => {
      const legacyId = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
      mockGlobal.swapTokenInfo = { byTokenId: {
        [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
        [legacyId]: { tokenId: legacyId } as any,
      } };
      jest.mocked(loadLegacyTokenAliases).mockResolvedValueOnce({ 'ton-oldusdt': legacyId });

      expect(await processSelfDeeplink('mtw://swap?in=ton-oldusdt&out=toncoin')).toBe(true);

      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startSwap).toHaveBeenCalledWith(expect.objectContaining({
        tokenInId: legacyId, tokenOutId: TONCOIN.tokenId,
      }));
    });

    it('checks the account that is current once the aliases in the database are read', async () => {
      const legacyId = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
      mockGlobal.swapTokenInfo = { byTokenId: {
        [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
        [legacyId]: { tokenId: legacyId } as any,
      } };
      const viewModeGlobal = { ...mockGlobal, accounts: { byId: {
        'test-account-id': { ...mockGlobal.accounts!.byId['test-account-id'], type: 'view' },
      } } } as GlobalState;
      // The user switches to a view-only wallet while the database is read
      jest.mocked(loadLegacyTokenAliases).mockImplementationOnce(() => {
        jest.mocked(getGlobal).mockReturnValue(viewModeGlobal);
        return Promise.resolve({ 'ton-oldusdt': legacyId });
      });

      expect(await processSelfDeeplink('mtw://swap?in=ton-oldusdt&out=toncoin')).toBe(false);

      expect(mockActions.showError).toHaveBeenCalledWith({ error: '$action_not_available_view_mode' });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it.each(['source', 'destination'])('preserves exact %s amount in a swap link', async (side) => {
      mockGlobal.swapTokenInfo = { byTokenId: {
        [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
        [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
      } };
      const amount = '123456789.123456789';
      const amountParameter = side === 'source' ? 'amount' : 'amountOut';
      await processSelfDeeplink(`https://my.tt/swap?in=toncoin&out=ton-eqcxe6mutq&${amountParameter}=${amount}`);
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: TONCOIN.tokenId,
        tokenOutId: TON_USDT_MAINNET.tokenId,
        amountIn: side === 'source' ? amount : undefined,
      });
      if (side === 'destination') expect(mockActions.setSwapAmountOut).toHaveBeenCalledWith({ amount });
      else expect(mockActions.setSwapAmountOut).not.toHaveBeenCalled();
    });

    it('waits for the swap token list when a link token is not loaded yet', async () => {
      setTimeout(() => {
        mockGlobal.swapTokenInfo = {
          byTokenId: { ...mockGlobal.swapTokenInfo.byTokenId, 'ton-new': { tokenId: 'ton-new' } as any },
          isLoaded: true,
        };
      }, 150);

      const result = await processSelfDeeplink('mtw://swap?in=toncoin&out=ton-new');

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: TONCOIN.tokenId,
        tokenOutId: 'ton-new',
        amountIn: DEFAULT_SWAP_AMOUNT,
      });
    });

    it('resolves the backend\'s short slug of a token that only the swap token list loaded later knows', async () => {
      setTimeout(() => {
        mockGlobal.swapTokenInfo = {
          byTokenId: {
            ...mockGlobal.swapTokenInfo.byTokenId,
            [TEST_NOT_TOKEN_ID]: {
              tokenId: TEST_NOT_TOKEN_ID, chain: 'ton', tokenAddress: TEST_NOT_TOKEN_ADDRESS,
            } as any,
          },
          isLoaded: true,
        };
      }, 150);

      expect(await processSelfDeeplink('mtw://swap?in=toncoin&out=ton-eqavlwfdxg')).toBe(true);

      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: TONCOIN.tokenId,
        tokenOutId: TEST_NOT_TOKEN_ID,
        amountIn: DEFAULT_SWAP_AMOUNT,
      });
    });

    it('reports an unavailable swap when the swap token list never loads', async () => {
      jest.useFakeTimers();
      try {
        const resultPromise = processSelfDeeplink('mtw://swap?in=toncoin&out=ton-new');
        await jest.advanceTimersByTimeAsync(10_000);

        expect(await resultPromise).toBe(true);
        expect(mockActions.showError).toHaveBeenCalledWith({ error: '$swap_service_unavailable' });
        expect(mockActions.startSwap).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('should show error without substituting tokenInId when in param is unknown', async () => {
      mockGlobal.swapTokenInfo = {
        byTokenId: {
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
          [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
        },
        isLoaded: true,
      };

      const result = await processSelfDeeplink('mtw://swap?in=unknown-token&out=ton-eqcxe6mutq&utm_source=partner');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unknown_swap_token',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
      expect(callApi).not.toHaveBeenCalledWith('captureInstallAttribution', expect.anything());
    });

    it('should show error without substituting tokenInId when in is unknown and out is toncoin', async () => {
      mockGlobal.swapTokenInfo = {
        byTokenId: {
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
          [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
        },
        isLoaded: true,
      };

      const result = await processSelfDeeplink('mtw://swap?in=unknown-token&out=toncoin');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unknown_swap_token',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it('should show error without substituting tokenOutId when out param is unknown', async () => {
      mockGlobal.swapTokenInfo = {
        byTokenId: {
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
          [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
        },
        isLoaded: true,
      };

      const result = await processSelfDeeplink(`mtw://swap?in=toncoin&out=unknown-token`);

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unknown_swap_token',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it('should show error without substituting either token when both in and out params are unknown', async () => {
      mockGlobal.swapTokenInfo = {
        byTokenId: {
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId } as any,
          [TON_USDT_MAINNET.tokenId]: { tokenId: TON_USDT_MAINNET.tokenId } as any,
        },
        isLoaded: true,
      };

      const result = await processSelfDeeplink('mtw://swap?in=unknown-in&out=unknown-out');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unknown_swap_token',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it('should show error when swap is requested in testnet', async () => {
      mockGlobal.settings.isTestnet = true;

      const result = await processSelfDeeplink('mtw://swap');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Swap is not supported in Testnet.',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it('should show error when swap is requested with Ledger account', async () => {
      mockGlobal.accounts!.byId['test-account-id'].type = 'hardware';

      const result = await processSelfDeeplink('mtw://swap');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Swap is not yet supported by Ledger.',
      });
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });
  });

  describe('Buy with crypto command', () => {
    it('should start swap for buying Toncoin without a preset sell token and amount', async () => {
      const result = await processSelfDeeplink('mtw://buy-with-crypto');

      expect(result).toBe(true);
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: undefined,
        tokenOutId: TONCOIN.tokenId,
        amountIn: undefined,
      });
    });

    it('should start swap with custom parameters for buying', async () => {
      const result = await processSelfDeeplink(
        'https://go.mytonwallet.org/buy-with-crypto?in=ton-usdt&out=toncoin&amount=200',
      );

      expect(result).toBe(true);
      expect(mockActions.startSwap).toHaveBeenCalledWith({
        tokenInId: 'ton-usdt',
        tokenOutId: TONCOIN.tokenId,
        amountIn: '200',
      });
    });

    it('should show error when buy-with-crypto is requested in testnet', async () => {
      mockGlobal.settings.isTestnet = true;

      const result = await processSelfDeeplink('mtw://buy-with-crypto');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Swap is not supported in Testnet.',
      });
    });
  });

  describe('Buy with card command', () => {
    it('should open on-ramp widget modal', async () => {
      const result = await processSelfDeeplink('mtw://buy-with-card');

      expect(result).toBe(true);
      expect(mockActions.openOnRampWidgetModal).toHaveBeenCalledWith({ chain: 'ton' });
    });

    it('preserves the requested chain and provider when opening a purchase', async () => {
      mockGlobal.accounts!.byId['test-account-id'].byChain.solana = { address: 'solana-address' };
      await processSelfDeeplink('mtw://buy-with-card?chain=solana&provider=moonpay');
      expect(mockActions.openOnRampWidgetModal).toHaveBeenCalledWith({ chain: 'solana', provider: 'moonpay' });
    });

    it.each([
      'chain=unknown&provider=moonpay', 'chain=ton&provider=unknown',
      'chain=solana&provider=moonpay', 'chain=tron&provider=avanchange',
      'chain=ton&chain=solana&provider=moonpay', 'chain=ton&provider=moonpay&asset=USDT',
    ])('declines an unsupported purchase without falling back to TON: %s', async (query) => {
      await processSelfDeeplink(`mtw://buy-with-card?${query}`);
      expect(mockActions.openOnRampWidgetModal).not.toHaveBeenCalled();
    });

    it('rechecks provider availability before opening a saved purchase link', async () => {
      mockGlobal.restrictions.allowedOnOffRampCurrencies = ['RUB'];
      await processSelfDeeplink('mtw://buy-with-card?chain=ton&provider=moonpay');
      expect(mockActions.openOnRampWidgetModal).not.toHaveBeenCalled();
    });

    it('should show error when buy-with-card is requested in testnet', async () => {
      mockGlobal.settings.isTestnet = true;

      const result = await processSelfDeeplink('https://my.tt/buy-with-card');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Buying with card is not supported in Testnet.',
      });
      expect(mockActions.openOnRampWidgetModal).not.toHaveBeenCalled();
    });
  });

  describe('Sell on card command', () => {
    it('should open off-ramp widget modal', async () => {
      const result = await processSelfDeeplink('mtw://sell-on-card');

      expect(result).toBe(true);
      expect(mockActions.openOffRampWidgetModal).toHaveBeenCalledWith();
    });

    it('should show error when sell-on-card is requested in testnet', async () => {
      mockGlobal.settings.isTestnet = true;

      const result = await processSelfDeeplink('https://my.tt/sell-on-card');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Selling to card is not supported in Testnet.',
      });
      expect(mockActions.openOffRampWidgetModal).not.toHaveBeenCalled();
    });
  });

  describe('Stake command', () => {
    it('should start staking', async () => {
      const result = await processSelfDeeplink('mtw://stake');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalled();
    });

    it('should preserve the exact staking product, asset, and decimal amount', async () => {
      const result = await processSelfDeeplink('mtw://stake?product=liquid&asset=toncoin&amount=10');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalledWith({
        stakingId: 'liquid',
        tokenId: 'ton:native',
        initialAmount: 10_000_000_000n,
      });
    });

    it('should preserve an all-balance staking instruction', async () => {
      const result = await processSelfDeeplink('mtw://stake?product=liquid&asset=toncoin&amount=all');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalledWith({
        stakingId: 'liquid',
        tokenId: 'ton:native',
        initialAmount: 'all',
      });
    });

    it('should reject a partial or invalid exact staking target', async () => {
      const result = await processSelfDeeplink('mtw://stake?product=liquid&asset=toncoin&amount=0');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({ error: '$unsupported_deeplink_parameter' });
      expect(mockActions.startStaking).not.toHaveBeenCalled();
    });

    it('should show error when staking is requested in testnet', async () => {
      mockGlobal.settings.isTestnet = true;

      const result = await processSelfDeeplink('https://my.tt/stake');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: 'Staking is not supported in Testnet.',
      });
      expect(mockActions.startStaking).not.toHaveBeenCalled();
    });
  });

  describe('Portfolio command', () => {
    it('should switch to portfolio screen', async () => {
      const result = await processSelfDeeplink('mtw://portfolio');

      expect(result).toBe(true);
      expect(mockActions.switchToPortfolio).toHaveBeenCalled();
    });
  });

  describe('Market command', () => {
    it('should switch to market screen', async () => {
      const result = await processSelfDeeplink('mtw://market');

      expect(result).toBe(true);
      expect(mockActions.switchToMarket).toHaveBeenCalled();
    });

    it('should switch to market screen from the universal link', async () => {
      const result = await processSelfDeeplink('https://my.tt/market');

      expect(result).toBe(true);
      expect(mockActions.switchToMarket).toHaveBeenCalled();
    });
  });

  describe('Futures command', () => {
    beforeEach(() => {
      mockActions.switchToFutures = jest.fn();
      mockActions.openFuturesMarket = jest.fn();
      mockActions.switchToWallet = jest.fn();
      mockGlobal.accounts!.byId['test-account-id'].byChain.arbitrum = { address: TEST_EVM_ADDRESS };
    });

    it('checks the selected wallet before opening an agent ticket with the linked parameters', async () => {
      const session = '71717171-7171-4171-8171-717171717171';
      const account = 'account_72727272-7272-4272-8272-727272727272';
      const link = `mtw://futures/open/hyperliquid%3Ahl%3ABTC?side=short&session=${session}&account=${account}`
        + '&collateralUsdc=42.75&leverage=3';
      mockActions.startPerpsTrade = jest.fn();
      (callApi as jest.Mock).mockResolvedValueOnce(undefined);
      expect(await processSelfDeeplink(link)).toBe(false);
      expect(mockActions.startPerpsTrade).not.toHaveBeenCalled();
      (callApi as jest.Mock).mockResolvedValueOnce(mockGlobal.currentAccountId);
      expect(await processSelfDeeplink(link)).toBe(true);
      expect(callApi).toHaveBeenCalledWith('resolveAgentV2FuturesAccount', session, account);
      expect(mockActions.startPerpsTrade).toHaveBeenCalledWith({
        kind: 'open', side: 'short', assetId: 'hyperliquid:hl:BTC',
        prefill: { accountId: mockGlobal.currentAccountId, collateralUsdc: '42.75', leverage: 3 },
      });
      mockActions.startPerpsTrade.mockClear();
      expect(await processSelfDeeplink(`${link}&leverage=5`)).toBe(false);
      expect(mockActions.startPerpsTrade).not.toHaveBeenCalled();
    });

    it.each(['close', 'edit'] as const)('opens the %s form only for the wallet bound to the link', async (kind) => {
      const session = '71717171-7171-4171-8171-717171717171';
      const account = 'account_72727272-7272-4272-8272-727272727272';
      const link = `mtw://futures/${kind}/hyperliquid%3Ahl%3ABTC?session=${session}&account=${account}`
        + '&side=short';
      mockActions.startPerpsTrade = jest.fn();
      (callApi as jest.Mock)
        .mockResolvedValueOnce('previous-wallet')
        .mockResolvedValueOnce(mockGlobal.currentAccountId);

      expect(await processSelfDeeplink(link)).toBe(false);
      expect(mockActions.startPerpsTrade).not.toHaveBeenCalled();

      expect(await processSelfDeeplink(link)).toBe(true);
      expect(mockActions.startPerpsTrade).toHaveBeenCalledTimes(1);
      expect(mockActions.startPerpsTrade).toHaveBeenCalledWith({
        kind, assetId: 'hyperliquid:hl:BTC', positionLink: { accountId: mockGlobal.currentAccountId, side: 'short' },
      });
    });

    it('keeps a Futures market link on the wallet when the flag is absent', async () => {
      delete mockGlobal.isFuturesEnabled;
      expect(await processSelfDeeplink('mtw://futures/hyperliquid%3Ahl%3ABTC')).toBe(true);
      expect(mockActions.switchToWallet).toHaveBeenCalled();
      expect(mockActions.switchToFutures).not.toHaveBeenCalled();
      expect(mockActions.openFuturesMarket).not.toHaveBeenCalled();
    });

    it('should switch to the Futures section', async () => {
      const result = await processSelfDeeplink('mtw://futures');

      expect(result).toBe(true);
      expect(mockActions.switchToFutures).toHaveBeenCalled();
      expect(mockActions.openFuturesMarket).not.toHaveBeenCalled();
    });

    it.each([
      'mtw://futures/hyperliquid%3Ahl%3ABTC',
      'https://my.tt/futures/hyperliquid%3Ahl%3ABTC',
    ])('should open the market with the URL-encoded asset id from %s', async (url) => {
      const result = await processSelfDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.switchToFutures).toHaveBeenCalled();
      expect(mockActions.openFuturesMarket).toHaveBeenCalledWith({ assetId: 'hyperliquid:hl:BTC' });
    });

    it('should open the wallet when the build has no Perps', async () => {
      const unsupported = jest.replaceProperty(config, 'IS_PERPS_SUPPORTED', false);
      try {
        const result = await processSelfDeeplink('mtw://futures/hyperliquid%3Ahl%3ABTC');

        expect(result).toBe(true);
        expect(mockActions.switchToWallet).toHaveBeenCalled();
        expect(mockActions.switchToFutures).not.toHaveBeenCalled();
        expect(mockActions.openFuturesMarket).not.toHaveBeenCalled();
      } finally {
        unsupported.restore();
      }
    });

    it.each([
      ['the account has no Arbitrum address', () => {
        delete mockGlobal.accounts!.byId['test-account-id'].byChain.arbitrum;
      }],
      ['testnet is on', () => {
        mockGlobal.settings.isTestnet = true;
      }],
    ])('should open Futures without the market when %s', async (_, makeUnreadable) => {
      makeUnreadable();

      const result = await processSelfDeeplink('mtw://futures/hyperliquid%3Ahl%3ABTC');

      expect(result).toBe(true);
      expect(mockActions.switchToFutures).toHaveBeenCalled();
      expect(mockActions.openFuturesMarket).not.toHaveBeenCalled();
    });

    it('should leave a link with a malformed asset id unhandled without opening Futures', async () => {
      expect(await processSelfDeeplink('mtw://futures/%E0%A4%A')).toBe(false);
      expect(mockActions.switchToFutures).not.toHaveBeenCalled();
    });

    it('should not open Futures in explorer mode', async () => {
      const explorer = jest.replaceProperty(config, 'IS_EXPLORER', true);
      try {
        expect(await processSelfDeeplink('mtw://futures')).toBe(false);
        expect(mockActions.showError).toHaveBeenCalled();
        expect(mockActions.switchToFutures).not.toHaveBeenCalled();
      } finally {
        explorer.restore();
      }
    });
  });

  describe('Universal hosts', () => {
    it.each([
      [['https://my.tt', 'https://go.mytonwallet.org']],
      [['https://go.gramwallet.io']],
    ])('should take only the exact self hosts of %j as self links', (selfUrls) => {
      const selfUniversalUrls = jest.replaceProperty(deeplinkConstants, 'SELF_UNIVERSAL_URLS', selfUrls);
      try {
        for (const selfUrl of selfUrls) {
          const host = selfUrl.replace('https://', '');
          expect(isSelfDeeplink(`${selfUrl}/swap`)).toBe(true);
          expect(isSelfDeeplink(`${selfUrl}?a=1`)).toBe(true);
          expect(isSelfDeeplink(`http://${host}/swap`)).toBe(true);
          expect(isSelfDeeplink(`${selfUrl}.example.com/swap`)).toBe(false);
          expect(isSelfDeeplink(`${selfUrl}x/swap`)).toBe(false);
          expect(isSelfDeeplink(`${selfUrl}@example.com/swap`)).toBe(false);
          expect(isSelfDeeplink(`${selfUrl}:8443/swap`)).toBe(false);
        }
      } finally {
        selfUniversalUrls.restore();
      }
    });

    it('should not open a link on a lookalike of a self host', async () => {
      expect(await processSelfDeeplink('https://my.tt.example.com/swap')).toBe(false);
      expect(await processDeeplink('https://my.tt.example.com/swap')).toBe(false);
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });
  });

  describe('Agent command', () => {
    it.each([
      'mtw://agent?news=7',
      'https://my.tt/agent?news=2147483647&lang=ru&utm_source=pulse_share',
    ])('should open the news discussion of %s', async (url) => {
      expect(await processSelfDeeplink(url)).toBe(true);

      const eventId = Number(new URL(url).searchParams.get('news'));
      expect(mockActions.openAgentNewsDiscussion).toHaveBeenCalledWith({ eventId });
      expect(mockActions.switchToAgent).not.toHaveBeenCalled();
    });

    // Gram's self host is not the short-link host its news links name
    it.each([
      [['https://my.tt', 'https://go.mytonwallet.org']],
      [['https://go.gramwallet.io']],
    ])('should open the discussion of the news its share link names with self hosts %j', async (selfUrls) => {
      const selfUniversalUrls = jest.replaceProperty(deeplinkConstants, 'SELF_UNIVERSAL_URLS', selfUrls);
      try {
        const url = getAgentNewsShareUrl(1234, 'en');
        // The link names the short-link host whatever the flavor's self hosts are
        expect(url).toBe('https://my.tt/agent?news=1234&lang=en&utm_source=pulse_share');
        expect(await processDeeplink(url)).toBe(true);
        expect(await processDeeplink('https://my.tt/news/6?lang=en')).toBe(true);
        // In any order of its parameters
        expect(await processDeeplink('https://my.tt/agent?lang=en&news=5')).toBe(true);
      } finally {
        selfUniversalUrls.restore();
      }

      expect(mockActions.openAgentNewsDiscussion).toHaveBeenNthCalledWith(1, { eventId: 1234 });
      expect(mockActions.openAgentNewsDiscussion).toHaveBeenNthCalledWith(2, { eventId: 6 });
      expect(mockActions.openAgentNewsDiscussion).toHaveBeenNthCalledWith(3, { eventId: 5 });
    });

    // Gram takes the short-link host as its own for news alone
    it.each([
      'https://my.tt/agent',
      'https://my.tt/agent/x?news=7',
      'https://my.tt/swap?news=7',
      'https://example.com/agent?news=7',
    ])('should not take %s as a self link in Gram', (url) => {
      const selfUniversalUrls = jest.replaceProperty(
        deeplinkConstants, 'SELF_UNIVERSAL_URLS', ['https://go.gramwallet.io'],
      );
      try {
        expect(isSelfDeeplink(url)).toBe(false);
      } finally {
        selfUniversalUrls.restore();
      }
    });

    it.each([
      'mtw://agent',
      'mtw://agent?news=0',
      'mtw://agent?news=abc',
      'mtw://agent?news=1e3',
      'mtw://agent?news=-1',
      'mtw://agent?news=2147483648',
      'https://my.tt/agent?news=7&digest=digest-1',
    ])('should only switch to the agent for %s', async (url) => {
      expect(await processSelfDeeplink(url)).toBe(true);

      expect(mockActions.switchToAgent).toHaveBeenCalledTimes(1);
      expect(mockActions.openAgentNewsDiscussion).not.toHaveBeenCalled();
    });
  });

  describe('NFT card command', () => {
    it('should open the mint card modal', async () => {
      const result = await processSelfDeeplink('mtw://nft-card');

      expect(result).toBe(true);
      expect(mockActions.openMintCardModal).toHaveBeenCalled();
    });

    it('should open the mint card modal from the universal link', async () => {
      const result = await processSelfDeeplink('https://my.tt/nft-card');

      expect(result).toBe(true);
      expect(mockActions.openMintCardModal).toHaveBeenCalled();
    });
  });

  describe('Checkin command', () => {
    it('should open checkin URL without referral code', async () => {
      const result = await processSelfDeeplink('mtw://r/');

      expect(result).toBe(true);
      expect(openUrl).toHaveBeenCalledWith('https://checkin.mytonwallet.org');
    });

    it('should open checkin URL with referral code', async () => {
      const result = await processSelfDeeplink('https://my.tt/r/ABC123');

      expect(result).toBe(true);
      expect(openUrl).toHaveBeenCalledWith('https://checkin.mytonwallet.org?r=ABC123');
    });
  });

  describe('Receive command', () => {
    it('should open receive modal', async () => {
      const result = await processSelfDeeplink('mtw://receive');

      expect(result).toBe(true);
      expect(mockActions.openReceiveModal).toHaveBeenCalled();
    });
  });

  describe('Explore command', () => {
    it('should open explore tab', async () => {
      const result = await processSelfDeeplink('mtw://explore');

      expect(result).toBe(true);
      expect(mockActions.closeSettings).toHaveBeenCalled();
      expect(mockActions.openExplore).toHaveBeenCalled();
      expect(mockActions.setActiveContentTab).toHaveBeenCalledWith({ tab: ContentTab.Explore });
    });

    it('should open explore tab with specific host', async () => {
      mockGlobal.exploreData = {
        categories: [],
        sites: [
          {
            url: 'https://example.com',
            name: 'Example',
            icon: '',
            manifestUrl: '',
            description: '',
            canBeRestricted: false,
            isExternal: false,
          },
        ],
      };

      const result = await processSelfDeeplink('https://my.tt/explore/example.com');

      expect(result).toBe(true);
      expect(mockActions.openExplore).toHaveBeenCalled();
      expect(openUrl).toHaveBeenCalledWith('https://example.com');
      expect(reloadExploreCatalog).not.toHaveBeenCalled();
    });

    it.each([
      ['opens the site once the catalog arrives', true],
      ['opens no site when the catalog fails to load', false],
    ])('%s for a host missing from the catalog', async (_name, isLoaded) => {
      // The store keeps its copy, as when a newer request or another language replaces the one that arrived
      mockGlobal.exploreData = undefined;
      jest.mocked(reloadExploreCatalog).mockResolvedValueOnce(
        isLoaded ? { categories: [], sites: [EXAMPLE_SITE] } : undefined,
      );

      const result = await processSelfDeeplink('mtw://explore/example.com');

      expect(result).toBe(true);
      expect(reloadExploreCatalog).toHaveBeenCalledTimes(1);
      if (isLoaded) expect(openUrl).toHaveBeenCalledWith('https://example.com');
      else expect(openUrl).not.toHaveBeenCalled();
    });

    it('leaves the site to the run after the sign-in when there is no account', async () => {
      mockGlobal.currentAccountId = undefined;
      mockGlobal.exploreData = { categories: [], sites: [EXAMPLE_SITE] };

      const result = await processSelfDeeplink('mtw://explore/example.com');

      expect(result).toBe(true);
      expect(mockActions.openExplore).toHaveBeenCalled();
      expect(reloadExploreCatalog).not.toHaveBeenCalled();
      expect(openUrl).not.toHaveBeenCalled();
    });

    it('opens the site for a temporary view account', async () => {
      mockGlobal.currentAccountId = undefined;
      mockGlobal.currentTemporaryViewAccountId = 'temporary-view-account';
      mockGlobal.exploreData = { categories: [], sites: [EXAMPLE_SITE] };

      const result = await processSelfDeeplink('mtw://explore/example.com');

      expect(result).toBe(true);
      expect(openUrl).toHaveBeenCalledWith('https://example.com');
    });

    it('does not open the site again after the sign-in that follows a temporary view account', async () => {
      mockGlobal.currentAccountId = undefined;
      mockGlobal.currentTemporaryViewAccountId = 'temporary-view-account';
      mockGlobal.exploreData = { categories: [], sites: [EXAMPLE_SITE] };

      await processDeeplink('mtw://explore/example.com');
      mockGlobal.currentAccountId = 'signed-in-account';
      processDeeplinkAfterSignIn();
      await pause(0);

      expect(openUrl).toHaveBeenCalledTimes(1);
      expect(mockActions.openExplore).toHaveBeenCalledTimes(1);
    });
  });

  describe('View command', () => {
    it('should open temporary view account with single address', async () => {
      const result = await processSelfDeeplink(`mtw://view/?ton=${TEST_TON_ADDRESS}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
        addressByChain: {
          ton: TEST_TON_ADDRESS,
        },
      });
    });

    it('should open temporary view account with multiple addresses', async () => {
      const result = await processSelfDeeplink(`https://my.tt/view/?ton=${TEST_TON_ADDRESS}&tron=${TEST_TRON_ADDRESS}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalled();
      const callArg = mockActions.openTemporaryViewAccount.mock.calls[0][0];
      expect(callArg.addressByChain.ton).toBeDefined();
      expect(callArg.addressByChain.tron).toBeDefined();
    });

    it('should open temporary view account with evm address expanded to all EVM chains', async () => {
      const result = await processSelfDeeplink(`https://my.tt/view/?evm=${TEST_EVM_ADDRESS}&ton=${TEST_TON_ADDRESS}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalled();
      const callArg = mockActions.openTemporaryViewAccount.mock.calls[0][0];
      expect(callArg.addressByChain.ton).toBe(TEST_TON_ADDRESS);
      getEvmChains().forEach((chain) => {
        expect(callArg.addressByChain[chain]).toBe(TEST_EVM_ADDRESS);
      });
    });

    it('should prefer explicit EVM chain address over generic evm address', async () => {
      const result = await processSelfDeeplink(`https://my.tt/view/?evm=${TEST_EVM_ADDRESS}&base=${TEST_BASE_ADDRESS}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalled();
      const callArg = mockActions.openTemporaryViewAccount.mock.calls[0][0];
      expect(callArg.addressByChain.ethereum).toBe(TEST_EVM_ADDRESS);
      expect(callArg.addressByChain.base).toBe(TEST_BASE_ADDRESS);
    });

    it('should show error when no valid addresses provided', async () => {
      const result = await processSelfDeeplink('mtw://view/');

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$no_valid_view_addresses',
      });
    });

    it('should show error when all provided addresses are invalid', async () => {
      const result = await processSelfDeeplink('mtw://view/?ton=invalid-address');

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$no_valid_view_addresses',
      });
    });

    it('should decode URI-encoded addresses', async () => {
      const encodedUrl = `https://my.tt/view/?ton=${encodeURIComponent(TEST_TON_ADDRESS)}`;
      const result = await processSelfDeeplink(encodedUrl);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
        addressByChain: {
          ton: TEST_TON_ADDRESS,
        },
      });
    });
  });

  describe('Token command', () => {
    const MAINNET_TOKEN_URL = `https://my.tt/token/${TRC20_USDT_MAINNET.tokenId}`;
    const TESTNET_TOKEN_URL = `https://my.tt/token/${TRC20_USDT_TESTNET.tokenId}?testnet=true`;
    const TON_WALLET: Account = { type: 'mnemonic', byChain: { ton: { address: TEST_TON_ADDRESS } } };
    const TRON_WALLET: Account = { type: 'mnemonic', byChain: { tron: { address: TEST_TRON_ADDRESS } } };

    function setAccounts(byId: Record<string, Account>, currentAccountId: string) {
      mockGlobal.accounts = { byId };
      mockGlobal.currentAccountId = currentAccountId;
    }

    beforeEach(() => {
      mockActions.switchAccount.mockImplementation(({ accountId }: { accountId: string }) => {
        mockGlobal.currentAccountId = accountId;
      });
    });

    it('opens the token in the current wallet that has the token chain', async () => {
      expect(await processSelfDeeplink(MAINNET_TOKEN_URL)).toBe(true);
      expect(mockActions.showTokenActivity).toHaveBeenCalledWith({ tokenId: TRC20_USDT_MAINNET.tokenId });
      expect(mockActions.switchAccount).not.toHaveBeenCalled();
    });

    it('switches to the first wallet of the network that has the token chain', async () => {
      setAccounts({ '1-mainnet': TON_WALLET, '2-mainnet': TRON_WALLET }, '1-mainnet');

      expect(await processSelfDeeplink(MAINNET_TOKEN_URL)).toBe(true);
      expect(mockActions.switchAccount).toHaveBeenCalledWith({ accountId: '2-mainnet', newNetwork: 'mainnet' });
      expect(mockActions.showTokenActivity).toHaveBeenCalledWith({ tokenId: TRC20_USDT_MAINNET.tokenId });
    });

    it('keeps the current wallet when no wallet of the network has the token chain', async () => {
      setAccounts({ '1-mainnet': TON_WALLET }, '1-mainnet');

      expect(await processSelfDeeplink(MAINNET_TOKEN_URL)).toBe(true);
      expect(mockActions.showTokenActivity).toHaveBeenCalledWith({ tokenId: TRC20_USDT_MAINNET.tokenId });
      expect(mockActions.switchAccount).not.toHaveBeenCalled();
      expect(mockActions.openTemporaryViewAccount).not.toHaveBeenCalled();
    });

    it('switches to a wallet of the link network', async () => {
      setAccounts({ '1-mainnet': TRON_WALLET, '2-testnet': TRON_WALLET }, '1-mainnet');

      expect(await processSelfDeeplink(TESTNET_TOKEN_URL)).toBe(true);
      expect(mockActions.switchAccount).toHaveBeenCalledWith({ accountId: '2-testnet', newNetwork: 'testnet' });
      expect(mockActions.showTokenActivity).toHaveBeenCalledWith({ tokenId: TRC20_USDT_TESTNET.tokenId });
    });

    it('opens an account without addresses when the link network has no wallet with the token chain', async () => {
      expect(await processSelfDeeplink(TESTNET_TOKEN_URL)).toBe(true);
      expect(mockActions.changeNetwork).toHaveBeenCalledWith({ network: 'testnet' });
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
        addressByChain: {},
        tokenId: TRC20_USDT_TESTNET.tokenId,
      });
      expect(mockActions.showTokenActivity).not.toHaveBeenCalled();
    });

    describe('in explorer mode', () => {
      let explorer: jest.ReplaceProperty<boolean>;

      beforeEach(() => {
        explorer = jest.replaceProperty(config, 'IS_EXPLORER', true);
      });

      afterEach(() => {
        explorer.restore();
      });

      it('opens the token in the current account that has the token chain', async () => {
        expect(await processSelfDeeplink(MAINNET_TOKEN_URL)).toBe(true);
        expect(mockActions.showTokenActivity).toHaveBeenCalledWith({ tokenId: TRC20_USDT_MAINNET.tokenId });
        expect(mockActions.openTemporaryViewAccount).not.toHaveBeenCalled();
      });

      it('opens an account without addresses instead of switching to another account', async () => {
        setAccounts({ '1-mainnet': TON_WALLET, '2-mainnet': TRON_WALLET }, '1-mainnet');

        expect(await processSelfDeeplink(MAINNET_TOKEN_URL)).toBe(true);
        expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
          addressByChain: {},
          tokenId: TRC20_USDT_MAINNET.tokenId,
        });
        expect(mockActions.switchAccount).not.toHaveBeenCalled();
      });
    });
  });

  describe('Transfer command', () => {
    it('should process transfer deeplink', async () => {
      const result = await processSelfDeeplink(`mtw://transfer/${TEST_TON_ADDRESS}?amount=1`);

      expect(result).toBe(true);
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TON_ADDRESS,
          tokenId: TONCOIN.tokenId,
          amount: 1n,
        }),
      );
    });

    it('should process transfer with https://my.tt protocol', async () => {
      const result = await processSelfDeeplink(`https://my.tt/transfer/${TEST_TON_ADDRESS}?amount=5&text=Hello`);

      expect(result).toBe(true);
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TON_ADDRESS,
          tokenId: TONCOIN.tokenId,
          amount: 5n,
          comment: 'Hello',
        }),
      );
    });
  });

  describe('Offramp', () => {
    it.each(['ton', 'gram', 'GRAM'])('should start Toncoin transfer for baseCurrencyCode=%s', async (code) => {
      const result = await processSelfDeeplink(
        `mtw://offramp?depositWalletAddress=${TEST_TON_ADDRESS}&baseCurrencyCode=${code}&baseCurrencyAmount=1`,
      );

      expect(result).toBe(true);
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TON_ADDRESS,
          tokenId: TONCOIN.tokenId,
          amount: 1_000_000_000n,
        }),
      );
      // The off-ramp knows these codes itself, so the link needs no aliases from the database
      expect(loadLegacyTokenAliases).not.toHaveBeenCalled();
    });
  });

  describe('In-app browser source boundary', () => {
    it('should not start offramp transfer from in-app browser self deeplink', async () => {
      await processDeeplink(
        `mtw://offramp?depositWalletAddress=${TEST_TON_ADDRESS}&baseCurrencyCode=ton&baseCurrencyAmount=1`,
        true,
      );

      expect(mockActions.addSavedAddress).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
    });

    it('should still process regular transfer deeplinks from in-app browser', async () => {
      await processDeeplink(`ton://transfer/${TEST_TON_ADDRESS}?amount=1&text=${TEST_COMMENT}`, true);

      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TON_ADDRESS,
          tokenId: TONCOIN.tokenId,
          amount: 1n,
          comment: TEST_COMMENT,
        }),
      );
      expect(mockActions.addSavedAddress).not.toHaveBeenCalled();
    });
  });

  describe('Air command', () => {
    it('should return false because the air command is no longer handled', async () => {
      const result = await processSelfDeeplink('mtw://air');

      expect(result).toBe(false);
    });
  });

  describe('Invalid deeplinks', () => {
    it('should return false for unknown commands', async () => {
      const result = await processSelfDeeplink('mtw://unknown-command');

      expect(result).toBe(false);
    });

    it('should return false for malformed URLs', async () => {
      const result = await processSelfDeeplink('not-a-valid-url');

      expect(result).toBe(false);
    });

    it('should handle errors gracefully', async () => {
      (getGlobal as jest.Mock).mockImplementation(() => {
        throw new Error('Test error');
      });

      const result = await processSelfDeeplink('mtw://swap');

      expect(result).toBe(false);
    });
  });

  describe('Protocol variations', () => {
    it('should handle mtw:// protocol', async () => {
      const result = await processSelfDeeplink('mtw://stake');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalled();
    });

    it('should handle https://my.tt protocol', async () => {
      const result = await processSelfDeeplink('https://my.tt/stake');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalled();
    });

    it('should handle https://go.mytonwallet.org protocol', async () => {
      const result = await processSelfDeeplink('https://go.mytonwallet.org/stake');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalled();
    });

    it('should convert http:// to https://', async () => {
      const result = await processSelfDeeplink('http://my.tt/stake');

      expect(result).toBe(true);
      expect(mockActions.startStaking).toHaveBeenCalled();
    });

    it('should pass mtw://wc pairing uri to WalletConnect', async () => {
      const result = await processDeeplink('mtw://wc?uri=wc%3Asome-session-request');

      expect(result).toBe(true);
      expect(callApi).toHaveBeenCalledWith('walletConnect_handleDeepLink', 'wc:some-session-request', false);
    });
  });
});

describe('processDeeplink TRON deeplinks', () => {
  let mockActions: Record<string, jest.Mock>;
  let mockGlobal: GlobalState;

  beforeEach(() => {
    jest.clearAllMocks();

    mockActions = {
      startSwap: jest.fn(),
      setSwapAmountOut: jest.fn(),
      showError: jest.fn(),
      openOnRampWidgetModal: jest.fn(),
      openOffRampWidgetModal: jest.fn(),
      startStaking: jest.fn(),
      openReceiveModal: jest.fn(),
      closeSettings: jest.fn(),
      openExplore: jest.fn(),
      setActiveContentTab: jest.fn(),
      openTemporaryViewAccount: jest.fn(),
      startTransfer: jest.fn(),
    };

    mockGlobal = createMockGlobalState();

    (getActions as jest.Mock).mockReturnValue(mockActions);
    (getGlobal as jest.Mock).mockReturnValue(mockGlobal);
  });

  describe('TRON (tron:) deeplinks', () => {
    it.each([
      {
        name: 'parse TRX transfer with amount',
        url: `tron:${TEST_TRON_ADDRESS}?amount=77`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRX.tokenId,
          amount: TEST_TRON_AMOUNT_77,
        },
      },
      {
        name: 'parse TRX transfer without amount',
        url: `tron:${TEST_TRON_ADDRESS}`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRX.tokenId,
        },
      },
      {
        name: 'parse TRX transfer with zero amount',
        url: `tron:${TEST_TRON_ADDRESS}?amount=0`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRX.tokenId,
          amount: 0n,
        },
      },
      {
        name: 'parse TRX transfer with decimal amount',
        url: `tron:${TEST_TRON_ADDRESS}?amount=1.5`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRX.tokenId,
          amount: 1500000n, // 1.5 TRX
        },
      },
    ])('$name', async ({ url, expected }) => {
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();

      const expectedMatcher: Record<string, unknown> = {
        toAddress: expected.toAddress,
        tokenId: expected.tokenId,
      };

      if ('amount' in expected) {
        expectedMatcher.amount = expected.amount;
      }

      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining(expectedMatcher),
      );
    });

    it('should handle invalid TRON address', async () => {
      const url = 'tron:invalid-address?amount=1';
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenId: TRX.tokenId,
          amount: 1000000n,
        }),
      );
    });

    it('should process TON deeplink correctly (not a TRON URL)', async () => {
      const url = `ton://transfer/${TEST_TON_ADDRESS}?amount=1`;
      const result = await processDeeplink(url);

      expect(result).toBe(true); // TON deeplinks are processed successfully
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TON_ADDRESS,
          tokenId: TONCOIN.tokenId,
          amount: TEST_AMOUNT,
        }),
      );
    });
  });

  describe('Tether (tether:) deeplinks', () => {
    it.each([
      {
        name: 'parse USDT TRC20 transfer with amount (mainnet)',
        url: `tether:${TEST_TRON_ADDRESS}?amount=100`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRC20_USDT_MAINNET.tokenId,
          amount: 100000000n, // 100 USDT
        },
      },
      {
        name: 'parse USDT TRC20 transfer without amount (mainnet)',
        url: `tether:${TEST_TRON_ADDRESS}`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRC20_USDT_MAINNET.tokenId,
        },
      },
      {
        name: 'parse USDT TRC20 transfer with decimal amount (mainnet)',
        url: `tether:${TEST_TRON_ADDRESS}?amount=50.5`,
        expected: {
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRC20_USDT_MAINNET.tokenId,
          amount: 50500000n, // 50.5 USDT
        },
      },
    ])('$name', async ({ url, expected }) => {
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();

      const expectedMatcher: Record<string, unknown> = {
        toAddress: expected.toAddress,
        tokenId: expected.tokenId,
      };

      if ('amount' in expected) {
        expectedMatcher.amount = expected.amount;
      }

      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining(expectedMatcher),
      );
    });

    it('should use testnet USDT when isTestnet is true', async () => {
      mockGlobal.settings.isTestnet = true;
      const url = `tether:${TEST_TRON_ADDRESS}?amount=10`;
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          toAddress: TEST_TRON_ADDRESS,
          tokenId: TRC20_USDT_TESTNET.tokenId,
          amount: 10000000n,
        }),
      );
    });

    it('should show error for unsupported parameters', async () => {
      const url = `tether:${TEST_TRON_ADDRESS}?amount=1&label=test`;
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unsupported_deeplink_parameter',
      });
    });

    it('should show error for unsupported parameters in tron: deeplink', async () => {
      const url = `tron:${TEST_TRON_ADDRESS}?amount=1&unsupported=value`;
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$unsupported_deeplink_parameter',
      });
    });

    it('should handle invalid TRON address', async () => {
      const url = 'tether:invalid-address?amount=1';
      const result = await processDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenId: TRC20_USDT_MAINNET.tokenId,
          amount: 1000000n,
        }),
      );
    });
  });
});

describe('processSelfDeeplink Transaction command', () => {
  let mockActions: Record<string, jest.Mock>;
  let mockGlobal: GlobalState;
  let mockActivities: any[];

  beforeEach(() => {
    jest.clearAllMocks();

    mockActions = {
      showError: jest.fn(),
      openTransactionInfo: jest.fn(),
      openTemporaryViewAccount: jest.fn(),
    };

    mockGlobal = createMockGlobalState();
    mockActivities = [{
      kind: 'transaction',
      fromAddress: 'EQAIsixsrb93f9kDyplo_bK5OdgW5r0WCcIJZdGOUG1B282S',
      txId: 'mock-tx-id',
    }];

    (getActions as jest.Mock).mockReturnValue(mockActions);
    (getGlobal as jest.Mock).mockReturnValue(mockGlobal);
    (callApi as jest.Mock).mockImplementation((method: string) => {
      if (method === 'fetchTransactionById') {
        return Promise.resolve(mockActivities);
      }
      return undefined;
    });
  });

  describe('TON transaction links', () => {
    it('should open transaction info for valid TON transaction', async () => {
      const txId = '+YqE7Rejq4CIwK+2UyEgdnSdPwyaYV23wFJd9T6cTxw=';
      const result = await processSelfDeeplink(`mtw://tx/ton/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: mockActivities,
      });
    });

    it('should decode URL-encoded transaction ID', async () => {
      const txId = '+YqE7Rejq4CIwK+2UyEgdnSdPwyaYV23wFJd9T6cTxw=';
      const encodedTxId = encodeURIComponent(txId);
      const result = await processSelfDeeplink(`https://my.tt/tx/ton/${encodedTxId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: mockActivities,
      });
    });

    it('should handle transaction with special characters in ID', async () => {
      const txId = 'CAm70iims+RRf4Xe7r7jIWJd9Jk03AzFmUOntM/aK7U=';
      const result = await processSelfDeeplink(`mtw://tx/ton/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: mockActivities,
      });
    });

    it('should return true and show error when transaction is not found', async () => {
      (callApi as jest.Mock).mockImplementation((method: string) => {
        if (method === 'fetchTransactionById') {
          return Promise.resolve([]);
        }
        return undefined;
      });

      const result = await processSelfDeeplink('mtw://tx/ton/nonexistent-tx-id');

      expect(result).toBe(true);
      expect(mockActions.showError).toHaveBeenCalledWith({ error: '$transaction_not_found' });
      expect(mockActions.openTransactionInfo).not.toHaveBeenCalled();
    });
  });

  describe('TRON transaction links', () => {
    it('should open transaction info for valid TRON transaction', async () => {
      const txId = 'a73f1e0711d6b75ea547791dda39655de1264c8bd92bc57a2710fc49651a988c';
      const result = await processSelfDeeplink(`mtw://tx/tron/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'tron',
        activities: mockActivities,
      });
    });

    it('should handle TRON transaction with https://my.tt protocol', async () => {
      const txId = 'e4ef5753570a58e06ee3585bb4027820cadf1e97e3b29a22871961d0c0ac6275';
      const result = await processSelfDeeplink(`https://my.tt/tx/tron/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'tron',
        activities: mockActivities,
      });
    });
  });

  describe('Invalid transaction links', () => {
    it('should return false for invalid chain and show error', async () => {
      const result = await processSelfDeeplink('mtw://tx/banana/zzz');

      expect(result).toBe(false);
      expect(mockActions.openTransactionInfo).not.toHaveBeenCalled();
      expect(mockActions.showError).toHaveBeenCalledWith({ error: '$unsupported_chain' });
    });

    it('should return false for missing txId', async () => {
      const result = await processSelfDeeplink('mtw://tx/ton');

      expect(result).toBe(false);
      expect(mockActions.openTransactionInfo).not.toHaveBeenCalled();
    });

    it('should return false for missing chain', async () => {
      const result = await processSelfDeeplink('mtw://tx');

      expect(result).toBe(false);
      expect(mockActions.openTransactionInfo).not.toHaveBeenCalled();
    });

    it('should return false for empty txId', async () => {
      const result = await processSelfDeeplink('mtw://tx/ton/');

      expect(result).toBe(false);
      expect(mockActions.openTransactionInfo).not.toHaveBeenCalled();
    });
  });

  describe('Protocol variations', () => {
    it('should handle mtw:// protocol', async () => {
      const txId = 'testTxId123';
      const result = await processSelfDeeplink(`mtw://tx/ton/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: mockActivities,
      });
    });

    it('should handle https://my.tt protocol', async () => {
      const txId = 'testTxId456';
      const result = await processSelfDeeplink(`https://my.tt/tx/ton/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: mockActivities,
      });
    });
  });

  describe('Explorer mode', () => {
    let explorer: jest.ReplaceProperty<boolean>;

    beforeEach(() => {
      explorer = jest.replaceProperty(config, 'IS_EXPLORER', true);
    });

    afterEach(() => {
      explorer.restore();
    });

    it('should open the wallet of the sender the activities are parsed for', async () => {
      const txId = 'a73f1e0711d6b75ea547791dda39655de1264c8bd92bc57a2710fc49651a988c';
      mockActivities = [{
        kind: 'transaction',
        fromAddress: TEST_TRON_ADDRESS,
        toAddress: 'TUJms3bkyD87nFbRXWEidSoU5tc3Hvwkqb',
        isIncoming: false,
      }];

      const result = await processSelfDeeplink(`https://my.tt/tx/tron/${txId}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
        addressByChain: { tron: TEST_TRON_ADDRESS },
      });
      expect(callApi).toHaveBeenCalledTimes(1);
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'tron',
        activities: mockActivities,
      });
    });

    it('should open the wallet the activities are parsed for and hide tiny transfers as its history does', async () => {
      const txId = '7L5W9sxhKIhl/N0aXP6CEXaBxLF6p2wRlMRkD9d2G/U=';
      const tinyIncomingTransfer = {
        kind: 'transaction',
        tokenId: TONCOIN.tokenId,
        amount: 964669n,
        fromAddress: 'EQCeimEuQx6sEw64-4L8s3_lEEfnuw5EI-MJCcuUSjZhdsP3',
        toAddress: TEST_TON_ADDRESS,
        isIncoming: true,
      };
      const tokenTransfer = {
        kind: 'transaction',
        tokenId: TON_USDT_MAINNET.tokenId,
        amount: -1840163920n,
        fromAddress: TEST_TON_ADDRESS,
        toAddress: 'UQAWHBhdRcIWKIdCu3ceR6lFhAtE8_Ycx6ODKY_iyNMGIVcQ',
        isIncoming: false,
      };
      mockActivities = [tinyIncomingTransfer, tokenTransfer];

      const result = await processSelfDeeplink(`https://my.tt/tx/ton/${encodeURIComponent(txId)}`);

      expect(result).toBe(true);
      expect(mockActions.openTemporaryViewAccount).toHaveBeenCalledWith({
        addressByChain: { ton: Address.parse(TEST_TON_ADDRESS).toRawString() },
      });
      expect(mockActions.openTransactionInfo).toHaveBeenCalledWith({
        txId,
        chain: 'ton',
        activities: [tokenTransfer],
      });
    });
  });
});

describe('getDeeplinkFromLocation', () => {
  const mockLocation = (pathname: string, search: string) => {
    window.history.replaceState({}, '', `${pathname}${search}`);
  };

  it.each([
    {
      name: 'return undefined for root path without search params',
      pathname: '/',
      search: '',
      expected: undefined,
    },
    {
      name: 'handle swap command with query params',
      pathname: '/swap',
      search: '?in=toncoin&out=ton-usdt&amount=100',
      expected: 'mtw://swap?in=toncoin&out=ton-usdt&amount=100',
    },
    {
      name: 'handle transfer command with address',
      pathname: `/transfer/${TEST_TON_ADDRESS}`,
      search: '?amount=1&text=Hello',
      expected: `mtw://transfer/${TEST_TON_ADDRESS}?amount=1&text=Hello`,
    },
    {
      name: 'handle root path with search params only',
      pathname: '/',
      search: '?foo=bar',
      expected: 'mtw://?foo=bar',
    },
    {
      name: 'handle tx command with chain and txId',
      pathname: '/tx/ton/testTxId123',
      search: '',
      expected: 'mtw://tx/ton/testTxId123',
    },
    {
      name: 'handle view command with addresses',
      pathname: '/view/',
      search: `?ton=${TEST_TON_ADDRESS}`,
      expected: `mtw://view/?ton=${TEST_TON_ADDRESS}`,
    },
    {
      name: 'handle receive command',
      pathname: '/receive',
      search: '',
      expected: 'mtw://receive',
    },
  ])('should $name', ({ pathname, search, expected }) => {
    mockLocation(pathname, search);

    const result = getDeeplinkFromLocation();

    expect(result).toBe(expected);
  });
});

describe('View-only mode deeplink blocking', () => {
  let mockActions: Record<string, jest.Mock>;
  let mockGlobal: GlobalState;

  beforeEach(() => {
    jest.clearAllMocks();

    mockActions = {
      startSwap: jest.fn(),
      setSwapAmountOut: jest.fn(),
      showError: jest.fn(),
      openOnRampWidgetModal: jest.fn(),
      openOffRampWidgetModal: jest.fn(),
      startStaking: jest.fn(),
      startTransfer: jest.fn(),
      closeSettings: jest.fn(),
      openExplore: jest.fn(),
      setActiveContentTab: jest.fn(),
      openReceiveModal: jest.fn(),
      openTemporaryViewAccount: jest.fn(),
      showTokenActivity: jest.fn(),
      addSavedAddress: jest.fn(),
      switchToAgent: jest.fn(),
      switchToMarket: jest.fn(),
      openSettingsWithState: jest.fn(),
      openLoadingOverlay: jest.fn(),
      closeLoadingOverlay: jest.fn(),
    };

    mockGlobal = {
      ...createMockGlobalState(),
      accounts: {
        byId: {
          'test-account-id': {
            title: 'View Account',
            type: 'view',
            byChain: {
              ton: {
                address: TEST_TON_ADDRESS,
              },
              tron: {
                address: TEST_TRON_ADDRESS,
              },
            },
          },
        },
      },
    };

    (getActions as jest.Mock).mockReturnValue(mockActions);
    (getGlobal as jest.Mock).mockReturnValue(mockGlobal);
  });

  it('parses Send form inputs in view-only mode without authorizing a transfer', () => {
    const params = parseDeeplinkTransferParams(
      `mtw://send/ton:${TEST_TON_ADDRESS}?amount=1250000000&text=Hello`, getGlobal(),
    );
    expect(params).toMatchObject({
      tokenId: TONCOIN.tokenId, toAddress: TEST_TON_ADDRESS, amount: 1250000000n, comment: 'Hello',
    });
    expect(params).not.toHaveProperty('error');
    expect(mockActions.startTransfer).not.toHaveBeenCalled();
  });

  it('does not capture a signing link rejected in view-only mode', async () => {
    expect(await processSelfDeeplink('https://my.tt/send?utm_source=partner')).toBe(false);
    expect(callApi).not.toHaveBeenCalledWith('captureInstallAttribution', expect.anything());
  });

  describe('processSelfDeeplink blocks signing commands', () => {
    it.each([
      { name: 'Swap', url: 'mtw://swap' },
      { name: 'BuyWithCrypto', url: 'mtw://buy-with-crypto' },
      { name: 'BuyWithCard', url: 'mtw://buy-with-card' },
      { name: 'SellOnCard', url: 'mtw://sell-on-card' },
      { name: 'Stake', url: 'mtw://stake' },
      { name: 'Multisend', url: 'mtw://multisend' },
      { name: 'Transfer', url: `mtw://transfer/${TEST_TON_ADDRESS}?amount=1` },
      { name: 'Offramp', url: 'mtw://offramp?depositWalletAddress=addr&baseCurrencyCode=ton' },
      { name: 'Receive', url: 'mtw://receive' },
    ])('should block $name in view-only mode', async ({ url }) => {
      const result = await processSelfDeeplink(url);

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
    });

    it('should not call startSwap in view-only mode', async () => {
      await processSelfDeeplink('mtw://swap');
      expect(mockActions.startSwap).not.toHaveBeenCalled();
    });

    it('should not call addSavedAddress for offramp in view-only mode', async () => {
      await processSelfDeeplink('mtw://offramp?depositWalletAddress=addr&baseCurrencyCode=ton');
      expect(mockActions.addSavedAddress).not.toHaveBeenCalled();
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
    });
  });

  describe('processSelfDeeplink allows read-only commands', () => {
    it.each([
      { name: 'Agent', url: 'mtw://agent' },
      { name: 'Market', url: 'mtw://market' },
      { name: 'Settings', url: 'mtw://settings/appearance' },
    ])('should allow $name in view-only mode', async ({ url }) => {
      const result = await processSelfDeeplink(url);

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
    });

    it('should open a Futures market in view-only mode', async () => {
      mockActions.switchToFutures = jest.fn();
      mockActions.openFuturesMarket = jest.fn();
      mockGlobal.accounts!.byId['test-account-id'].byChain.arbitrum = { address: TEST_EVM_ADDRESS };

      const result = await processSelfDeeplink('mtw://futures/hyperliquid%3Ahl%3ABTC');

      expect(result).toBe(true);
      expect(mockActions.showError).not.toHaveBeenCalled();
      expect(mockActions.switchToFutures).toHaveBeenCalled();
      expect(mockActions.openFuturesMarket).toHaveBeenCalledWith({ assetId: 'hyperliquid:hl:BTC' });
    });

    it('opens Wallet Versions of a saved view wallet but not of a temporary one', async () => {
      const version = { version: 'W5', address: TEST_TON_ADDRESS } as ApiWalletWithVersionInfo;
      mockGlobal.walletVersions = { byId: { 'test-account-id': [version] } };

      expect(await processSelfDeeplink('mtw://settings/wallet-versions')).toBe(true);
      expect(mockActions.openSettingsWithState).toHaveBeenCalledWith({ state: SettingsState.WalletVersions });

      mockActions.openSettingsWithState.mockClear();
      mockGlobal.accounts!.byId['test-account-id'].isTemporary = true;

      expect(await processSelfDeeplink('mtw://settings/wallet-versions')).toBe(false);
      expect(mockActions.openSettingsWithState).not.toHaveBeenCalled();
    });
  });

  describe('processDeeplink blocks transfer protocols', () => {
    it('should block ton:// transfer in view-only mode', async () => {
      const result = await processDeeplink(`ton://transfer/${TEST_TON_ADDRESS}?amount=1`);

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
    });

    it('should block ton://transfer widget shortcut in view-only mode', async () => {
      const result = await processDeeplink('ton://transfer');

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
      expect(mockActions.startTransfer).not.toHaveBeenCalled();
    });

    it('should block tron: transfer in view-only mode', async () => {
      const result = await processDeeplink(`tron:${TEST_TRON_ADDRESS}?amount=77`);

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
    });

    it('should block tether: transfer in view-only mode', async () => {
      const result = await processDeeplink(`tether:${TEST_TRON_ADDRESS}?amount=10`);

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
    });
  });

  describe('processDeeplink blocks dapp connector protocols', () => {
    it.each([
      { name: 'TonConnect (tc://)', url: 'tc://some-dapp-request' },
      { name: 'WalletConnect (wc:)', url: 'wc:some-session-request' },
    ])('should block $name in view-only mode', async ({ url }) => {
      const result = await processDeeplink(url);

      expect(result).toBe(false);
      expect(mockActions.showError).toHaveBeenCalledWith({
        error: '$action_not_available_view_mode',
      });
      expect(mockActions.openLoadingOverlay).not.toHaveBeenCalled();
    });
  });
});
