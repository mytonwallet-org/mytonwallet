import React, { memo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { PerpsCurrency } from '../../../global/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { selectCurrentAccountPerps, selectPerpsCurrency } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatPerpsMoneyRounded } from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TokenIcon from '../../common/TokenIcon';
import Button from '../../ui/Button';
import BalanceRow, { buttonClassName, helpClassName } from './BalanceRow';

import futuresStyles from '../Futures.module.scss';

interface OwnProps {
  balance: string;
  hasWithdrawal: boolean;
  isStale?: boolean;
}

interface StateProps {
  currency: PerpsCurrency;
  canWithdraw: boolean;
  isPreparing: boolean;
  isSensitiveDataHidden?: true;
}

/** The USDC on the Futures Balance, which one withdrawal sends to the wallet once it is above the minimum */
function PerpsBalanceRow({
  balance, hasWithdrawal, isStale, currency, canWithdraw, isPreparing, isSensitiveDataHidden,
}: OwnProps & StateProps) {
  const { showDialog, startPerpsBalanceWithdrawal } = getActions();
  const lang = useLang();

  const handleWithdrawClick = useLastCallback(() => {
    startPerpsBalanceWithdrawal();
  });

  const handleBalanceHelp = useLastCallback(() => {
    showDialog({ title: lang('PerpsBalance'), message: lang('PerpsBalanceHelp') });
  });

  const handleMinimumHelp = useLastCallback(() => {
    showDialog({ title: lang('PerpsTooLittleToWithdraw'), message: lang('PerpsTooLittleToWithdrawHelp') });
  });

  return (
    <BalanceRow
      icon={<TokenIcon token={ARBITRUM_USDC_MAINNET} size="large" />}
      value={formatPerpsMoneyRounded(balance, currency)}
      subtitle={(
        <>
          {`${lang('PerpsBalance')} · ${ARBITRUM_USDC_MAINNET.symbol}`}
          <button type="button" className={helpClassName} aria-label={lang('PerpsBalance')} onClick={handleBalanceHelp}>
            <i className="icon-question" aria-hidden />
          </button>
        </>
      )}
      note={hasWithdrawal ? undefined : (
        <>
          {lang('PerpsTooLittleToWithdraw')}
          <button
            type="button"
            className={helpClassName}
            aria-label={lang('PerpsTooLittleToWithdraw')}
            onClick={handleMinimumHelp}
          >
            <i className="icon-question" aria-hidden />
          </button>
        </>
      )}
      seed="perps-balance"
      isSensitiveDataHidden={isSensitiveDataHidden}
      valueClassName={buildClassName(futuresStyles.dimmable, isStale && futuresStyles.stale)}
    >
      {hasWithdrawal && (
        <Button
          isSmall
          isText
          isLoading={isPreparing}
          isDisabled={!canWithdraw || isPreparing}
          className={buttonClassName}
          onClick={handleWithdrawClick}
        >
          {lang('PerpsWithdraw')}
        </Button>
      )}
    </BalanceRow>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const { trade } = global.perps;
  const account = selectCurrentAccountPerps(global);

  return {
    currency: selectPerpsCurrency(global),
    // View and Ledger accounts cannot sign the withdrawal. A stale balance can still be withdrawn, because the
    // withdrawal gets a fresh quote.
    canWithdraw: account?.snapshot?.tradingAvailability?.isAvailable === true,
    isPreparing: trade?.step === 'balanceWithdrawal' && !trade.balanceWithdrawal,
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
  };
})(PerpsBalanceRow));
