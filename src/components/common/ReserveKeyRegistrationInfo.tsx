import React from '../../lib/teact/teact';

import type { ApiReserveKeyRegistration } from '../../api/types';

import useLang from '../../hooks/useLang';

import { SignDataFieldRow, SignDataStruct, SignDataStructuredBlock } from '../ui/SignDataStructuredView';

export default function ReserveKeyRegistrationInfo({ registration, isTestnet }: {
  registration: ApiReserveKeyRegistration;
  isTestnet?: boolean;
}) {
  const lang = useLang();
  return (
    <SignDataStructuredBlock label={lang('$qday_signing_data')} isExpanded isText>
      <SignDataStruct>
        <SignDataFieldRow name={lang('Network')}>
          {lang(isTestnet ? 'Testnet' : 'Mainnet')} ({registration.networkGlobalId})
        </SignDataFieldRow>
        <SignDataFieldRow name={lang('$qday_bound_wallet')}>{registration.wallet}</SignDataFieldRow>
        <SignDataFieldRow name="ML-DSA-44 · SHA-512">{registration.mlHash}</SignDataFieldRow>
        <SignDataFieldRow name="SLH-DSA-SHA2-192s · SHA-512">{registration.slhHash}</SignDataFieldRow>
      </SignDataStruct>
    </SignDataStructuredBlock>
  );
}
