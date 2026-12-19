// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';
import '../../global/actions/ui/cards';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../global';

import type { ApiCardsInfo } from '../../api/types';
import type { MintCardPayment } from '../../global/types';
import { MintCardState } from '../../global/types';

import { INITIAL_STATE } from '../../global/initialState';

import MintCardModal from './MintCardModal';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../global', () => {
  function getActions() {
    return new Proxy(mockActions, {
      get: (actions, name: string) => (actions[name] ??= jest.fn()),
    });
  }

  return { ...jest.requireActual('../../global'), getActions };
});
jest.mock('../ui/Modal', () => {
  const { default: TeactReact } = jest.requireActual('../../lib/teact/teact');

  return {
    __esModule: true,
    default: ({ isOpen, children }: { isOpen: boolean; children: unknown }) => (
      isOpen ? TeactReact.createElement('div', undefined, children) : undefined
    ),
  };
});
jest.mock('../ui/AnimatedIconWithPreview', () => ({ __esModule: true, default: () => undefined }));

const { getActions: getRealActions } = jest.requireActual<typeof import('../../global')>('../../global');

const ACCOUNT_ID = '0-mainnet';
const USDT_ADDRESS = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const PAYMENT: MintCardPayment = { tokenId: `ton:${USDT_ADDRESS}`, tokenAddress: USDT_ADDRESS, amount: 19_990_000n };

describe('MintCardModal', () => {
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

  it('updates the open button when only the token changes, then when the price changes', async () => {
    await renderModal();
    expect(root.textContent).toContain('19.99 USD₮');
    const gram = { all: 10, notMinted: 5, price: 19.99, paymentTokenId: 'ton:native' } as const;
    for (const price of [19.99, 22.5]) {
      const cardsInfo = { standard: { ...gram, price } } as ApiCardsInfo;
      setGlobal({ ...getGlobal(), byAccountId: { [ACCOUNT_ID]: { config: { cardsInfo } } } });
      await jest.advanceTimersByTimeAsync(100);
      expect(root.textContent).toContain(`${price} GRAM`);
      expect(root.textContent).not.toContain('19.99 USD₮');
    }
  });

  it.each([
    ['1.234567891 GRAM', { tokenId: 'ton:native', amount: 1_234_567_891n }],
    ['19.99 USD₮', { tokenId: `ton:${USDT_ADDRESS}`, tokenAddress: USDT_ADDRESS, amount: 19_990_000n }],
    ['19.990001 USD₮', { tokenId: `ton:${USDT_ADDRESS}`, tokenAddress: USDT_ADDRESS, amount: 19_990_001n }],
  ])('shows %s, the amount the transfer sends, above the password', async (amountText, payment) => {
    await renderModal(payment);

    expect(root.textContent).toContain(amountText);
    expect(root.textContent).toContain('Gold Card');
  });

  it('keeps the selected price on screen when the next wave opens during confirmation', async () => {
    await renderModal({ tokenId: `ton:${USDT_ADDRESS}`, tokenAddress: USDT_ADDRESS, amount: 19_990_000n });
    const cardsInfo = {
      gold: { all: 11, notMinted: 5, price: 29.99, paymentTokenId: 'ton:native' },
    } as ApiCardsInfo;
    setGlobal({
      ...getGlobal(),
      byAccountId: { [ACCOUNT_ID]: { config: {
        cardsInfo,
        cardMintWave: { mintId: 7, current: 2, total: 3, remaining: 5 },
      } } },
    });
    await jest.advanceTimersByTimeAsync(100);

    expect(root.textContent).toContain('19.99 USD₮');
    expect(root.textContent).not.toContain('29.99 GRAM');
  });

  it.each(['Back', 'Cancel'])('returns to the card on the %s button of the confirmation', async (buttonText) => {
    await renderModal(PAYMENT);

    getButton(buttonText)!.click();
    await jest.advanceTimersByTimeAsync(1000);

    const shownScreen = root.querySelector('.Transition_slide-to')!;
    expect(getGlobal().currentMintCard?.state).toBe(MintCardState.Initial);
    expect(shownScreen.textContent).not.toContain('Confirm Upgrading');
    expect(shownScreen.querySelector('.Transition_slide-active')!.textContent).toContain('Gold Card');
    expect(mockActions.closeMintCardModal).not.toHaveBeenCalled();
  });

  it('closes after submission without an extra confirmation screen', async () => {
    await renderModal(PAYMENT);
    setGlobal({ ...getGlobal(), currentMintCard: undefined });
    await jest.advanceTimersByTimeAsync(1000);

    expect(root.textContent).not.toContain('Minting NFT');
    expect(root.textContent).not.toContain('Confirm Upgrading');
    expect(root.textContent).not.toContain('Card has been upgraded!');
  });

  it('keeps the password screen while the payment is being sent', async () => {
    await renderModal(PAYMENT, true);

    expect(getButton('Back')).toBeUndefined();
    getButton('Cancel')!.click();
    await jest.advanceTimersByTimeAsync(1000);

    expect(getGlobal().currentMintCard?.state).toBe(MintCardState.Password);
    expect(root.textContent).toContain('Confirm Upgrading');
  });

  function getButton(text: string) {
    return Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text);
  }

  async function renderModal(payment?: MintCardPayment, isLoading?: boolean) {
    // The confirmation leaves through the real action, so the test sees where it leads
    mockActions.cancelMintCardConfirmation = jest.fn(() => getRealActions().cancelMintCardConfirmation());
    const cardsInfo = {
      standard: { all: 10, notMinted: 5, price: 19.99, tokenAddress: USDT_ADDRESS },
    } as ApiCardsInfo;
    setGlobal({
      ...INITIAL_STATE,
      currentAccountId: ACCOUNT_ID,
      accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'EQ-account' } } } } },
      byAccountId: { [ACCOUNT_ID]: { config: { cardsInfo } } },
      currentMintCard: payment
        ? { state: MintCardState.Password, type: 'gold', payment, isLoading }
        : { state: MintCardState.Initial },
    });
    TeactDOM.render(<MintCardModal />, root);
    await jest.advanceTimersByTimeAsync(100);
  }
});
