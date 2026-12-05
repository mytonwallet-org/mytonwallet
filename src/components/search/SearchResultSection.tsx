import type { TeactNode } from '../../lib/teact/teact';
import React, { useRef } from '../../lib/teact/teact';

import type { ApiBaseCurrency } from '../../api/types';
import type { AccountBalance } from '../../global/selectors';
import type { PerpsCurrency } from '../../global/types';
import type { SearchResult, SearchSection, SearchSectionKey } from './types';

import buildClassName from '../../util/buildClassName';
import { split } from '../../util/iteratees';
import { animateHeightReveal, animateShift } from '../../util/layoutChangeAnimation';
import { getIsRwaStockToken } from '../../util/tokens';
import { IS_TOUCH_ENV } from '../../util/windowEnvironment';
import { getUiAddon } from '../../addons';
import buildAgentV2StarterHintEntryPoint from '../agent/helpers/buildAgentV2StarterHintEntryPoint';

import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useDragScroll from '../../hooks/useDragScroll';
import useHeightChange from '../../hooks/useHeightChange';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Transition from '../ui/Transition';
import SearchResultItem from './SearchResultItem';
import SearchResultSkeleton from './SearchResultSkeleton';

import followupStyles from '../agentV2/AgentV2Conversation.module.scss';
import styles from './SearchResultSection.module.scss';

interface OwnProps {
  section: SearchSection;
  /** The position of the first row among the rows of all sections, which the keyboard selection counts */
  firstIndex: number;
  activeIndex: number;
  /** A row's id is this prefix followed by its position */
  resultIdPrefix: string;
  hasSeparator?: boolean;
  /** A control at the end of the header, such as a switch of the section contents */
  headerControl?: TeactNode;
  /** A switch of the lists, and of the wallet skeleton to the best match, plays out. It is off while the panel fades in. */
  isModeSwitchAnimated?: boolean;
  baseCurrency: ApiBaseCurrency;
  /** The currency of the prices and the positions of futures markets */
  perpsCurrency: PerpsCurrency;
  isSensitiveDataHidden?: boolean;
  areTokenNamesLocalized?: boolean;
  areChainBadgesShown?: boolean;
  walletBalancesByAccountId?: Record<string, AccountBalance>;
  onOpen: (result: SearchResult) => void;
  onSupportClick: NoneToVoidFunction;
}

const ROWS_PER_COLUMN = 3;
const HINT_ROW_COUNT = 3;
const MODE_SWITCH_DURATION_MS = 250;

const SECTION_TITLE_KEYS: Record<Exclude<SearchSectionKey, 'bestMatch'>, string> = {
  viewWallet: 'View Wallet',
  chats: 'Chats',
  tokens: 'Tokens and Stocks',
  collectibles: 'Collectibles',
  apps: 'Apps',
  futures: 'Futures',
  get addon() {
    return getUiAddon()?.tab.label ?? '';
  },
  wallets: 'Wallets',
  actions: 'Actions',
  settings: 'Settings',
  askAgent: 'Ask Agent',
  recentSearches: 'Recent Searches',
  sites: 'Sites',
  searchWeb: 'Search in Google',
};

const BEST_MATCH_TITLE_KEYS: Record<SearchResult['kind'], string> = {
  token: 'Token',
  nft: 'Collectible',
  collection: 'Collection',
  app: 'App',
  futuresMarket: 'Futures',
  get addonItem() {
    return getUiAddon()?.tab.label ?? '';
  },
  get addonSearch() {
    return getUiAddon()?.tab.label ?? '';
  },
  wallet: 'Wallet',
  externalWallet: 'View Wallet',
  action: 'Action',
  setting: 'Settings',
  site: 'Site',
  recentSearch: 'Recent Search',
  chat: 'Recent Chat',
  askAgent: 'Ask Agent',
  searchWeb: 'Search in Google',
  openWebsite: 'Open Website',
  openInApp: 'Open in App',
};

/**
 * A titled group of results. More than 3 rows lay out in columns of 3 that scroll sideways. The Agent's suggestions
 * take the place of the rows as 3 rows of buttons that scroll sideways together.
 *
 * A section of the empty query cross-fades its content as it switches between its two lists. It takes the height of
 * the new list at once: its clip moves from the old height to the new one, so a shorter section keeps the outgoing
 * list off the sections below, and the sections below move from their old places. The skeleton of a looked up wallet
 * cross-fades into the best match the same way. Without `isModeSwitchAnimated` the new content shows at once.
 */
function SearchResultSection({
  section: {
    key, results, isLoading, suggestions, emptyMode,
  },
  firstIndex,
  activeIndex,
  resultIdPrefix,
  hasSeparator,
  headerControl,
  isModeSwitchAnimated,
  baseCurrency,
  perpsCurrency,
  isSensitiveDataHidden,
  areTokenNamesLocalized,
  areChainBadgesShown,
  walletBalancesByAccountId,
  onOpen,
  onSupportClick,
}: OwnProps) {
  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const rootRef = useRef<HTMLDivElement>();
  const isBestMatch = key === 'bestMatch';
  // The skeleton of a looked up wallet and the best match take one place, which the panel keeps for both
  const isBestMatchPlace = isBestMatch || key === 'viewWallet';
  const title = lang(isBestMatch ? getBestMatchTitleKey(results[0]) : SECTION_TITLE_KEYS[key]);

  // Set for the cross-fade between the two lists, the only height change that plays out. A section changes its
  // height for a new query as well, but the sections around it change along with it then. A query typed during
  // the cross-fade removes the transition, which then reports its end only on its one-second timeout.
  const isSwitchingModeRef = useRef(false);
  if (!emptyMode) isSwitchingModeRef.current = false;

  const handleModeSwitchStart = useLastCallback(() => {
    isSwitchingModeRef.current = true;
  });

  const handleModeSwitchStop = useLastCallback(() => {
    isSwitchingModeRef.current = false;
  });

  const handleHeightChange = useLastCallback((prevHeight: number, nextHeight: number) => {
    if (!isSwitchingModeRef.current) return;

    const root = rootRef.current!;
    animateHeightReveal(root, prevHeight, nextHeight, MODE_SWITCH_DURATION_MS);

    for (let element = root.nextElementSibling; element; element = element.nextElementSibling) {
      animateShift(element as HTMLElement, 0, prevHeight - nextHeight, MODE_SWITCH_DURATION_MS);
    }
  });

  useHeightChange(rootRef, handleHeightChange);

  function renderResult(result: SearchResult, index: number) {
    const rowIndex = firstIndex + index;

    return (
      <SearchResultItem
        key={rowIndex}
        id={`${resultIdPrefix}${rowIndex}`}
        result={result}
        isBestMatch={isBestMatch}
        isSelected={rowIndex === activeIndex}
        baseCurrency={baseCurrency}
        perpsCurrency={perpsCurrency}
        isSensitiveDataHidden={isSensitiveDataHidden}
        areTokenNamesLocalized={areTokenNamesLocalized}
        areChainBadgesShown={areChainBadgesShown}
        walletBalance={result.kind === 'wallet' ? walletBalancesByAccountId?.[result.accountId] : undefined}
        onOpen={onOpen}
      />
    );
  }

  function renderColumns() {
    return (
      <SideScroll className={buildClassName(styles.carousel, !isPortrait && styles.carouselLandscape, 'no-scrollbar')}>
        {split(results, ROWS_PER_COLUMN).map((column, columnIndex) => (
          <div key={columnIndex} className={buildClassName(styles.column, !isPortrait && styles.columnLandscape)}>
            {column.map((result, index) => renderResult(result, columnIndex * ROWS_PER_COLUMN + index))}
          </div>
        ))}
      </SideScroll>
    );
  }

  function renderHints({ starterHints, hints, hasSupport }: NonNullable<SearchSection['suggestions']>) {
    const buttons = hints.map((hint) => (
      <button
        key={hint.id}
        type="button"
        className={buildClassName(followupStyles.followupButton, styles.hint)}
        onClick={() => onOpen({
          kind: 'askAgent',
          query: hint.prompt,
          hintEntryPoint: starterHints && buildAgentV2StarterHintEntryPoint(starterHints, hint.id),
        })}
      >
        <span className={buildClassName(followupStyles.followupLabel, styles.hintLabel)}>{hint.title}</span>
      </button>
    ));
    if (hasSupport) {
      buttons.push(
        <button
          key="support"
          type="button"
          className={buildClassName(followupStyles.followupButton, followupStyles.followupSupport, styles.hint)}
          onClick={onSupportClick}
        >
          <span className={buildClassName(followupStyles.followupLabel, styles.hintLabel)}>
            {lang('$agent_support_contact')}
          </span>
        </button>,
      );
    }
    return (
      <SideScroll className={buildClassName(styles.hints, !isPortrait && styles.carouselLandscape, 'no-scrollbar')}>
        {splitHintsIntoRows(buttons).map((row, rowIndex) => (
          <div key={rowIndex} className={styles.hintRow}>{row}</div>
        ))}
      </SideScroll>
    );
  }

  function renderContent() {
    if (isLoading) return <SearchResultSkeleton />;
    if (suggestions) return renderHints(suggestions);

    return results.length > ROWS_PER_COLUMN ? renderColumns() : <div>{results.map(renderResult)}</div>;
  }

  return (
    <div ref={rootRef} className={buildClassName(styles.root, !isPortrait && styles.rootLandscape)}>
      {hasSeparator && <div className={styles.separator} />}
      <div className={styles.header}>
        <span className={styles.title}>{title}</span>
        {headerControl}
      </div>
      {isBestMatchPlace && (
        <Transition
          name={isModeSwitchAnimated ? 'fade' : 'none'}
          activeKey={isLoading ? 0 : 1}
          shouldCleanup
          className={styles.modeTransition}
          slideClassName={styles.modeSlide}
          onStart={handleModeSwitchStart}
          onStop={handleModeSwitchStop}
        >
          {renderContent()}
        </Transition>
      )}
      {!isBestMatchPlace && (emptyMode ? (
        <Transition
          name={isModeSwitchAnimated ? 'fade' : 'none'}
          activeKey={emptyMode.mode === 'recent' ? 0 : 1}
          shouldCleanup
          className={styles.modeTransition}
          slideClassName={styles.modeSlide}
          onStart={handleModeSwitchStart}
          onStop={handleModeSwitchStop}
        >
          {renderContent()}
        </Transition>
      ) : renderContent())}
    </div>
  );
}

export default SearchResultSection;

/**
 * A row that scrolls sideways, which a mouse drags as a finger does. Each row keeps its own drag, as the lists of a
 * section cross-fade and both stay in the DOM for a while.
 */
function SideScroll({ className, children }: { className: string; children: TeactNode }) {
  const ref = useRef<HTMLDivElement>();

  useDragScroll({ containerRef: ref, isDisabled: IS_TOUCH_ENV });

  return <div ref={ref} className={className}>{children}</div>;
}

function getBestMatchTitleKey(result: SearchResult) {
  if (result.kind === 'token' && getIsRwaStockToken(result.token)) return 'Stock';

  return BEST_MATCH_TITLE_KEYS[result.kind];
}

// The first suggestions go down the first column, so they are on the screen before any scrolling
function splitHintsIntoRows<T>(hints: T[]) {
  const rows = Array.from({ length: Math.min(hints.length, HINT_ROW_COUNT) }, (): T[] => []);
  hints.forEach((hint, index) => {
    rows[index % HINT_ROW_COUNT].push(hint);
  });

  return rows;
}
