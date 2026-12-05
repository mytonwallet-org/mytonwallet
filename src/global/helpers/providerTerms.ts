import type { AddonProviderTerms, ProviderTerms } from '../types';

import { FUTURES_TERMS_VERSION, THIRD_PARTY_PROVIDERS_TERMS_VERSION } from '../../config';
import { getUiAddon } from '../../addons';

const BUILT_IN_VERSIONS: Record<Exclude<ProviderTerms, keyof AddonProviderTerms>, number> = {
  thirdPartyProviders: THIRD_PARTY_PROVIDERS_TERMS_VERSION,
  futures: FUTURES_TERMS_VERSION,
};

/** The version of a kind of provider documents, which an accepted one must reach; none for an absent addon's terms */
export function getProviderTermsVersion(terms: ProviderTerms): number | undefined {
  return (getUiAddon()?.providerTermsVersions as Partial<Record<ProviderTerms, number>> | undefined)?.[terms]
    ?? (BUILT_IN_VERSIONS as Partial<Record<ProviderTerms, number>>)[terms];
}
