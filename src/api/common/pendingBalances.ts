import type { ApiBalanceByTokenId, ApiChain, ApiNetwork, ApiUpdateBalances, OnApiUpdate } from '../types';

import { parseAccountId } from '../../util/account';
import { getChainConfig } from '../../util/chain';
import { getNativeToken } from '../../util/tokens';
import { MINUTE } from '../constants';

const PENDING_BALANCE_TTL = 15 * MINUTE;

type PendingDebit = {
  amount: bigint;
  timeout: ReturnType<typeof setTimeout>;
};

type ObservedBalance = {
  value: bigint;
  debits: Set<PendingDebit>;
};

const balancesByAccount = new Map<string, Map<ApiChain, Map<string, ObservedBalance>>>();

/** Records network observations before applying the pending transfers shown to the app. */
export function applyPendingBalances(update: ApiUpdateBalances): ApiUpdateBalances {
  const { accountId, chain, balances } = update;
  if (!getChainConfig(chain).shouldUsePendingBalances) return update;

  let accountBalances = balancesByAccount.get(accountId);
  if (!accountBalances) {
    accountBalances = new Map();
    balancesByAccount.set(accountId, accountBalances);
  }
  let chainBalances = accountBalances.get(chain);
  if (!chainBalances) {
    chainBalances = new Map();
    accountBalances.set(chain, chainBalances);
  }

  for (const [tokenId, balance] of chainBalances) {
    if (!(tokenId in balances)) {
      clearDebits(balance);
      chainBalances.delete(tokenId);
    }
  }

  const displayedBalances: ApiBalanceByTokenId = {};
  for (const [tokenId, value] of Object.entries(balances)) {
    let balance = chainBalances.get(tokenId);
    if (!balance) {
      balance = { value, debits: new Set() };
      chainBalances.set(tokenId, balance);
    } else if (balance.value !== value) {
      clearDebits(balance);
      balance.value = value;
    }
    displayedBalances[tokenId] = getDisplayedBalance(balance);
  }

  return { ...update, balances: displayedBalances };
}

export function capturePendingTransferBalances(
  accountId: string,
  chain: ApiChain,
  tokenId: string,
): ApiBalanceByTokenId {
  const balances: ApiBalanceByTokenId = {};
  if (!getChainConfig(chain).shouldUsePendingBalances) return balances;
  const chainBalances = balancesByAccount.get(accountId)?.get(chain);

  for (const balanceTokenId of [tokenId, getNativeToken(chain).tokenId]) {
    const balance = chainBalances?.get(balanceTokenId);
    if (balance) balances[balanceTokenId] = balance.value;
  }

  return balances;
}

/** Returns a function that takes the deduction back, for a transfer that turned out not to happen */
export function registerPendingTransfer(
  accountId: string,
  chain: ApiChain,
  transaction: { tokenId: string; amount: bigint; fee: bigint },
  balancesBeforeTransfer: ApiBalanceByTokenId,
  onUpdate: OnApiUpdate,
): NoneToVoidFunction | undefined {
  if (!getChainConfig(chain).shouldUsePendingBalances) return undefined;
  const chainBalances = balancesByAccount.get(accountId)?.get(chain);
  if (!chainBalances) return undefined;

  const { tokenId, amount, fee } = transaction;
  const nativeTokenId = getNativeToken(chain).tokenId;
  const amounts: ApiBalanceByTokenId = { [tokenId]: amount };
  amounts[nativeTokenId] = (amounts[nativeTokenId] ?? 0n) + fee;
  const registered: [ObservedBalance, PendingDebit][] = [];

  for (const [debitTokenId, debitAmount] of Object.entries(amounts)) {
    const balance = chainBalances.get(debitTokenId);
    if (!balance || balance.value !== balancesBeforeTransfer[debitTokenId] || debitAmount === 0n) continue;

    const debit: PendingDebit = {
      amount: debitAmount,
      timeout: setTimeout(() => {
        balance.debits.delete(debit);
        onUpdate({
          type: 'updateBalances',
          accountId,
          chain,
          balances: getDisplayedBalances(chainBalances),
        });
      }, PENDING_BALANCE_TTL),
    };
    balance.debits.add(debit);
    registered.push([balance, debit]);
  }

  if (!registered.length) return undefined;

  onUpdate({ type: 'updateBalances', accountId, chain, balances: getDisplayedBalances(chainBalances) });

  return () => {
    // A debit a newer observation or its timeout has already dropped must not trigger another update
    const live = registered.filter(([balance, debit]) => balance.debits.delete(debit));
    if (!live.length) return;

    live.forEach(([, debit]) => clearTimeout(debit.timeout));
    onUpdate({ type: 'updateBalances', accountId, chain, balances: getDisplayedBalances(chainBalances) });
  };
}

export function clearPendingBalances(accountId: string) {
  const accountBalances = balancesByAccount.get(accountId);
  if (!accountBalances) return;

  for (const chainBalances of accountBalances.values()) {
    for (const balance of chainBalances.values()) {
      clearDebits(balance);
    }
  }
  balancesByAccount.delete(accountId);
}

export function clearNetworkPendingBalances(network: ApiNetwork) {
  for (const accountId of balancesByAccount.keys()) {
    if (parseAccountId(accountId).network === network) clearPendingBalances(accountId);
  }
}

export function clearAllPendingBalances() {
  for (const accountId of balancesByAccount.keys()) {
    clearPendingBalances(accountId);
  }
}

function getDisplayedBalances(chainBalances: Map<string, ObservedBalance>): ApiBalanceByTokenId {
  return Object.fromEntries(Array.from(chainBalances, ([tokenId, balance]) => [tokenId, getDisplayedBalance(balance)]));
}

function getDisplayedBalance(balance: ObservedBalance) {
  let value = balance.value;
  for (const debit of balance.debits) {
    value -= debit.amount;
  }
  return value > 0n ? value : 0n;
}

function clearDebits(balance: ObservedBalance) {
  for (const debit of balance.debits) {
    clearTimeout(debit.timeout);
  }
  balance.debits.clear();
}
