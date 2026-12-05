import type { GlobalState } from '../types';

import { ETH, TRC20_USDT_MAINNET } from '../../config';
import { getSwapEstimateResetParams } from '../helpers/swap';
import { INITIAL_STATE } from '../initialState';
import { selectCurrentCexProviderName } from './swap';

describe('selectCurrentCexProviderName', () => {
  it('names the provider of a cross-chain estimate', () => {
    expect(selectCurrentCexProviderName(buildGlobal({ route: 'cex', currentCexLabel: 'near-intents' })))
      .toBe('NEAR Intents');
  });

  it('names the provider the estimate gives', () => {
    expect(selectCurrentCexProviderName(buildGlobal({
      route: 'cex', currentCexLabel: 'changelly', currentCexProviderName: 'Changelly Pro',
    }))).toBe('Changelly Pro');
  });

  it('names no provider once the estimate of a cross-chain swap is lost', () => {
    const global = buildGlobal({
      tokenInId: ETH.tokenId,
      tokenOutId: TRC20_USDT_MAINNET.tokenId,
      route: 'cex',
      currentCexLabel: 'changelly',
      currentCexProviderName: 'Changelly',
    });

    expect(selectCurrentCexProviderName({
      ...global,
      currentSwap: { ...global.currentSwap, ...getSwapEstimateResetParams(global) },
    })).toBeUndefined();
  });

  it('names no provider for an on-chain estimate', () => {
    expect(selectCurrentCexProviderName(buildGlobal({
      route: 'dex', currentCexLabel: 'changelly', currentCexProviderName: 'Changelly',
    }))).toBeUndefined();
  });
});

function buildGlobal(currentSwap: Partial<GlobalState['currentSwap']>): GlobalState {
  return {
    ...INITIAL_STATE,
    currentSwap: { ...INITIAL_STATE.currentSwap, ...currentSwap },
  };
}
