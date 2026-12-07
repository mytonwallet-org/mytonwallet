import type { ApiBaseCurrency, ApiChain } from '../../../../api/types';
import type { LangCode } from '../../../../global/types';
import type { ProviderDocuments } from '../../../common/ProviderLegalDescription';

import { getIsRubSupported } from '../../../../util/rampCurrencies';

export type OnRampProvider = 'avanchange' | 'moonpay';

export const RAMP_PROVIDER_NAMES: Record<OnRampProvider, string> = {
  moonpay: 'MoonPay',
  avanchange: 'AvanChange',
};

const AVANCHANGE_URL = 'https://avanchange.com';

const MOONPAY_DOCUMENTS = {
  // MoonPay serves the terms of the reader's region at this address
  termsOfUseUrl: 'https://www.moonpay.com/legal/terms_of_use',
  privacyPolicyUrl: 'https://www.moonpay.com/legal/privacy_policy',
  amlKycPolicyUrl: 'https://support.moonpay.com/en/articles/383332-how-to-verify-your-moonpay-account',
};

/**
 * The last-mile guard: a RUB request reaching a chain Avanchange cannot serve would build a GRAM purchase URL
 * carrying a foreign-chain address, so the provider is derived from the chain too, not from the currency alone.
 */
export function getOnRampProvider(chain: ApiChain, currency: ApiBaseCurrency): OnRampProvider {
  return currency === 'RUB' && getIsRubSupported(chain) ? 'avanchange' : 'moonpay';
}

export function getRampProviderDocuments(provider: OnRampProvider, langCode?: LangCode): ProviderDocuments {
  const providerName = RAMP_PROVIDER_NAMES[provider];

  if (provider === 'moonpay') {
    return { providerName, ...MOONPAY_DOCUMENTS };
  }

  // AvanChange publishes its documents in Russian and English
  const baseUrl = `${AVANCHANGE_URL}/${langCode === 'ru' ? 'ru' : 'en'}/pages`;

  return {
    providerName,
    termsOfUseUrl: `${baseUrl}/terms.html`,
    privacyPolicyUrl: `${baseUrl}/privacy.html`,
    amlKycPolicyUrl: `${baseUrl}/aml-kyc.html`,
  };
}
