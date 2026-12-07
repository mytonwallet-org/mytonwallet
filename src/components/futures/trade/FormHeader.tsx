import React, { memo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiPerpsMarketAsset, ApiPerpsQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import {
  selectCurrentAccount,
  selectCurrentAccountId,
  selectHasMultipleAccounts,
  selectHasOtherPerpsAccount,
  selectPerpsCurrency,
} from '../../../global/selectors';
import {
  formatPerpsFeeRounded,
  formatPerpsFundingPercent,
  formatPerpsMoney,
  formatPerpsNetworkFee,
} from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TradeHeader from '../../swap/TradeHeader';
import FeesMenu from './FeesMenu';

interface OwnProps {
  title: string;
  /** The market of the trade. It is absent once the market leaves the catalogue. */
  asset?: ApiPerpsMarketAsset;
  /** The previewed order, whose fees the menu shows */
  preview?: ApiPerpsQuote;
  isEdit?: boolean;
}

interface StateProps {
  accountId?: string;
  accountTitle?: string;
  hasMultipleAccounts: boolean;
  hasOtherPerpsAccount: boolean;
  currency: PerpsCurrency;
}

/** The header of the trade forms: the account, the title, the market price, the fees menu and the close button */
function FormHeader({
  title, asset, preview, isEdit, accountId, accountTitle, hasMultipleAccounts, hasOtherPerpsAccount, currency,
}: OwnProps & StateProps) {
  const { cancelPerpsTrade, setPerpsTradeStep } = getActions();
  const lang = useLang();

  const handleAccountClick = useLastCallback(() => {
    setPerpsTradeStep({ step: 'selectAccount' });
  });

  // The quote carries a fresher price than the catalogue
  const markPrice = preview?.markPrice ?? asset?.context.markPx;

  return (
    <TradeHeader
      accountId={accountId}
      accountTitle={accountTitle}
      hasMultipleAccounts={hasMultipleAccounts}
      title={title}
      subtitle={Number(markPrice) > 0
        ? lang('$token_price_value', { value: formatPerpsMoney(markPrice, currency) })
        : undefined}
      menu={asset && (
        <FeesMenu
          fee={preview && formatPerpsFeeRounded(getOrderFee(preview), currency)}
          fundingRate={formatPerpsFundingPercent(asset)}
          networkFee={preview && formatPerpsNetworkFee(preview, currency)}
          isEdit={isEdit}
        />
      )}
      onAccountClick={!isEdit && hasOtherPerpsAccount ? handleAccountClick : undefined}
      onClose={cancelPerpsTrade}
    />
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  return {
    accountId: selectCurrentAccountId(global),
    accountTitle: selectCurrentAccount(global)?.title,
    hasMultipleAccounts: selectHasMultipleAccounts(global),
    hasOtherPerpsAccount: selectHasOtherPerpsAccount(global),
    currency: selectPerpsCurrency(global),
  };
})(FormHeader));

function getOrderFee({ funding, estimatedFees, bridgeFee }: ApiPerpsQuote) {
  // An order paid from the Hyperliquid balance or through Near Intents crosses no bridge
  const isBridged = funding !== 'balance' && funding !== 'nearIntents';
  if (estimatedFees) return isBridged ? estimatedFees.total : estimatedFees.trading;

  return isBridged ? bridgeFee : undefined;
}
