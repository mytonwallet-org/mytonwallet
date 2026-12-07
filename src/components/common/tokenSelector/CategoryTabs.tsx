import React, { memo, useMemo } from '../../../lib/teact/teact';

import type { TabWithProperties } from '../../ui/TabList';
import type { TradeCategory } from '../helpers/buildTradeSections';

import { TRADE_CATEGORIES } from '../helpers/buildTradeSections';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TabList from '../../ui/TabList';

import styles from './CategoryTabs.module.scss';

interface OwnProps {
  isActive?: boolean;
  category: TradeCategory;
  /** Without fiat currencies to offer, the Fiat tab is left out, as on iOS */
  hasFiat: boolean;
  onChange: (value: TradeCategory) => void;
}

function CategoryTabs({
  isActive, category, hasFiat, onChange,
}: OwnProps) {
  const lang = useLang();

  const categories = useMemo(
    () => (hasFiat ? TRADE_CATEGORIES : TRADE_CATEGORIES.filter(({ value }) => value !== 'fiat')),
    [hasFiat],
  );
  const tabs = useMemo<TabWithProperties[]>(
    () => categories.map(({ title }, index) => ({ id: index, title: lang(title), className: styles.categoryTab })),
    [categories, lang],
  );
  const activeTab = categories.findIndex(({ value }) => value === category);

  const handleSwitchTab = useLastCallback((index: number) => {
    onChange(categories[index].value);
  });

  return (
    <TabList
      isActive={isActive}
      tabs={tabs}
      activeTab={activeTab}
      className={styles.categoryTabs}
      overlayClassName={styles.categoryTabsOverlay}
      onSwitchTab={handleSwitchTab}
    />
  );
}

export default memo(CategoryTabs);
