import type {
  ApiBalanceByTokenId,
  ApiChain,
  ApiCurrencyRates,
  ApiTokenUpdateKind,
  ApiTokenWithPrice,
  ApiUpdate,
} from '../../api/types';

export type BalanceSource = 'push' | 'pull' | 'snapshot';

export interface ChainBalances {
  balances: ApiBalanceByTokenId;
  /** When the values were known to be current, in unix ms */
  observedAt: number;
  source: BalanceSource;
}

export interface CachedToken {
  token: ApiTokenWithPrice;
  /**
   * When the price was received. Absent unless the backend gave one: the SDK's own placeholders and the prices it
   * keeps after the backend stops giving them are not prices to count limits with.
   */
  pricedAt?: number;
}

/**
 * The SDK reports balances, tokens and rates only as pushed updates. This cache turns the updates for one account
 * into state that commands can query, and lets them wait for what they need.
 */
export class UpdateCache {
  #accountId?: string;

  #chainBalances = new Map<ApiChain, ChainBalances>();

  #tokens = new Map<string, CachedToken>();

  #hasTokenList = false;

  #currencyRates?: ApiCurrencyRates;

  #listeners = new Set<NoneToVoidFunction>();

  constructor(private readonly now = Date.now) {}

  /** Balances are kept for one account; updates for any other are ignored */
  trackAccount(accountId: string) {
    if (this.#accountId === accountId) return;

    this.#accountId = accountId;
    this.#chainBalances.clear();
  }

  handleUpdate = (update: ApiUpdate) => {
    switch (update.type) {
      case 'updateBalances':
        if (update.accountId !== this.#accountId) return;
        this.setChainBalances(update.chain, update.balances, 'push');
        break;

      case 'updateTokens':
        this.#handleTokens(update.kind, update.tokens, update.removedTokenIds);
        break;

      case 'updateCurrencyRates':
        this.#currencyRates = update.rates;
        this.#notify();
        break;
    }
  };

  setChainBalances(chain: ApiChain, balances: ApiBalanceByTokenId, source: BalanceSource, observedAt = this.now()) {
    const current = this.#chainBalances.get(chain);

    // Arrival order is not observation order: a slow pull can finish after a newer push
    if (current && current.observedAt > observedAt) return;

    this.#chainBalances.set(chain, { balances, observedAt, source });
    this.#notify();
  }

  getChainBalances(chain: ApiChain) {
    return this.#chainBalances.get(chain);
  }

  getAllChainBalances() {
    return this.#chainBalances;
  }

  getToken(tokenId: string) {
    return this.#tokens.get(tokenId);
  }

  /** Token metadata and listing from a snapshot, for tokens the SDK has not reported yet; its prices are not used */
  restoreTokens(tokens: ApiTokenWithPrice[]) {
    for (const token of tokens) {
      if (!this.#tokens.has(token.tokenId)) {
        this.#tokens.set(token.tokenId, { token });
      }
    }
  }

  get hasTokenList() {
    return this.#hasTokenList;
  }

  getCurrencyRates() {
    return this.#currencyRates;
  }

  /** Resolves with whether the condition became true before the deadline */
  waitUntil(condition: () => boolean, deadline: number) {
    if (condition()) return Promise.resolve(true);

    return new Promise<boolean>((resolve) => {
      const finish = (isMet: boolean) => {
        clearTimeout(timeout);
        this.#listeners.delete(listener);
        resolve(isMet);
      };

      const listener = () => {
        if (condition()) finish(true);
      };

      const timeout = setTimeout(() => finish(false), Math.max(0, deadline - this.now()));
      this.#listeners.add(listener);
    });
  }

  #handleTokens(
    kind: ApiTokenUpdateKind,
    tokens: Record<string, ApiTokenWithPrice>,
    removedTokenIds: string[] = [],
  ) {
    const receivedAt = this.now();

    for (const tokenId of removedTokenIds) {
      this.#tokens.delete(tokenId);
    }

    for (const [tokenId, token] of Object.entries(tokens)) {
      // Until its first backend answer, the SDK knows the listing of the chains' own tokens only
      const isListingKept = kind === 'fromCache' && !token.isFromBackend
        && this.#tokens.get(tokenId)?.token.isFromBackend;

      this.#tokens.set(tokenId, {
        token: isListingKept ? { ...token, isFromBackend: true } : token,
        pricedAt: kind !== 'fromCache' && token.isPriceFromBackend ? receivedAt : undefined,
      });
    }

    this.#hasTokenList = true;
    this.#notify();
  }

  #notify() {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
