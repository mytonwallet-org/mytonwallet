import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';

import { APP_THIRD_PARTY_PROVIDERS_URL } from '../../config';
import { handleUrlClick } from '../../util/openUrl';
import { isValidUrl } from '../../util/url';

import useLang from '../../hooks/useLang';

export interface ProviderDocuments {
  providerName: string;
  termsOfUseUrl?: string;
  privacyPolicyUrl?: string;
  amlKycPolicyUrl?: string;
  isAmlScreeningOnly?: boolean;
}

/**
 * The legal note of a third-party provider. A document without a valid web address is named as plain text. The
 * addresses come with the provider's estimate, so a document opens as an ordinary link, outside the in-app browser
 * and its bridge to the wallet.
 */
function ProviderLegalDescription({
  providerName,
  termsOfUseUrl,
  privacyPolicyUrl,
  amlKycPolicyUrl,
  isAmlScreeningOnly,
}: ProviderDocuments) {
  const lang = useLang();

  const terms = renderDocument(lang('$swap_cex_terms_of_use'), termsOfUseUrl);
  const policy = renderDocument(lang('$swap_cex_privacy_policy'), privacyPolicyUrl);

  // Address screening is disclosed even without its document, while the KYC policy is named only when known
  if (!amlKycPolicyUrl && !isAmlScreeningOnly) {
    return <span>{lang('$swap_cex_legal_message', { terms, policy })}</span>;
  }

  const amlTitle = isAmlScreeningOnly
    ? lang('$swap_cex_aml_screening_with_provider', { provider: providerName })
    : lang('$swap_cex_aml_kyc_policy_with_provider', { provider: providerName });
  const aml = renderDocument(amlTitle, amlKycPolicyUrl);

  return (
    <span>
      {isAmlScreeningOnly
        ? lang('$swap_cex_legal_message_with_aml_screening', { terms, policy, aml })
        : lang('$swap_cex_legal_message_with_aml', { terms, policy, aml })}
    </span>
  );
}

export const ProviderExtendedTerms = memo(function ProviderExtendedTerms() {
  const lang = useLang();

  return (
    <span>
      {lang('$provider_terms_consent', {
        terms: (
          <a href={APP_THIRD_PARTY_PROVIDERS_URL} target="_blank" rel="noreferrer" onClick={handleUrlClick}>
            {lang('$provider_terms_extended')}
          </a>
        ),
      })}
    </span>
  );
});

function renderDocument(title: TeactNode, url?: string) {
  if (!url || !isValidUrl(url)) {
    return title;
  }

  return <a href={url} target="_blank" rel="noreferrer">{title}</a>;
}

export default memo(ProviderLegalDescription);
