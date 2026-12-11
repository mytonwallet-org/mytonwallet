import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';

import type { UiAddonSearchItem } from '../../addons';
import type { ApiBaseCurrency } from '../../api/types';
import type { AccountBalance } from '../../global/selectors';
import type { Account, PerpsCurrency } from '../../global/types';
import type { LangFn } from '../../util/langProvider';
import type { TokenType } from '../../util/tokenSearch';
import type { SearchResult } from './types';

import renderText from '../../global/helpers/renderText';
import { getAccountTitle, getMainAccountAddress } from '../../util/account';
import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import buildClassName from '../../util/buildClassName';
import { getChainTitle } from '../../util/chain';
import { formatDuration, MINUTE } from '../../util/dateFormat';
import { toDecimal } from '../../util/decimals';
import { getTelegramAvatarUrlFromDomain } from '../../util/dns';
import { formatCurrency, getShortCurrencySymbol } from '../../util/formatNumber';
import getTestId from '../../util/getTestId';
import { shortenAddress } from '../../util/shortenAddress';
import { getIsChainBadgeShown, getIsRwaStockToken, getTokenName } from '../../util/tokens';
import { getHostnameFromUrl } from '../../util/url';
import { getUiAddon } from '../../addons';
import { getAgentThreadOwnTitle, getAgentThreadTitle } from '../agentV2/agentThreadListSections';
import { buildPerpsToken } from '../futures/helpers/buildPerpsSections';
import {
  formatLeverage, formatPerpsMoney, formatPerpsMoneyRounded, getSideLabel,
} from '../futures/helpers/formatPerps';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AgentSearchGlyph from '../agent/AgentSearchGlyph';
import NftImage from '../common/NftImage';
import TokenIcon from '../common/TokenIcon';
import TokenTitle from '../common/TokenTitle';
import Image from '../ui/Image';
import SensitiveData from '../ui/SensitiveData';
import WalletAvatar from '../ui/WalletAvatar';

import styles from './SearchResultItem.module.scss';

interface OwnProps {
  id: string;
  result: SearchResult;
  isBestMatch?: boolean;
  isSelected?: boolean;
  baseCurrency: ApiBaseCurrency;
  /** The currency of the prices and the positions of futures markets */
  perpsCurrency: PerpsCurrency;
  isSensitiveDataHidden?: boolean;
  areTokenNamesLocalized?: boolean;
  areChainBadgesShown?: boolean;
  walletBalance?: AccountBalance;
  onOpen: (result: SearchResult) => void;
}

interface ResultParts {
  icon: TeactNode;
  title: TeactNode;
  subtitle?: TeactNode;
  end?: TeactNode;
}

function SearchResultItem({
  id,
  result,
  isBestMatch,
  isSelected,
  baseCurrency,
  perpsCurrency,
  isSensitiveDataHidden,
  areTokenNamesLocalized,
  areChainBadgesShown,
  walletBalance,
  onOpen,
}: OwnProps) {
  const lang = useLang();
  const isAgentBestMatch = isBestMatch && result.kind === 'askAgent';

  const handleClick = useLastCallback(() => {
    onOpen(result);
  });

  function renderParts(): ResultParts {
    switch (result.kind) {
      case 'token':
        return renderToken(result.token);
      case 'nft':
        return {
          icon: <NftImage url={result.nft.thumbnail} alt={result.nft.name} className={styles.nftImage} />,
          title: result.nft.name || lang('NFT'),
          subtitle: lang('NFT'),
        };
      case 'collection':
        return {
          icon: renderFontIcon('icon-show-all-collectibles'),
          title: result.collection.name,
          subtitle: lang('Collection'),
        };
      case 'app':
        return {
          icon: <Image url={result.iconUrl} className={styles.appIcon} imageClassName={styles.appImage} />,
          title: result.name,
          subtitle: result.description
            ? renderText(result.description, ['simple_markdown'])
            : getHostnameFromUrl(result.url),
          end: <span className={styles.openButton}>{lang('Open')}</span>,
        };
      case 'futuresMarket':
        return renderFuturesMarket(result);
      case 'addonItem':
        return renderAddonItem(result.item);
      case 'addonSearch':
        return {
          icon: <span className={styles.addonGlyph}>{getUiAddon()?.explore.renderGlyph()}</span>,
          title: lang(getUiAddon()?.search?.showAllLabel ?? ''),
        };
      case 'wallet':
        return renderWallet(result.accountId, result.account);
      case 'externalWallet':
        return renderExternalWallet(result);
      case 'action':
        return {
          icon: renderFontIcon(buildClassName(styles.actionIcon, result.entry.iconClassName)),
          title: lang(result.entry.titleKey),
        };
      case 'setting':
        return {
          icon: <img src={result.entry.iconUrl} className={styles.settingIcon} alt="" draggable={false} />,
          title: lang(result.entry.titleKey),
          subtitle: result.entry.subtitleKey && lang(result.entry.subtitleKey),
        };
      case 'site': {
        const host = getHostnameFromUrl(result.url);

        return {
          icon: renderFontIcon('icon-globe'),
          title: result.title,
          subtitle: result.visitedAt ? `${host} · ${formatTimeAgo(lang, result.visitedAt, '$visited_ago')}` : host,
        };
      }
      case 'recentSearch':
        return {
          icon: renderFontIcon('icon-menu-reload'),
          title: result.query,
          subtitle: formatTimeAgo(lang, result.searchedAt, '$ago'),
        };
      case 'chat': {
        const { thread, preview } = result.item;

        return {
          icon: thread.icon ? <span className={styles.chatIcon}>{thread.icon}</span> : <AgentSearchGlyph />,
          title: getAgentThreadTitle(lang, result.item),
          // A preview that names the chat is not repeated under it
          subtitle: getAgentThreadOwnTitle(lang, result.item) ? preview : undefined,
        };
      }
      case 'askAgent':
        return {
          icon: <AgentSearchGlyph className={isAgentBestMatch ? styles.agentGlyphGradient : undefined} />,
          title: result.query ?? lang('Ask Agent'),
          subtitle: result.query ? undefined : lang('$universal_search_start_conversation'),
        };
      case 'searchWeb':
        return {
          icon: renderFontIcon('icon-search'),
          title: result.query,
        };
      case 'openWebsite':
        return {
          icon: renderFontIcon('icon-globe'),
          title: result.title,
        };
      case 'openInApp':
        return {
          icon: renderFontIcon('icon-link'),
          title: result.url,
        };
    }
  }

  function renderToken(token: TokenType): ResultParts {
    const shortBaseSymbol = getShortCurrencySymbol(baseCurrency);
    const amount = toDecimal(token.amount, token.decimals);

    return {
      icon: (
        <TokenIcon
          token={token}
          size="middle"
          withChainIcon={getIsChainBadgeShown(token, areChainBadgesShown)}
        />
      ),
      title: (
        <TokenTitle
          tokenName={getTokenName(lang, token, areTokenNamesLocalized)}
          tokenLabel={token.label}
          isRwaStock={getIsRwaStockToken(token)}
        />
      ),
      subtitle: token.price > 0 ? formatCurrency(token.price, shortBaseSymbol) : undefined,
      end: (
        <>
          {renderSensitiveData(
            token.tokenId,
            formatCurrency(amount, token.symbol, getAssetAmountFractionDigits(token, amount)),
            styles.amount,
          )}
          {renderSensitiveData(token.tokenId, formatCurrency(token.totalValue, shortBaseSymbol), styles.value)}
        </>
      ),
    };
  }

  function renderFuturesMarket({ asset, position }: Extract<SearchResult, { kind: 'futuresMarket' }>): ResultParts {
    const token = buildPerpsToken(asset);

    return {
      icon: <TokenIcon token={token} size="middle" />,
      title: <TokenTitle tokenName={token.name} tokenLabel={token.label} isRwaStock={getIsRwaStockToken(token)} />,
      subtitle: formatPerpsMoney(asset.context.markPx, perpsCurrency),
      end: position ? (
        <>
          <span className={buildClassName(styles.amount, styles.endText)}>
            {`${getSideLabel(lang, position.side)} ${formatLeverage(position.raw.leverage.value)}`}
          </span>
          {renderSensitiveData(asset.id, formatPerpsMoneyRounded(position.equity, perpsCurrency), styles.value)}
        </>
      ) : <span className={buildClassName(styles.amount, styles.endText)}>{asset.symbol}</span>,
    };
  }

  function renderAddonItem(item: UiAddonSearchItem): ResultParts {
    const { icon, subtitle, endText } = getUiAddon()?.search?.renderItem(item.data) ?? {};

    return {
      icon,
      title: item.title,
      subtitle,
      end: endText === undefined ? undefined : (
        <span className={buildClassName(styles.amount, styles.endText)}>{endText}</span>
      ),
    };
  }

  function renderWallet(accountId: string, account: Account): ResultParts {
    const title = getAccountTitle(account);
    const domain = Object.values(account.byChain).find((chain) => chain.domain)?.domain;

    return {
      icon: (
        <WalletAvatar
          title={title}
          accountId={accountId}
          className={styles.walletAvatar}
          imageUrl={getTelegramAvatarUrlFromDomain(account.byChain.ton?.domain)}
        />
      ),
      title,
      subtitle: walletBalance
        ? renderSensitiveData(accountId, formatCurrency(walletBalance.value, walletBalance.currencySymbol))
        : domain ?? shortenAddress(getMainAccountAddress(account.byChain) ?? ''),
    };
  }

  // The subtitle tells what the title does not: the address under a name or a domain, and the network otherwise
  function renderExternalWallet({
    chain, address, addressName, domain,
  }: Extract<SearchResult, { kind: 'externalWallet' }>): ResultParts {
    const shortAddress = shortenAddress(address)!;
    const title = addressName ?? domain ?? shortAddress;
    let subtitle = getChainTitle(chain);
    if (addressName && domain) {
      subtitle = `${domain} · ${shortAddress}`;
    } else if (addressName || domain) {
      subtitle = shortAddress;
    }

    return {
      icon: (
        <WalletAvatar
          title={title}
          className={styles.walletAvatar}
          imageUrl={getTelegramAvatarUrlFromDomain(domain)}
        />
      ),
      title,
      subtitle,
    };
  }

  function renderSensitiveData(seed: string, content: string, className?: string) {
    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        min={4}
        max={10}
        seed={seed}
        rows={2}
        cellSize={8}
        align={className ? 'right' : 'left'}
        className={className}
        contentClassName={className && styles.endContent}
      >
        {className ? <span className={styles.endText}>{content}</span> : content}
      </SensitiveData>
    );
  }

  const { icon, title, subtitle, end } = renderParts();
  const hasSubtitle = Boolean(subtitle);

  // The focus stays in the search field, which moves the selection over the rows
  return (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={isSelected}
      data-testid={getTestId('search_item_row')}
      data-kind={result.kind}
      className={buildClassName(
        styles.root,
        !hasSubtitle && styles.singleLine,
        isBestMatch && styles.bestMatch,
        isAgentBestMatch && styles.agentBestMatch,
        isSelected && styles.selected,
      )}
      onClick={handleClick}
    >
      <div className={styles.icon}>{icon}</div>
      <div className={styles.text}>
        <div className={buildClassName(styles.title, isAgentBestMatch && styles.agentTitle)}>{title}</div>
        {hasSubtitle && <div className={styles.subtitle}>{subtitle}</div>}
      </div>
      {Boolean(end) && <div className={styles.end}>{end}</div>}
    </div>
  );
}

export default memo(SearchResultItem);

function renderFontIcon(className: string) {
  return <i className={buildClassName(styles.fontIcon, className)} aria-hidden />;
}

function formatTimeAgo(lang: LangFn, date: number, templateKey: '$ago' | '$visited_ago') {
  const elapsed = Date.now() - date;
  if (elapsed < MINUTE) return lang('just now');

  return lang(templateKey, { time: formatDuration(lang, elapsed, Math.floor) }) as string;
}
