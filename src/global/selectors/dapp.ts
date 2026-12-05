import type {
  ApiBaseCurrency, ApiCurrencyRates, ApiDappTransfer, ApiNetwork, ApiTokenWithPrice,
} from '../../api/types';
import type { Account, GlobalState } from '../types';
import { SignDataState, TransferState, WalletConnectPayState } from '../types';

import { STON_PTON_TOKEN_ID, TONCOIN, UNKNOWN_TOKEN } from '../../config';
import { parseAccountId } from '../../util/account';
import { calculateTokenPrice } from '../../util/calculatePrice';
import { getChainConfig } from '../../util/chain';
import { toBig } from '../../util/decimals';
import memoize from '../../util/memoize';
import { isNftTransferPayload, isTokenTransferPayload } from '../../util/ton/transfer';
import { filterAccountsByNetwork, selectCurrentAccountState } from './accounts';

// Cheap operations are dominated by the network fee, so showing their total would only mislead
const MIN_TOTAL_AMOUNT_USD = 0.5;

// The modals open by these states, which a request sets before it gets its `promiseId`
export function selectIsDappRequestOpen(global: GlobalState) {
  return Boolean(
    global.dappConnectRequest
    || global.currentDappTransfer.state !== TransferState.None
    || global.currentDappSignData.state !== SignDataState.None
    || global.currentWalletConnectPay.state !== WalletConnectPayState.None
    || global.currentWalletConnectPay.promiseId,
  );
}

// `memoize` keeps one result per function, so the request's network gets a function of its own:
// one shared with the current network would miss on every call while the two networks differ
const selectRequestNetworkAccountsMemoized = memoize((
  network: ApiNetwork,
  accountsById?: Record<string, Account>,
) => filterAccountsByNetwork(network, accountsById));

/** The accounts of the network the sign data request was accepted on, whichever network is current by now */
export function selectDappSignDataNetworkAccounts(global: GlobalState) {
  const { accountId } = global.currentDappSignData;

  return accountId
    ? selectRequestNetworkAccountsMemoized(parseAccountId(accountId).network, global.accounts?.byId)
    : undefined;
}

const selectCurrentDappTransferTotalsMemoized = memoize((
  transactions: ApiDappTransfer[] | undefined,
) => {
  const amountsByTokenId: Record<string, bigint> = {};
  const addTokenIdAmount = (tokenId: string, amount: bigint) => {
    amountsByTokenId[tokenId] = (amountsByTokenId[tokenId] ?? 0n) + amount;
  };

  let isScam = false;
  let isDangerous = false;
  let hasStateInit = false;
  let nftCount = 0;

  for (const transaction of transactions ?? []) {
    if (transaction.isScam) isScam = true;
    if (transaction.isDangerous) isDangerous = true;
    if (transaction.stateInit) hasStateInit = true;

    addTokenIdAmount(
      getChainConfig(transaction.chain).nativeToken.tokenId,
      transaction.amount + transaction.networkFee,
    );

    if (isTokenTransferPayload(transaction.payload)) {
      addTokenIdAmount(transaction.payload.tokenId, transaction.payload.amount);
    } else if (isNftTransferPayload(transaction.payload)) {
      nftCount++;
    }
  }

  return {
    amountsByTokenId,
    isScam,
    isDangerous,
    hasStateInit,
    nftCount,
  };
});

const selectDappTransferInsufficientTokensMemoized = memoize((
  amountsByTokenId: Record<string, bigint>,
  balances: Record<string, bigint> | undefined,
  tokensByTokenId: Record<string, ApiTokenWithPrice> | undefined,
): string | undefined => {
  if (!balances || !tokensByTokenId) {
    return undefined;
  }

  const insufficientTokens: string[] = [];

  for (const [tokenId, requiredAmount] of Object.entries(amountsByTokenId)) {
    const token = tokensByTokenId[tokenId] ?? UNKNOWN_TOKEN;

    // pTON is the STON.fi wrapper that lets its routers swap Toncoin as if it were a jetton. The wallet never holds
    // pTON: a swap attaches Toncoin to the message, and the router's pTON wallet wraps it. So the pTON amount must be
    // covered by the Toncoin balance, and a shortage is reported as a lack of Toncoin.
    const balanceTokenId = tokenId === STON_PTON_TOKEN_ID ? TONCOIN.tokenId : tokenId;
    const availableBalance = balances[balanceTokenId] ?? 0n;

    if (availableBalance < requiredAmount) {
      const symbol = tokenId === STON_PTON_TOKEN_ID ? TONCOIN.symbol : token.symbol;
      insufficientTokens.push(symbol);
    }
  }

  return insufficientTokens.length > 0 ? insufficientTokens.join(', ') : undefined;
});

export function selectCurrentDappTransferTotals(global: GlobalState) {
  const { transactions } = global.currentDappTransfer;
  return selectCurrentDappTransferTotalsMemoized(transactions);
}

/**
 * The value of everything leaving the wallet, including the network fees, in the base currency.
 *
 * Tokens with an unknown price are skipped, so NFT-only requests end up with no value at all.
 * Returns `undefined` when the value is too small to tell the user anything useful.
 */
export const selectDappTransferTotalInBaseCurrency = memoize((
  amountsByTokenId: Record<string, bigint>,
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
): string | undefined => {
  let totalUsd = 0;

  for (const [tokenId, amount] of Object.entries(amountsByTokenId)) {
    // A STON.fi swap from Toncoin sends the Toncoin itself as the message amount, which is already in the Toncoin
    // total. The payload repeats the same value as a pTON transfer, so pricing it would count the swap twice.
    if (tokenId === STON_PTON_TOKEN_ID) continue;

    const token = tokensByTokenId[tokenId];
    if (!token?.priceUsd) continue;

    totalUsd += toBig(amount, token.decimals).toNumber() * token.priceUsd;
  }

  if (totalUsd <= MIN_TOTAL_AMOUNT_USD) {
    return undefined;
  }

  return calculateTokenPrice(totalUsd, baseCurrency, currencyRates).toString();
});

export function selectCurrentDappTransferTotalInBaseCurrency(global: GlobalState) {
  const { amountsByTokenId } = selectCurrentDappTransferTotals(global);

  return selectDappTransferTotalInBaseCurrency(
    amountsByTokenId,
    global.tokenInfo.byTokenId,
    global.settings.baseCurrency,
    global.currencyRates,
  );
}

export function selectDappTransferInsufficientTokens(global: GlobalState): string | undefined {
  const accountState = selectCurrentAccountState(global);
  const balances = accountState?.balances?.byTokenId;
  const tokensByTokenId = global.tokenInfo.byTokenId;
  const { amountsByTokenId } = selectCurrentDappTransferTotals(global);

  return selectDappTransferInsufficientTokensMemoized(amountsByTokenId, balances, tokensByTokenId);
}
