import type { TradeDirection } from '../../../global/types';
import type { TokenType } from '../../../util/tokenSearch';

export type TradeCategory = 'all' | 'fiat' | 'stablecoins' | 'tokens';

export const TRADE_CATEGORIES: { value: TradeCategory; title: string }[] = [
  { value: 'all', title: 'All' },
  { value: 'fiat', title: 'Fiat' },
  { value: 'stablecoins', title: 'Stablecoins' },
  { value: 'tokens', title: 'Tokens' },
];

/** The category tabs of "Pay With" appear once it lists more than this many tokens */
export const MIN_OWNED_TOKENS_FOR_CATEGORIES = 5;

interface BuildTradeSectionsInput<T extends TokenType> {
  direction: TradeDirection;
  category: TradeCategory;
  /** The token being bought or sold, which cannot be its own counterpart */
  screenTokenId?: string;
  /** The account tokens; those without a balance are left out unless `shouldListEmptyTokens` */
  userTokens: T[];
  /** The account tokens without a balance stay, below the funded ones */
  shouldListEmptyTokens?: boolean;
  /** The popular swap tokens, or every match when searching */
  popularTokens: T[];
  /** Every swap token, the source of the stablecoin section, or every match when searching */
  swapTokens: T[];
  isStablecoin: (tokenId: string) => boolean;
  /** The lists are search matches: every match is listed, in the order of the search ranking */
  isSearch?: boolean;
}

interface TradeSections<T extends TokenType> {
  my: T[];
  stablecoins: T[];
  tokens: T[];
}

/**
 * Groups the Buy / Sell asset picker. "You Receive" (selling) lists the owned tokens, then the stablecoins,
 * then the popular tokens; "Pay With" (buying) lists only the owned tokens. The owned tokens go by value,
 * the rest by name.
 *
 * On the "Stablecoins" tab the owned group shrinks to stablecoins and the rest are listed separately.
 * On the "Tokens" tab the popular group includes stablecoins instead of a separate section.
 */
export function buildTradeSections<T extends TokenType>({
  direction,
  category,
  screenTokenId,
  userTokens,
  shouldListEmptyTokens,
  popularTokens,
  swapTokens,
  isStablecoin,
  isSearch,
}: BuildTradeSectionsInput<T>): TradeSections<T> {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  const owned = userTokens.filter((token) => (
    (shouldListEmptyTokens || token.amount > 0n) && token.tokenId !== screenTokenId
  ));
  if (!isSearch) {
    owned.sort((a, b) => (
      Number(b.amount > 0n) - Number(a.amount > 0n)
      || Number(b.totalValue) - Number(a.totalValue)
      || byName(a, b)
    ));
  }

  const excludedTokenIds = new Set(owned.map((token) => token.tokenId));
  if (screenTokenId) {
    excludedTokenIds.add(screenTokenId);
  }

  const my = category === 'fiat'
    ? []
    : category === 'stablecoins'
      ? owned.filter((token) => isStablecoin(token.tokenId))
      : owned;

  if (direction === 'buy') {
    return { my, stablecoins: [], tokens: [] };
  }

  const stablecoins = category === 'all' || category === 'stablecoins'
    ? swapTokens.filter((token) => isStablecoin(token.tokenId) && !excludedTokenIds.has(token.tokenId))
    : [];
  const tokens = category === 'all' || category === 'tokens'
    ? popularTokens.filter((token) => (
      !excludedTokenIds.has(token.tokenId) && (category === 'tokens' || !isStablecoin(token.tokenId))
    ))
    : [];
  if (!isSearch) {
    stablecoins.sort(byName);
    tokens.sort(byName);
  }

  return { my, stablecoins, tokens };
}
