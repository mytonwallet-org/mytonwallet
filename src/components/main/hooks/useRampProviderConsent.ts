import { useEffect, useState } from '../../../lib/teact/teact';

import type { ApiBaseCurrency, ApiChain } from '../../../api/types';
import type { OnRampProvider } from '../modals/helpers/onRamp';

import { MEMO_EMPTY_ARRAY } from '../../../util/memo';
import { getOnRampProvider } from '../modals/helpers/onRamp';

import useLastCallback from '../../../hooks/useLastCallback';

/**
 * Picks the provider of a ramp widget and holds the widget back until the user consents to its documents.
 * Consent given without "Don't show again" lasts while the modal stays open and covers only the providers it was
 * given to.
 */
export default function useRampProviderConsent(
  isOpen: boolean,
  chain?: ApiChain,
  currency?: ApiBaseCurrency,
  areProviderTermsAccepted?: boolean,
) {
  const provider = chain && currency ? getOnRampProvider(chain, currency) : undefined;
  const [consentedProviders, setConsentedProviders] = useState<OnRampProvider[]>(MEMO_EMPTY_ARRAY);

  useEffect(() => {
    if (!isOpen) {
      setConsentedProviders(MEMO_EMPTY_ARRAY);
    }
  }, [isOpen]);

  const isConsentPending = isOpen && Boolean(provider) && !areProviderTermsAccepted
    && !consentedProviders.includes(provider);

  const confirmConsent = useLastCallback(() => {
    if (provider) setConsentedProviders((providers) => [...providers, provider]);
  });

  return { provider, isConsentPending, confirmConsent };
}
