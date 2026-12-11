import React, { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { PerpsCurrency, PerpsTradeState } from '../../../global/types';

import buildClassName from '../../../util/buildClassName';
import { vibrate } from '../../../util/haptics';

import useHistoryBack from '../../../hooks/useHistoryBack';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import Button from '../../ui/Button';
import ModalFooter from '../../ui/ModalFooter';
import ModalHeader from '../../ui/ModalHeader';
import WarningMessage from '../../ui/WarningMessage';
import BalanceWithdrawalSummary from './BalanceWithdrawalSummary';
import ErrorText from './ErrorText';
import WithdrawalDetails from './WithdrawalDetails';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './TradeModal.module.scss';

interface OwnProps {
  isActive: boolean;
  trade: PerpsTradeState;
  currency: PerpsCurrency;
}

/**
 * Reviews a withdrawal of the largest amount a single withdrawal can move from the Hyperliquid balance to the wallet
 */
function BalanceWithdrawal({ isActive, trade, currency }: OwnProps) {
  const { confirmPerpsBalanceWithdrawal, cancelPerpsTrade } = getActions();
  const lang = useLang();

  const {
    balanceWithdrawal, isPreparing, reviewNotice, error,
  } = trade;

  const handleConfirm = useLastCallback(() => {
    vibrate();
    confirmPerpsBalanceWithdrawal();
  });

  useHistoryBack({ isActive, onBack: cancelPerpsTrade });

  return (
    <>
      <ModalHeader
        title={lang('PerpsBalanceWithdrawalTitle')}
        onBackButtonClick={cancelPerpsTrade}
        onClose={cancelPerpsTrade}
      />
      {balanceWithdrawal && (
        <div className={buildClassName(modalStyles.transitionContent, styles.content)}>
          <BalanceWithdrawalSummary withdrawal={balanceWithdrawal} currency={currency} />

          {reviewNotice && !error && <WarningMessage>{lang(reviewNotice)}</WarningMessage>}
          <WithdrawalDetails withdrawal={balanceWithdrawal} isReview />
          {error && <ErrorText error={error} />}

          <ModalFooter>
            <div className={styles.footer}>
              <Button
                isPrimary
                isLoading={isPreparing}
                isDisabled={isPreparing || Boolean(error)}
                className={modalStyles.buttonFullWidth}
                onClick={handleConfirm}
              >
                {lang('Confirm')}
              </Button>
            </div>
          </ModalFooter>
        </div>
      )}
    </>
  );
}

export default memo(BalanceWithdrawal);
