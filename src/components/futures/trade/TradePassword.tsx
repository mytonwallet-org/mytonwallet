import React, { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { ApiPerpsMarketAsset } from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState } from '../../../global/types';

import { getDoesUsePinPad } from '../../../util/biometrics';

import useHistoryBack from '../../../hooks/useHistoryBack';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import ModalHeader from '../../ui/ModalHeader';
import PasswordForm from '../../ui/PasswordForm';
import PerpsConfirmationHeader from './PerpsConfirmationHeader';
import WithdrawalConfirmationHeader from './WithdrawalConfirmationHeader';

interface OwnProps {
  isActive: boolean;
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
  currency: PerpsCurrency;
}

function TradePassword({
  isActive, trade, asset, currency,
}: OwnProps) {
  const {
    submitPerpsTrade, submitPerpsWithdrawal, submitPerpsBalanceWithdrawal, setPerpsTradeStep, cancelPerpsTrade,
  } = getActions();
  const lang = useLang();

  const {
    step, quote, operationId, withdrawalAmount, balanceWithdrawal,
  } = trade;
  const isSending = step === 'progress';
  const isWithdrawal = step === 'withdrawalPassword';
  const isBalanceWithdrawal = step === 'balanceWithdrawalPassword'
    || (isSending && !quote && Boolean(balanceWithdrawal));

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    if (isWithdrawal) {
      submitPerpsWithdrawal({ operationId: operationId!, enclaveToken });
    } else if (isBalanceWithdrawal) {
      submitPerpsBalanceWithdrawal({ enclaveToken });
    } else {
      submitPerpsTrade({ enclaveToken, quoteId: quote?.id });
    }
  });

  const handleBack = useLastCallback(() => {
    setPerpsTradeStep({ step: isWithdrawal ? 'withdrawal' : isBalanceWithdrawal ? 'balanceWithdrawal' : 'review' });
  });

  useHistoryBack({ isActive, onBack: handleBack });

  function renderSummary() {
    if (isBalanceWithdrawal || isWithdrawal) {
      const amount = isBalanceWithdrawal ? balanceWithdrawal?.receiveAmount : withdrawalAmount;

      return amount && (
        <WithdrawalConfirmationHeader
          amount={amount}
          currency={isBalanceWithdrawal ? currency : undefined}
          accountId={trade.accountId}
          releasedOperationId={isWithdrawal ? operationId : undefined}
        />
      );
    }

    return quote && quote.kind !== 'unchanged' && (
      <PerpsConfirmationHeader quote={{ ...quote, kind: quote.kind }} asset={asset} currency={currency} />
    );
  }

  return (
    <>
      {!getDoesUsePinPad() && (
        <ModalHeader
          title={lang('Confirm')}
          onClose={cancelPerpsTrade}
          onBackButtonClick={isBalanceWithdrawal ? handleBack : undefined}
        />
      )}
      {/* Every order and withdrawal needs a fresh password or biometrics, as on iOS */}
      <PasswordForm
        key={quote?.id ?? trade.id}
        isActive={isActive}
        isLoading={isSending}
        noAutoConfirm
        operationTitle="Confirm"
        submitLabel={lang('Confirm')}
        cancelLabel={lang('Back')}
        onAuthorize={handleAuthorize}
        onCancel={handleBack}
      >
        {renderSummary()}
      </PasswordForm>
    </>
  );
}

export default memo(TradePassword);
