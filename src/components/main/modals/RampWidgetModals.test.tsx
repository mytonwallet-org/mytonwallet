// Imports schedule layout work, so they must share the test clock
import '../../../../tests/initFakeTimers';

import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { TONCOIN } from '../../../config';
import { callApi } from '../../../api';

import ProviderTermsDialog from '../../common/ProviderTermsDialog';
import Dropdown from '../../ui/Dropdown';
import OffRampWidgetModal from './OffRampWidgetModal';
import OnRampWidgetModal from './OnRampWidgetModal';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => new Proxy(mockActions, {
    get: (actions, name: string) => (actions[name] ??= jest.fn()),
  }),
  withGlobal: () => (Component: unknown) => Component,
}));
jest.mock('../../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'ru', isRtl: false }),
}));
jest.mock('../../ui/Modal', () => ({ __esModule: true, default: ({ children }: { children: unknown }) => children }));
jest.mock('../../ui/Transition', () => ({
  __esModule: true,
  default: ({ children, activeKey }: { children: (...args: unknown[]) => unknown; activeKey: number }) => (
    children(true, false, activeKey)
  ),
}));
jest.mock('../../ui/Dropdown', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../../common/ProviderTermsDialog', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../../common/AccountSwitcherPill', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../../common/AccountSwitcherSlide', () => ({ __esModule: true, default: () => undefined }));

const OnRampWidgetModalWithState = OnRampWidgetModal as unknown as (
  props: Record<string, unknown>,
) => ReturnType<typeof OnRampWidgetModal>;
const OffRampWidgetModalWithState = OffRampWidgetModal as unknown as (
  props: Record<string, unknown>,
) => ReturnType<typeof OffRampWidgetModal>;

describe('Buy and sell widget modals asking for the provider terms', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  describe('OnRampWidgetModal', () => {
    beforeEach(() => {
      jest.mocked(callApi).mockResolvedValue({ url: 'https://buy.moonpay.com/widget' } as never);
    });

    it('holds each provider widget until its terms are accepted', async () => {
      await renderModal(false);

      expect(getDialogProps()).toMatchObject({
        isOpen: true,
        providerName: 'AvanChange',
        termsOfUseUrl: 'https://avanchange.com/ru/pages/terms.html',
      });
      expect(root.querySelector('iframe')).toBeNull();

      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);

      expect(getDialogProps().isOpen).toBe(false);
      expect(root.querySelector('iframe')!.src).toContain('dreamwalkers');

      await pickCurrency('USD');

      expect(getDialogProps()).toMatchObject({ isOpen: true, providerName: 'MoonPay' });
      expect(callApi).not.toHaveBeenCalled();

      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);

      expect(callApi).toHaveBeenCalledWith('getMoonpayOnrampUrl', expect.objectContaining({ currency: 'USD' }));
    });

    it('opens the widget at once when the terms are already accepted', async () => {
      await renderModal(true);

      expect(root.querySelector('iframe')!.src).toContain('dreamwalkers');
      expect(jest.mocked(ProviderTermsDialog).mock.calls.every(([props]) => !props.isOpen)).toBe(true);
    });

    it('closes the screen on cancel', async () => {
      await renderModal(false);

      getDialogProps().onCancel();
      await jest.advanceTimersByTimeAsync(100);

      expect(mockActions.closeOnRampWidgetModal).toHaveBeenCalledTimes(1);
    });

    it('asks again when the screen opens again after a consent given only this time', async () => {
      await renderModal(false);
      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);

      await renderModal(false, true);
      await renderModal(false);

      expect(getDialogProps().isOpen).toBe(true);
    });

    it('opens on the currency it was asked for', async () => {
      await renderModal(false, false, 'USD');

      expect(getDialogProps().providerName).toBe('MoonPay');
    });

    async function renderModal(areProviderTermsAccepted: boolean, isClosed = false, requestedCurrency?: string) {
      TeactDOM.render(
        <OnRampWidgetModalWithState
          chain={isClosed ? undefined : 'ton'}
          byChain={{ ton: { address: 'UQBb1TUh4_fakewalletaddress' } }}
          countryCode="RU"
          allowedCurrencies={['USD', 'RUB']}
          baseCurrency="RUB"
          theme="light"
          currentAccountId="0-mainnet"
          areProviderTermsAccepted={areProviderTermsAccepted}
          requestedCurrency={requestedCurrency}
        />,
        root,
      );
      await jest.advanceTimersByTimeAsync(100);
    }
  });

  describe('OffRampWidgetModal', () => {
    it('builds the AvanChange widget for a ruble sale on TON only after its terms are accepted', async () => {
      await renderModal(false);

      expect(getDialogProps()).toMatchObject({
        isOpen: true,
        providerName: 'AvanChange',
        termsOfUseUrl: 'https://avanchange.com/ru/pages/terms.html',
      });
      expect(root.querySelector('iframe')).toBeNull();

      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);

      expect(getDialogProps().isOpen).toBe(false);
      expect(root.querySelector('iframe')!.src).toContain('dreamwalkers');
      expect(callApi).not.toHaveBeenCalled();
    });

    it('opens the widget at once when the terms are already accepted', async () => {
      await renderModal(true);

      expect(root.querySelector('iframe')!.src).toContain('dreamwalkers');
      expect(jest.mocked(ProviderTermsDialog).mock.calls.every(([props]) => !props.isOpen)).toBe(true);
    });

    it('closes the screen on cancel', async () => {
      await renderModal(false);

      getDialogProps().onCancel();
      await jest.advanceTimersByTimeAsync(100);

      expect(mockActions.closeOffRampWidgetModal).toHaveBeenCalledTimes(1);
    });

    it('names the default provider at once when it opens again after another currency was picked', async () => {
      await renderModal(false, { allowedCurrencies: ['EUR', 'RUB'] });
      await pickCurrency('EUR');
      expect(getDialogProps().providerName).toBe('MoonPay');

      await renderModal(false, { allowedCurrencies: ['EUR', 'RUB'], chain: undefined });
      jest.mocked(ProviderTermsDialog).mockClear();
      await renderModal(false, { allowedCurrencies: ['EUR', 'RUB'] });

      const shownProviders = jest.mocked(ProviderTermsDialog).mock.calls
        .filter(([props]) => props.isOpen)
        .map(([props]) => props.providerName);
      expect(new Set(shownProviders)).toEqual(new Set(['AvanChange']));
    });

    it('does not ask again for a provider accepted earlier while the modal stays open', async () => {
      await renderModal(false, { allowedCurrencies: ['EUR', 'RUB'] });
      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);

      await pickCurrency('EUR');
      getDialogProps().onContinue();
      await jest.advanceTimersByTimeAsync(100);
      await pickCurrency('RUB');

      expect(getDialogProps().isOpen).toBe(false);
    });

    it('opens on the currency it was asked for', async () => {
      await renderModal(false, { allowedCurrencies: ['EUR', 'RUB'], requestedCurrency: 'EUR' });

      expect(getDialogProps().providerName).toBe('MoonPay');
    });

    async function renderModal(areProviderTermsAccepted: boolean, props: Record<string, unknown> = {}) {
      TeactDOM.render(
        <OffRampWidgetModalWithState
          chain="ton"
          address="UQBb1TUh4_fakewalletaddress"
          token={TONCOIN}
          balance={10n ** BigInt(TONCOIN.decimals)}
          countryCode="RU"
          allowedCurrencies={['USD', 'RUB']}
          baseCurrency="RUB"
          theme="light"
          accountId="0-mainnet"
          areProviderTermsAccepted={areProviderTermsAccepted}
          {...props}
        />,
        root,
      );
      await jest.advanceTimersByTimeAsync(100);
    }
  });

  async function pickCurrency(currency: string) {
    jest.mocked(Dropdown).mock.calls.at(-1)![0].onChange!(currency);
    await jest.advanceTimersByTimeAsync(100);
  }

  function getDialogProps() {
    return jest.mocked(ProviderTermsDialog).mock.calls.at(-1)![0];
  }
});
