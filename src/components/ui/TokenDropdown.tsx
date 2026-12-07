import React, { memo, useMemo } from '../../lib/teact/teact';

import type { ApiTokenWithPrice } from '../../api/types';

import getChainNetworkIcon from '../../util/swap/getChainNetworkIcon';
import { getIsNativeToken, getIsRwaStockToken } from '../../util/tokens';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Dropdown, { type DropdownItem } from './Dropdown';

import styles from './TokenDropdown.module.scss';

export type TokenWithId = Pick<ApiTokenWithPrice, 'tokenId' | 'symbol' | 'image' | 'chain' | 'keywords'> & {
  /**
   * The token unique id to use instead of tokenId.
   * Made for cases when there multiple dropdown items with the same token.
   */
  id?: string;
};

interface OwnProps<T extends TokenWithId> {
  selectedToken?: T | string;
  allTokens?: T[];
  withChainIcon?: boolean;
  theme?: 'purple';
  isInMode?: boolean;
  isDisabled?: boolean;
  testId?: string;
  /** `id` is the token tokenId, unless an `id` property is specified explicitly in the `allTokens` items */
  onChange?: (id: string, token: T) => void;
  onOpen?: NoneToVoidFunction;
}

const EMPTY_TOKEN_LIST: never[] = [];

function TokenDropdown<T extends TokenWithId>({
  selectedToken,
  allTokens = EMPTY_TOKEN_LIST,
  withChainIcon,
  theme,
  isInMode,
  isDisabled,
  testId,
  onChange,
  onOpen,
}: OwnProps<T>) {
  const lang = useLang();

  const buttonPrefixText = lang('$in_currency', { currency: '' });
  const buttonPrefix = useMemo(
    () => {
      return isInMode && (
        <span className={styles.prefix}>
          {buttonPrefixText}
        </span>
      );
    },
    [isInMode, buttonPrefixText],
  );

  const items = useMemo(
    () => allTokens.map((token) => tokenToDropdownItem(token, withChainIcon)),
    [allTokens, withChainIcon],
  );

  const tokenById = useMemo(
    () => allTokens.reduce<Record<string, T>>((byId, token) => {
      byId[getTokenId(token)] = token;
      return byId;
    }, {}),
    [allTokens],
  );

  const handleChange = useLastCallback((id: string) => {
    const token = tokenById[id];
    onChange?.(id, token);
  });

  if (!items.length) {
    return undefined;
  }

  const selectedTokenId = !selectedToken || typeof selectedToken === 'string'
    ? selectedToken
    : getTokenId(selectedToken);

  return (
    <Dropdown
      items={items}
      selectedValue={selectedTokenId}
      buttonPrefix={buttonPrefix}
      className={styles.dropdown}
      buttonClassName={styles.button}
      buttonIconClassName={styles.tokenIcon}
      menuClassName={theme && styles[theme]}
      arrow="expand"
      disabled={isDisabled}
      testId={testId}
      onChange={handleChange}
      onOpen={onOpen}
    />
  );
}

export default memo(TokenDropdown);

export function getTokenId(token: TokenWithId) {
  return token.id ?? token.tokenId;
}

export function tokenToDropdownItem(token: TokenWithId, isMultichainAccount?: boolean): DropdownItem {
  return {
    value: getTokenId(token),
    icon: token.image,
    iconClassName: getIsRwaStockToken(token) ? styles.rwaStockIcon : undefined,
    overlayIcon: isMultichainAccount && !getIsNativeToken(token.tokenId) ? getChainNetworkIcon(token.chain) : undefined,
    name: token.symbol,
  };
}
