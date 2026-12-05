import React, { memo, useEffect, useRef } from '../../lib/teact/teact';
import { getGlobal, withGlobal } from '../../global';

import type { ProviderDocuments } from '../common/ProviderLegalDescription';

import { selectCurrentCexProviderName } from '../../global/selectors';
import { getIsAmlScreeningOnlyCexLabel } from '../../util/swap/cex';

import useLastCallback from '../../hooks/useLastCallback';

import ProviderTermsDialog from '../common/ProviderTermsDialog';

interface OwnProps {
  isOpen: boolean;
  onContinue: NoneToVoidFunction;
  onCancel: NoneToVoidFunction;
}

type StateProps = Partial<ProviderDocuments>;

/** Asks for consent to the documents of the current cross-chain provider and cancels once an estimate drops or changes it */
function SwapProviderTermsDialog({
  isOpen,
  onContinue,
  onCancel,
  ...documents
}: OwnProps & StateProps) {
  const openedDocumentsRef = useRef<StateProps>();
  const wasOpenRef = useRef(false);

  // The dialog shows the documents it opened with, also while it closes
  if (isOpen && !wasOpenRef.current) {
    openedDocumentsRef.current = documents;
  }

  wasOpenRef.current = isOpen;

  const { providerName } = documents;

  useEffect(() => {
    if (isOpen && providerName !== openedDocumentsRef.current?.providerName) {
      onCancel();
    }
  }, [isOpen, providerName, onCancel]);

  // An estimate can change the provider before the effect above closes the dialog, so Continue reads it anew
  const getIsOutdated = useLastCallback(() => (
    selectCurrentCexProviderName(getGlobal()) !== openedDocumentsRef.current?.providerName
  ));

  const shownDocuments = openedDocumentsRef.current ?? documents;
  if (!shownDocuments.providerName) return undefined;

  return (
    <ProviderTermsDialog
      isOpen={isOpen}
      {...shownDocuments}
      providerName={shownDocuments.providerName}
      getIsOutdated={getIsOutdated}
      onContinue={onContinue}
      onCancel={onCancel}
    />
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const {
    currentCexLabel,
    currentCexTermsOfUseUrl,
    currentCexPrivacyPolicyUrl,
    currentCexAmlKycPolicyUrl,
  } = global.currentSwap;

  return {
    providerName: selectCurrentCexProviderName(global),
    termsOfUseUrl: currentCexTermsOfUseUrl,
    privacyPolicyUrl: currentCexPrivacyPolicyUrl,
    amlKycPolicyUrl: currentCexAmlKycPolicyUrl,
    isAmlScreeningOnly: getIsAmlScreeningOnlyCexLabel(currentCexLabel),
  };
})(SwapProviderTermsDialog));
