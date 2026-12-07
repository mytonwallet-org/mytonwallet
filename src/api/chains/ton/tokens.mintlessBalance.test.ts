import * as fetchUtils from '../../../util/fetch';
import * as tonCore from './util/tonCore';
import * as tokensCache from '../../common/tokens';
import { getTokenBalanceWithMintless } from './tokens';
import * as wallet from './wallet';

const OWNER_ADDRESS = `0:${'1'.repeat(64)}`;
const TOKEN_WALLET_ADDRESS = `0:${'2'.repeat(64)}`;
const TOKEN_ADDRESS = `0:${'3'.repeat(64)}`;
const MINTLESS_TOKEN = {
  tokenAddress: TOKEN_ADDRESS,
  customPayloadApiUrl: 'https://mintless.example',
} as ReturnType<typeof tokensCache.getTokenByAddress>;

describe('getTokenBalanceWithMintless', () => {
  beforeEach(() => {
    jest.spyOn(tokensCache, 'getTokenByAddress').mockReturnValue(undefined);
    jest.spyOn(tonCore, 'resolveTokenWalletAddress').mockResolvedValue(TOKEN_WALLET_ADDRESS);
    jest.spyOn(wallet, 'isAddressInitialized').mockResolvedValue(true as never);
    jest.spyOn(tonCore, 'getTokenBalance').mockResolvedValue(123n);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads a token missing from the token cache as a regular jetton', async () => {
    jest.replaceProperty(tokensCache.tokensPreload, 'promise', Promise.resolve());

    await expect(getTokenBalanceWithMintless('mainnet', OWNER_ADDRESS, TOKEN_ADDRESS)).resolves.toBe(123n);
  });

  it('waits for the stored token cache before judging a token missing', async () => {
    let resolvePreload!: () => void;
    jest.replaceProperty(tokensCache.tokensPreload, 'promise', new Promise<void>((resolve) => {
      resolvePreload = resolve;
    }));
    jest.spyOn(tokensCache, 'getTokenByAddress').mockReturnValueOnce(undefined).mockReturnValue(MINTLESS_TOKEN);
    jest.spyOn(wallet, 'isAddressInitialized').mockResolvedValue(false as never);
    jest.spyOn(fetchUtils, 'fetchJsonWithProxy').mockResolvedValue({
      custom_payload: '',
      state_init: '',
      compressed_info: { amount: '500', start_from: '0', expired_at: String(Math.floor(Date.now() / 1000) + 3600) },
    });
    let isSettled = false;

    const balance = getTokenBalanceWithMintless('mainnet', OWNER_ADDRESS, TOKEN_ADDRESS).finally(() => {
      isSettled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(isSettled).toBe(false);
    expect(wallet.isAddressInitialized).not.toHaveBeenCalled();

    resolvePreload();

    await expect(balance).resolves.toBe(500n);
  });
});
