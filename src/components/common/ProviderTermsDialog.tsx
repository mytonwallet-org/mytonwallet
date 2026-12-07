import React, { memo, useEffect, useState } from '../../lib/teact/teact';
import { getActions } from '../../global';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';
import Checkbox from '../ui/Checkbox';
import Modal from '../ui/Modal';
import ProviderLegalDescription, { type ProviderDocuments, ProviderExtendedTerms } from './ProviderLegalDescription';

import modalStyles from '../ui/Modal.module.scss';
import styles from './ProviderTermsDialog.module.scss';

type OwnProps = ProviderDocuments & {
  isOpen: boolean;
  // Read as Continue is pressed: true once what the dialog shows no longer applies, and Continue cancels then
  getIsOutdated?: () => boolean;
  onContinue: NoneToVoidFunction;
  onCancel: NoneToVoidFunction;
};

/** Asks for consent to a third-party provider's documents before an operation it performs */
function ProviderTermsDialog({
  isOpen,
  getIsOutdated,
  onContinue,
  onCancel,
  ...documents
}: OwnProps) {
  const { acceptProviderTerms } = getActions();

  const lang = useLang();
  const [shouldNotShowAgain, setShouldNotShowAgain] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setShouldNotShowAgain(true);
    }
  }, [isOpen]);

  const handleContinue = useLastCallback(() => {
    // The terms are accepted only for what the dialog shows
    if (getIsOutdated?.()) {
      onCancel();
      return;
    }

    if (shouldNotShowAgain) {
      acceptProviderTerms();
    }

    onContinue();
  });

  return (
    <Modal
      isOpen={isOpen}
      isCompact
      title={lang('Service provided by %provider%', { provider: documents.providerName })}
      onClose={onCancel}
    >
      <p className={buildClassName(modalStyles.text, modalStyles.text_noExtraMargin)}>
        <ProviderLegalDescription {...documents} />
      </p>
      <Checkbox
        className={styles.checkbox}
        checked={shouldNotShowAgain}
        onChange={setShouldNotShowAgain}
      >
        {lang('Don\'t show again')}
      </Checkbox>
      <p className={styles.consent}>
        <ProviderExtendedTerms />
      </p>
      <div className={modalStyles.buttons}>
        <Button className={modalStyles.button} onClick={onCancel}>
          {lang('Cancel')}
        </Button>
        <Button isPrimary className={modalStyles.button} onClick={handleContinue}>
          {lang('Continue')}
        </Button>
      </div>
    </Modal>
  );
}

export default memo(ProviderTermsDialog);
