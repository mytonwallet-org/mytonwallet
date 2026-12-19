import '../../../../../tests/initFakeTimers';
import '../../../../global/actions/api/staking';
import '../../../../global/actions/ui/cards';
import '../../../../global/actions/ui/dapps';
import '../../../../global/actions/ui/misc';

import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../../../global';

import type { ApiCardsInfo, ApiInfoBannerPromotion } from '../../../../api/types';
import { MintCardState, StakingState } from '../../../../global/types';

import { INITIAL_STATE } from '../../../../global/initialState';

import HomeBanners from './HomeBanners';

const ACCOUNT_ID = '0-mainnet';
const URL = 'https://news.mywallet.io/posts?a=2#original';
const MINT = buildBanner('office-mint', { title: 'See cards', onClickAction: 'openMintCardModal' });
const NEWS = buildBanner('office-news', { title: 'Read', onClickAction: 'openInAppBrowser', url: URL });
const EARN = buildBanner('restake', { title: 'Earn', onClickAction: 'openEarn' });

describe('HomeBanners', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(1000);
    root.remove();
  });

  it('opens the in-app browser with the original fragment and no wallet context', async () => {
    await renderBanners([NEWS]);
    expect(root.textContent).toContain('$mint_card_result');
    await clickBanner();
    expect(getGlobal().currentBrowserOptions?.url).toBe(URL);
    expect(getGlobal().currentStaking.state).toBe(StakingState.None);
  });

  it('opens the initial mint screen only', async () => {
    await renderBanners([MINT]);
    await clickBanner();
    expect(getGlobal().currentMintCard).toEqual({ state: MintCardState.Initial });
  });

  it('ignores a tap after an account change before re-render', async () => {
    await renderBanners([MINT]);
    setGlobal({ ...getGlobal(), currentAccountId: '1-mainnet' });
    await clickBanner();
    expect(getGlobal().currentMintCard).toBeUndefined();
    expect(getGlobal().currentStaking.state).toBe(StakingState.None);
  });

  it('hides restricted mint and store, keeps Earn and dismisses only the tapped banner', async () => {
    const store = buildBanner('office-update', { title: 'Update', onClickAction: 'openAppStore' });
    await renderBanners([MINT, store, NEWS, EARN], true);
    expect(root.textContent).toContain('Read');
    root.querySelector<HTMLElement>('[aria-label="Close"]')!.click();
    await jest.advanceTimersByTimeAsync(500);
    expect(getGlobal().currentBrowserOptions).toBeUndefined();
    expect(root.textContent).toContain('Earn');
    await clickBanner();
    expect(getGlobal().currentStaking.state).toBe(StakingState.StakeInitial);
  });

  async function renderBanners(home: ApiInfoBannerPromotion[], isNftBuyingDisabled = false) {
    setGlobal({
      ...INITIAL_STATE,
      currentAccountId: ACCOUNT_ID,
      restrictions: { ...INITIAL_STATE.restrictions, isNftBuyingDisabled },
      accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'EQ-account' } } } } },
      byAccountId: { [ACCOUNT_ID]: {
        config: { cardsInfo: { gold: { all: 20, notMinted: 4, price: 1 } } as ApiCardsInfo },
        banners: { home, staking: [] },
      } },
    });
    TeactDOM.render(<HomeBanners onHeightChange={jest.fn()} />, root);
    await jest.advanceTimersByTimeAsync(100);
  }

  async function clickBanner() {
    root.querySelector('button')!.click();
    await jest.advanceTimersByTimeAsync(100);
  }
});

function buildBanner(id: string, actionButton: ApiInfoBannerPromotion['infoBanner']['actionButton']) {
  return {
    id, kind: 'infoBanner', infoBanner: { title: '$mint_card_result', description: 'Details', actionButton },
  } satisfies ApiInfoBannerPromotion;
}
