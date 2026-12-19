// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { setGlobal } from '../../global';

import type { ApiBalanceByTokenId, ApiCardInfo } from '../../api/types';

import { INITIAL_STATE } from '../../global/initialState';

import { ACTIVE_SLIDE_CLASS_NAME, TO_SLIDE_CLASS_NAME } from '../ui/Transition';
import CardRoster, { MAP_CARD_TYPE_TO_NAME } from './CardRoster';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../global', () => {
  function getActions() {
    return new Proxy(mockActions, {
      get: (actions, name: string) => (actions[name] ??= jest.fn()),
    });
  }

  return { ...jest.requireActual('../../global'), getActions };
});
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string, values?: Record<string, string>) => (
    key.replace(/%(\w+)%/g, (placeholder, name: string) => values?.[name] ?? placeholder)
  ), { code: 'en', isRtl: false }),
}));

const ACCOUNT_ID = '0-mainnet';
const TON_TOKEN_ID = 'ton:native';
const MY_ADDRESS = 'EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w';
const MY_TOKEN_ID = `ton:${MY_ADDRESS}`;
const USDT_ADDRESS = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const USDT_TOKEN_ID = `ton:${USDT_ADDRESS}`;
const USDE_ADDRESS = 'EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f';
const ONE_TON = 1_000_000_000n;
const USDT_TIER: ApiCardInfo = { all: 100, notMinted: 10, price: 19.99, tokenAddress: USDT_ADDRESS };
const SILVER_TIER: ApiCardInfo = { ...USDT_TIER, price: 49.99 };

describe('CardRoster', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('disables an empty tier without declaring the sale over before the final wave', async () => {
    await renderRoster({ ...USDT_TIER, all: 0, notMinted: 0, isAwaitingWave: true }, {});

    expect(getMintButton().disabled).toBe(true);
    expect(getMintButton().textContent).toBe('Unavailable');
    expect(root.textContent).toContain('Standard Card0 left');
  });

  it('shows the exact GRAM quote and accepts the price plus the network fee', async () => {
    await renderRoster({ all: 10, notMinted: 1, price: 1.234567891, paymentTokenId: TON_TOKEN_ID }, {
      [TON_TOKEN_ID]: 1_249_567_891n,
    });
    expect(getMintButton().textContent).toBe('Upgrade for 1.234567891 GRAM');
    getMintButton().click();
    expect(mockActions.startCardMinting).toHaveBeenCalledWith({
      type: 'standard', tokenId: TON_TOKEN_ID, amount: 1_234_567_891n,
    });
  });

  it.each([0n, ONE_TON, 1_014_999_999n])('asks for a GRAM top-up on a short balance of %s', async (balance) => {
    await renderRoster({ all: 10, notMinted: 1, price: 1, paymentTokenId: TON_TOKEN_ID }, {
      [TON_TOKEN_ID]: balance, [USDT_TOKEN_ID]: 100_000_000n,
    });
    getMintButton().click();
    expect(mockActions.showDialog).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Please top up your GRAM balance.',
    }));
    expect(mockActions.startSwap).not.toHaveBeenCalled();
    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
  });

  it('pays a USD₮ tier from the USD₮ balance', async () => {
    await renderRoster(USDT_TIER, { [USDT_TOKEN_ID]: 19_990_000n, [MY_TOKEN_ID]: 0n });

    expect(getMintButton().textContent).toBe('Upgrade for 19.99 USD₮');

    getMintButton().click();

    expect(mockActions.startCardMinting).toHaveBeenCalledWith({
      type: 'standard', tokenId: USDT_TOKEN_ID, amount: 19_990_000n,
    });
    expect(mockActions.startSwap).not.toHaveBeenCalled();
  });

  it('buys the missing USD₮ for a USD₮ tier, however much MY the account holds', async () => {
    await renderRoster(
      { ...USDT_TIER, price: 10 },
      { [USDT_TOKEN_ID]: 4_000_000n, [MY_TOKEN_ID]: 1_000_000_000_000n },
    );

    getMintButton().click();

    expect(mockActions.startSwap).toHaveBeenCalledWith({
      tokenInId: TON_TOKEN_ID, tokenOutId: USDT_TOKEN_ID, mintCardType: 'standard', mintCardTokenId: USDT_TOKEN_ID,
    });
    expect(mockActions.setSwapAmountOut).toHaveBeenCalledWith({ amount: '6.3' });
    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
  });

  it.each([
    ['names no token', { all: 100, notMinted: 10, price: 100 }],
    // eslint-disable-next-line no-null/no-null -- the backend may send null for a tier that names no token
    ['names a null token', { ...USDT_TIER, tokenAddress: null as unknown as string }],
    ['names MY', { ...USDT_TIER, price: 100, tokenAddress: MY_ADDRESS }],
    ['names another jetton', { ...USDT_TIER, tokenAddress: USDE_ADDRESS }],
    ['has a negative price', { ...USDT_TIER, price: -19.99 }],
    ['has its price as a numeric string', { ...USDT_TIER, price: '19.99' as unknown as number }],
    ['has its price as text', { ...USDT_TIER, price: 'free' as unknown as number }],
  ])('keeps a tier that %s unavailable', async (_, cardInfo) => {
    await renderRoster(cardInfo, { [USDT_TOKEN_ID]: 100_000_000n, [MY_TOKEN_ID]: 100_000_000_000_000n });

    expect(getMintButton().textContent).toBe('Unavailable');
    expect(getMintButton().disabled).toBe(true);

    getMintButton().click();

    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
    expect(mockActions.startSwap).not.toHaveBeenCalled();
  });

  it('moves to the next tier on the arrow', async () => {
    await renderRoster(USDT_TIER, { [USDT_TOKEN_ID]: 100_000_000n }, { silver: SILVER_TIER });

    await clickArrow('Next');

    expect(getShownCardName()).toBe('Silver Card');
  });

  // The answer of the gasless check opens the confirmation of the pressed tier. With biometrics, which prompt at once,
  // it could be paid for while the user believes another tier was chosen.
  it.each(['Next', 'Previous'])('keeps the pressed tier on screen on the %s arrow while its mint is checked', async (
    arrow,
  ) => {
    await renderRoster(USDT_TIER, { [USDT_TOKEN_ID]: 100_000_000n }, { silver: SILVER_TIER, black: SILVER_TIER }, true);

    await clickArrow(arrow);

    expect(getShownCardName()).toBe('Standard Card');
    expect(getArrow(arrow).disabled).toBe(true);
  });

  async function renderRoster(
    standardCardInfo: ApiCardInfo,
    balances: ApiBalanceByTokenId,
    otherCardsInfo?: Record<string, ApiCardInfo>,
    isMinting?: boolean,
  ) {
    setGlobal({
      ...INITIAL_STATE,
      ...(isMinting && { currentMintCard: { isLoading: true } }),
      currentAccountId: ACCOUNT_ID,
      accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'EQ-account' } } } } },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [TON_TOKEN_ID]: ONE_TON, ...balances } } },
      },
    });
    TeactDOM.render(<CardRoster cardsInfo={{ standard: standardCardInfo, ...otherCardsInfo } as never} />, root);
    await jest.advanceTimersByTimeAsync(100);
  }

  function getArrow(label: string) {
    return root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  }

  async function clickArrow(label: string) {
    getArrow(label).click();
    await jest.advanceTimersByTimeAsync(100);
  }

  // The roster renders the next slide ahead of time, so only the active one counts. Jsdom never ends the transition's
  // animation, so the slide it moves to stays marked as such.
  function getShownCardName() {
    const slide = root.querySelector(`.${TO_SLIDE_CLASS_NAME}`) ?? root.querySelector(`.${ACTIVE_SLIDE_CLASS_NAME}`)!;
    return Object.values(MAP_CARD_TYPE_TO_NAME).find((name) => slide.textContent!.includes(name));
  }

  // The other buttons of the roster show only an icon
  function getMintButton() {
    return [...root.querySelectorAll('button')].find((button) => button.textContent)!;
  }
});
