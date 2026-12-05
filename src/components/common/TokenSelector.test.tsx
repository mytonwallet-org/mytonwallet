import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../global';

import type { GlobalState } from '../../global/types';

import { ARBITRUM, ARBITRUM_USDC_MAINNET } from '../../config';
import { INITIAL_STATE } from '../../global/initialState';
import { buildUserTokenFromTokenInfo } from '../../global/selectors';
import { fromDecimal } from '../../util/decimals';

import TokenSelector from './TokenSelector';

jest.mock('../../config', () => ({ ...jest.requireActual('../../config'), SHOULD_RENDER_TEST_IDS: true }));
jest.mock('../../global', () => ({
  ...jest.requireActual('../../global'),
  getActions: () => new Proxy({}, { get: () => jest.fn() }),
}));

const ACCOUNT_ID = '0-mainnet';
const USDC_BALANCE = fromDecimal('25', ARBITRUM_USDC_MAINNET.decimals);

describe('TokenSelector', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    setGlobal({
      ...INITIAL_STATE,
      settings: { ...INITIAL_STATE.settings, animationLevel: 0 },
      currentAccountId: ACCOUNT_ID,
      accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { arbitrum: { address: '0x1' } } } } },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [ARBITRUM_USDC_MAINNET.tokenId]: USDC_BALANCE } } },
      } as GlobalState['byAccountId'],
      currentSwap: { ...INITIAL_STATE.currentSwap, tokenOutId: ARBITRUM_USDC_MAINNET.tokenId },
    });
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(1000);
    root.remove();
  });

  it.each([
    ['token ids', () => ({ tokenIds: [ARBITRUM_USDC_MAINNET.tokenId] })],
    ['account tokens', () => ({ accountTokens: [buildUsdcToken()] })],
  ])('offers a token of its own list of %s that the last swap bought', async (_, buildListProps) => {
    const handleTokenSelect = jest.fn();
    await renderSelector({ ...buildListProps(), tradeDirection: 'buy', onTokenSelect: handleTokenSelect });

    getUsdcRow()?.click();

    expect(handleTokenSelect).toHaveBeenCalledWith(
      expect.objectContaining({ tokenId: ARBITRUM_USDC_MAINNET.tokenId, chain: 'arbitrum' }),
    );
  });

  it('picks a token with Enter', async () => {
    const handleTokenSelect = jest.fn();
    await renderSelector({
      accountTokens: [buildUsdcToken()], tradeDirection: 'buy', onTokenSelect: handleTokenSelect,
    });

    getUsdcRow()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(handleTokenSelect).toHaveBeenCalledWith(
      expect.objectContaining({ tokenId: ARBITRUM_USDC_MAINNET.tokenId }),
    );
  });

  it('names the network of each token in the Pay With list', async () => {
    await renderSelector({ accountTokens: [buildUsdcToken()], tradeDirection: 'buy' });

    expect(getUsdcRow()?.textContent).toContain('Arbitrum');
  });

  it('lists the account tokens without a balance below the funded ones in Pay With', async () => {
    const handleTokenSelect = jest.fn();
    await renderSelector({
      accountTokens: [buildEthToken(), buildUsdcToken()], tradeDirection: 'buy', onTokenSelect: handleTokenSelect,
    });

    expect(getRowTokenIds()).toEqual([ARBITRUM_USDC_MAINNET.tokenId, ARBITRUM.tokenId]);

    getRow(ARBITRUM.tokenId)?.click();

    expect(handleTokenSelect).toHaveBeenCalledWith(expect.objectContaining({ tokenId: ARBITRUM.tokenId }));
  });

  it('leaves the tokens without a balance out of a Pay With list of token ids', async () => {
    await renderSelector({ tokenIds: [ARBITRUM.tokenId, ARBITRUM_USDC_MAINNET.tokenId], tradeDirection: 'buy' });

    expect(getRowTokenIds()).toEqual([ARBITRUM_USDC_MAINNET.tokenId]);
  });

  it('offers no Settings link in a list of account tokens', async () => {
    await renderSelector({ accountTokens: [buildUsdcToken()] });

    expect(root.textContent).not.toContain('Settings');
  });

  it('clears the search on the way back', async () => {
    const handleBack = jest.fn();
    await renderSelector({ accountTokens: [buildUsdcToken()], onBack: handleBack });
    await search('zzz');

    Array.from(root.querySelectorAll('button')).find(({ textContent }) => textContent === 'Back')!.click();
    await jest.advanceTimersByTimeAsync(300);

    expect(handleBack).toHaveBeenCalled();
    expect(root.querySelector('input')!.value).toBe('');
  });

  it('takes the rows of the list a search replaced out of the keyboard order', async () => {
    await renderSelector({ accountTokens: [buildUsdcToken()] });

    await search('USD');

    const usdcRows = Array.from(root.querySelectorAll<HTMLElement>('[role="button"]'))
      .filter(({ textContent }) => textContent?.startsWith('USD Coin'));
    expect(usdcRows.map(({ tabIndex }) => tabIndex).sort()).toEqual([-1, 0]);
  });

  async function search(query: string) {
    const input = root.querySelector('input')!;
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await jest.advanceTimersByTimeAsync(300);
  }

  async function renderSelector(props: Partial<React.ComponentProps<typeof TokenSelector>>) {
    TeactDOM.render(
      <TokenSelector
        isActive
        onTokenSelect={jest.fn()}
        onBack={jest.fn()}
        onClose={jest.fn()}
        {...props}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  function getRowTokenIds() {
    return getRows().map((row) => row.dataset.value);
  }

  function getRow(tokenId: string) {
    return getRows().find((row) => row.dataset.value === tokenId);
  }

  function getRows() {
    return Array.from(root.querySelectorAll<HTMLElement>('[role="button"][data-value]'));
  }

  function getUsdcRow() {
    return Array.from(root.querySelectorAll('span'))
      .find(({ textContent }) => textContent === 'USD Coin')
      ?.closest<HTMLElement>('[role="button"]');
  }
});

function buildUsdcToken() {
  const { tokenInfo, settings, currencyRates } = getGlobal();

  return buildUserTokenFromTokenInfo(
    tokenInfo.byTokenId[ARBITRUM_USDC_MAINNET.tokenId], USDC_BALANCE, settings.baseCurrency, currencyRates,
  );
}

function buildEthToken() {
  const { tokenInfo, settings, currencyRates } = getGlobal();

  return buildUserTokenFromTokenInfo(tokenInfo.byTokenId[ARBITRUM.tokenId], 0n, settings.baseCurrency, currencyRates);
}
