import type { TeactNode } from '../../../../lib/teact/teact';
import React, { memo } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import { selectIsFuturesEnabled } from '../../../../global/selectors';
import buildClassName from '../../../../util/buildClassName';
import { getUiAddon, selectIsAddonEnabled } from '../../../../addons';

import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import AgentSearchGlyph from '../../../agent/AgentSearchGlyph';
import ListItem from '../../../ui/ListItem';

import styles from './HomeExploreSection.module.scss';

interface StateProps {
  isFuturesEnabled: boolean;
  isAddonEnabled: boolean;
}

function HomeExploreSection({ isFuturesEnabled, isAddonEnabled }: StateProps) {
  const {
    switchToMarket, switchToFutures, switchToAddon, switchToAgent, switchToExplore,
  } = getActions();

  const lang = useLang();

  const addon = getUiAddon();

  const handleAddonClick = useLastCallback(() => {
    switchToAddon({ isFromWallet: true });
  });

  return (
    <div className={styles.root}>
      <ListItem
        className={styles.row}
        iconContent={renderIcon(<i className="icon-market" aria-hidden />, styles.iconMarket)}
        label={lang('Market')}
        description={lang('$perps_explore_market')}
        isTextTruncated
        onClick={switchToMarket}
      />
      {isFuturesEnabled && (
        <ListItem
          className={styles.row}
          iconContent={renderIcon(<i className="icon-futures" aria-hidden />, styles.iconFutures)}
          label={lang('Futures')}
          description={lang('$perps_explore_futures')}
          isTextTruncated
          onClick={switchToFutures}
        />
      )}
      {isAddonEnabled && addon && (
        <ListItem
          className={styles.row}
          iconContent={renderIcon(addon.explore.renderGlyph(), addon.explore.iconClassName)}
          label={lang(addon.tab.label)}
          description={lang(addon.explore.description)}
          isTextTruncated
          onClick={handleAddonClick}
        />
      )}
      <ListItem
        className={styles.row}
        iconContent={renderIcon(<AgentSearchGlyph />, styles.iconAgent)}
        label={lang('Agent')}
        description={lang('PerpsExploreAgentDescription')}
        isTextTruncated
        onClick={switchToAgent}
      />
      <ListItem
        className={styles.row}
        iconContent={renderIcon(<i className="icon-explore" aria-hidden />, styles.iconApps)}
        label={lang('Apps')}
        description={lang('$perps_explore_apps')}
        isTextTruncated
        onClick={switchToExplore}
      />
    </div>
  );
}

export default memo(withGlobal((global): StateProps => ({
  isFuturesEnabled: selectIsFuturesEnabled(global),
  isAddonEnabled: selectIsAddonEnabled(global),
}))(HomeExploreSection));

function renderIcon(icon: TeactNode, className: string) {
  return <span className={buildClassName(styles.icon, className)}>{icon}</span>;
}
