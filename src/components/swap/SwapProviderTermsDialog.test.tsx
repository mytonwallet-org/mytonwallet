// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../global';

import type { ApiSwapCexLabel } from '../../api/types';

import ProviderTermsDialog from '../common/ProviderTermsDialog';
import SwapProviderTermsDialog from './SwapProviderTermsDialog';

jest.mock('../../global', () => ({
  ...jest.requireActual('../../global'),
  withGlobal: () => (Component: unknown) => Component,
}));
jest.mock('../common/ProviderTermsDialog', () => ({ __esModule: true, default: jest.fn(() => undefined) }));

const SwapProviderTermsDialogWithState = SwapProviderTermsDialog as unknown as (
  props: Record<string, unknown>,
) => ReturnType<typeof SwapProviderTermsDialog>;

const CHANGELLY = {
  providerName: 'Changelly',
  termsOfUseUrl: 'https://changelly.com/terms-of-use',
  privacyPolicyUrl: 'https://changelly.com/privacy-policy',
  amlKycPolicyUrl: 'https://changelly.com/aml-kyc',
};
const NEAR_INTENTS = {
  providerName: 'NEAR Intents',
  termsOfUseUrl: 'https://near-intents.org/terms',
  privacyPolicyUrl: 'https://near-intents.org/privacy',
  isAmlScreeningOnly: true,
};

describe('SwapProviderTermsDialog', () => {
  let root: HTMLDivElement;
  const onCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('cancels and keeps the shown documents while closing once an estimate drops the provider', async () => {
    await renderDialog(CHANGELLY, true);
    await renderDialog({}, true);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(getShownProps()).toMatchObject(CHANGELLY);
  });

  it('cancels and keeps the shown documents while closing once an estimate changes the provider', async () => {
    await renderDialog(CHANGELLY, true);
    await renderDialog(NEAR_INTENTS, true);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(getShownProps()).toMatchObject(CHANGELLY);
  });

  it('stays open while the provider stays the same', async () => {
    await renderDialog(CHANGELLY, true);
    await renderDialog(CHANGELLY, true);

    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows the documents of the provider it opens with', async () => {
    await renderDialog(CHANGELLY, false);
    await renderDialog(NEAR_INTENTS, true);

    expect(onCancel).not.toHaveBeenCalled();
    expect(getShownProps()).toMatchObject(NEAR_INTENTS);
  });

  it('has Continue cancel once an estimate changes the provider before the dialog closes', async () => {
    setCexLabel('changelly');
    await renderDialog(CHANGELLY, true);
    const { getIsOutdated } = getShownProps();

    expect(getIsOutdated?.()).toBe(false);

    setCexLabel('near-intents');

    expect(getIsOutdated?.()).toBe(true);
  });

  function setCexLabel(currentCexLabel: ApiSwapCexLabel) {
    const global = getGlobal();
    setGlobal({ ...global, currentSwap: { ...global.currentSwap, route: 'cex', currentCexLabel } });
  }

  async function renderDialog(documents: Record<string, unknown>, isOpen: boolean) {
    TeactDOM.render(
      <SwapProviderTermsDialogWithState
        isOpen={isOpen}
        {...documents}
        onContinue={jest.fn()}
        onCancel={onCancel}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  function getShownProps() {
    return jest.mocked(ProviderTermsDialog).mock.calls.at(-1)![0];
  }
});
