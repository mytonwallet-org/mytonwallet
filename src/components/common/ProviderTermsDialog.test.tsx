// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { APP_THIRD_PARTY_PROVIDERS_URL } from '../../config';

import ProviderTermsDialog from './ProviderTermsDialog';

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
  default: () => Object.assign((key: string, value?: Record<string, unknown>) => (
    value ? [key, ...Object.values(value)] : key
  ), { code: 'en', isRtl: false }),
}));
jest.mock('../ui/Checkbox', () => ({
  __esModule: true,
  default: ({ checked, onChange }: { checked: boolean; onChange: (isChecked: boolean) => void }) => (
    <button type="button" role="checkbox" aria-checked={checked} onClick={() => onChange(!checked)} />
  ),
}));
jest.mock('../ui/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, children }: { isOpen: boolean; children: unknown }) => (isOpen ? children : undefined),
}));

describe('ProviderTermsDialog', () => {
  let root: HTMLDivElement;
  const onContinue = jest.fn();
  const onCancel = jest.fn();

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

  it('accepts the terms for good with the checkbox left on by default', async () => {
    await renderDialog();

    expect(getCheckbox().getAttribute('aria-checked')).toBe('true');

    getButton('Continue').click();

    expect(mockActions.acceptProviderTerms).toHaveBeenCalledTimes(1);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('continues only this time once the checkbox is cleared', async () => {
    await renderDialog();

    getCheckbox().click();
    await jest.advanceTimersByTimeAsync(100);
    getButton('Continue').click();

    expect(mockActions.acceptProviderTerms).not.toHaveBeenCalled();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('leaves the terms unaccepted on cancel', async () => {
    await renderDialog();

    getButton('Cancel').click();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    expect(mockActions.acceptProviderTerms).not.toHaveBeenCalled();
  });

  it('cancels without accepting the terms once what it shows is outdated as Continue is pressed', async () => {
    await renderDialog({ privacyPolicyUrl: 'https://example.com/privacy', getIsOutdated: () => true });

    getButton('Continue').click();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    expect(mockActions.acceptProviderTerms).not.toHaveBeenCalled();
  });

  it('names a document without an address as plain text', async () => {
    await renderDialog({ privacyPolicyUrl: undefined });

    const links = Array.from(root.querySelectorAll('a')).map((link) => link.textContent);

    expect(links).toContain('$swap_cex_terms_of_use');
    expect(links).not.toContain('$swap_cex_privacy_policy');
    expect(root.textContent).toContain('$swap_cex_privacy_policy');
  });

  it('names a document with an address that is not a web page as plain text', async () => {
    await renderDialog({ privacyPolicyUrl: 'javascript:alert(1)' });

    const hrefs = Array.from(root.querySelectorAll('a')).map((link) => link.getAttribute('href'));

    expect(hrefs.some((href) => href?.startsWith('javascript:'))).toBe(false);
    expect(root.textContent).toContain('$swap_cex_privacy_policy');
  });

  it('names address screening instead of identity checks for a provider without KYC', async () => {
    await renderDialog({ privacyPolicyUrl: 'https://example.com/privacy', isAmlScreeningOnly: true });

    const links = Array.from(root.querySelectorAll('a')).map((link) => link.textContent);

    expect(links).toContain('$swap_cex_aml_screening_with_providerChangelly');
    expect(links).not.toContain('$swap_cex_aml_kyc_policy_with_providerChangelly');
  });

  it('names address screening without its document for a provider without KYC', async () => {
    await renderDialog({ amlKycPolicyUrl: undefined, isAmlScreeningOnly: true });

    const links = Array.from(root.querySelectorAll('a')).map((link) => link.textContent);

    expect(root.textContent).toContain('$swap_cex_aml_screening_with_providerChangelly');
    expect(links).not.toContain('$swap_cex_aml_screening_with_providerChangelly');
  });

  it('links the extended terms of every third-party provider', async () => {
    await renderDialog();

    const link = Array.from(root.querySelectorAll('a'))
      .find((element) => element.textContent === '$provider_terms_extended')!;

    expect(link.getAttribute('href')).toBe(APP_THIRD_PARTY_PROVIDERS_URL);
  });

  it('turns "Don\'t show again" back on when the dialog opens again', async () => {
    await renderDialog();
    getCheckbox().click();
    await jest.advanceTimersByTimeAsync(100);

    await renderDialog(undefined, true);
    await renderDialog();

    expect(getCheckbox().getAttribute('aria-checked')).toBe('true');
  });

  async function renderDialog(
    props: {
      privacyPolicyUrl?: string;
      amlKycPolicyUrl?: string;
      isAmlScreeningOnly?: boolean;
      getIsOutdated?: () => boolean;
    } = {
      privacyPolicyUrl: 'https://example.com/privacy',
    },
    isClosed = false,
  ) {
    TeactDOM.render(
      <ProviderTermsDialog
        isOpen={!isClosed}
        providerName="Changelly"
        termsOfUseUrl="https://example.com/terms"
        amlKycPolicyUrl="https://example.com/aml"
        onContinue={onContinue}
        onCancel={onCancel}
        {...props}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  function getCheckbox() {
    return root.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  }

  function getButton(text: string) {
    return Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text)!;
  }
});
