import React, { memo, useEffect, useState } from '../../lib/teact/teact';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import ConsentSheet, {
  ConsentDisclosure, ConsentDisclosureParagraph, ConsentFeature, ConsentFeatures,
} from '../common/ConsentSheet';
import Checkbox from '../ui/Checkbox';

import styles from './RiskDisclosureSheet.module.scss';

interface OwnProps {
  isOpen: boolean;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}

function RiskDisclosureSheet({ isOpen, onConfirm, onClose }: OwnProps) {
  const lang = useLang();
  const [hasUnderstoodRisks, setHasUnderstoodRisks] = useState(false);
  const [hasConfirmedEligibility, setHasConfirmedEligibility] = useState(false);
  const canContinue = hasUnderstoodRisks && hasConfirmedEligibility;

  useEffect(() => {
    if (isOpen) {
      setHasUnderstoodRisks(false);
      setHasConfirmedEligibility(false);
    }
  }, [isOpen]);

  const handleConfirm = useLastCallback(() => {
    if (isOpen && canContinue) onConfirm();
  });

  return (
    <ConsentSheet
      isOpen={isOpen}
      title={lang('Futures')}
      dialogClassName={styles.dialog}
      buttonText={lang('Continue')}
      isButtonDisabled={!canContinue}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <ConsentFeatures>
        <ConsentFeature icon="futures">{lang('$perps_consent_feature_leverage')}</ConsentFeature>
        <ConsentFeature icon="exclamation">{lang('$perps_consent_feature_liquidation')}</ConsentFeature>
        <ConsentFeature icon="globe">{lang('$perps_consent_feature_availability')}</ConsentFeature>
      </ConsentFeatures>
      <ConsentDisclosure>
        <ConsentDisclosureParagraph>{lang('PerpsRiskDisclosureDescription')}</ConsentDisclosureParagraph>
      </ConsentDisclosure>
      <div className={styles.acknowledgments}>
        <Checkbox className={styles.checkbox} checked={hasUnderstoodRisks} onChange={setHasUnderstoodRisks}>
          {lang('PerpsRiskDisclosureUnderstand')}
        </Checkbox>
        <Checkbox className={styles.checkbox} checked={hasConfirmedEligibility} onChange={setHasConfirmedEligibility}>
          {lang('PerpsRiskDisclosureUSPerson')}
        </Checkbox>
      </div>
    </ConsentSheet>
  );
}

export default memo(RiskDisclosureSheet);
