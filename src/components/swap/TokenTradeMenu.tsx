import React, { memo } from '../../lib/teact/teact';

import { APP_THIRD_PARTY_PROVIDERS_URL } from '../../config';
import getTestId from '../../util/getTestId';
import { formatPriceImpact } from '../../util/swap/priceImpact';

import useLang from '../../hooks/useLang';

import TradeHeaderMenu from './TradeHeaderMenu';
import TradeMenuRow from './TradeMenuRow';

type TokenTradeDetailsMode = 'card' | 'dex' | 'cex';

interface OwnProps {
  mode: TokenTradeDetailsMode;
  exchangeRate?: string;
  priceImpact?: number;
  isPriceImpactError?: boolean;
  minimumReceived?: string;
  slippage: number;
  providerName?: string;
  onSlippageClick: NoneToVoidFunction;
}

/** The details button of the Buy / Sell screen together with the menu it opens */
function TokenTradeMenu({
  mode,
  exchangeRate,
  priceImpact,
  isPriceImpactError,
  minimumReceived,
  slippage,
  providerName,
  onSlippageClick,
}: OwnProps) {
  const lang = useLang();

  function renderContent(closeMenu: NoneToVoidFunction) {
    function handleSlippageClick() {
      closeMenu();
      onSlippageClick();
    }

    const noDataText = lang('No Data');

    return (
      <>
        <TradeMenuRow title={lang('Exchange Rate')} value={exchangeRate} emptyValue={noDataText} />
        {mode !== 'dex' && (
          <TradeMenuRow
            title={lang('Provider')}
            value={providerName}
            emptyValue={noDataText}
            href={APP_THIRD_PARTY_PROVIDERS_URL}
            onClick={closeMenu}
          />
        )}
        {mode === 'dex' && (
          <>
            <TradeMenuRow
              title={lang('Price Impact')}
              value={formatPriceImpact(priceImpact)}
              emptyValue={noDataText}
              hint={renderHint([lang('$swap_price_impact_tooltip1'), lang('$swap_price_impact_tooltip2')])}
              isError={isPriceImpactError}
            />
            <TradeMenuRow
              title={lang('Minimum Received')}
              value={minimumReceived}
              emptyValue={noDataText}
              hint={renderHint([lang('$swap_minimum_received_tooltip1'), lang('$swap_minimum_received_tooltip2')])}
            />
            <TradeMenuRow
              title={lang('Slippage')}
              value={`${slippage}%`}
              emptyValue={noDataText}
              hint={renderHint([lang('$swap_slippage_tooltip1'), lang('$swap_slippage_tooltip2')])}
              onClick={handleSlippageClick}
            />
          </>
        )}
      </>
    );
  }

  function renderHint(messages: string[]) {
    return messages.map((message) => <span>{message}</span>);
  }

  return (
    <TradeHeaderMenu
      ariaLabel={lang('Swap Details')}
      icon={mode === 'card' ? 'icon-info' : 'icon-menu-params'}
      testId={getTestId('token_trade_settings')}
    >
      {renderContent}
    </TradeHeaderMenu>
  );
}

export default memo(TokenTradeMenu);
