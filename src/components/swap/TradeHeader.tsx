import type { TeactNode } from '../../lib/teact/teact';
import React from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';

import AccountSwitcherPill from '../common/AccountSwitcherPill';
import Button from '../ui/Button';

import styles from './TokenTrade.module.scss';

interface OwnProps {
  accountId?: string;
  accountTitle?: string;
  hasMultipleAccounts?: boolean;
  /** Centered over the whole header and kept clear of the buttons on both sides */
  title?: TeactNode;
  /** A smaller line under the title */
  subtitle?: TeactNode;
  /** The menu button before the close button */
  menu?: TeactNode;
  className?: string;
  /** Lets the account pill switch the account. Without it, the pill only names the account. */
  onAccountClick?: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}

/** The header of a trade form: the account pill, an optional title, the menu button and the close button */
function TradeHeader({
  accountId, accountTitle, hasMultipleAccounts, title, subtitle, menu, className, onAccountClick, onClose,
}: OwnProps) {
  const lang = useLang();

  return (
    <div className={buildClassName(styles.header, Boolean(title) && styles.headerWithTitle, className)}>
      {hasMultipleAccounts && accountId ? (
        <AccountSwitcherPill
          accountId={accountId}
          title={accountTitle}
          isReadOnly={!onAccountClick}
          onClick={onAccountClick}
        />
      ) : <span />}
      {Boolean(title) && (
        <div className={styles.headerTitle}>
          <span className={styles.headerTitleText}>{title}</span>
          {Boolean(subtitle) && <span className={styles.headerSubtitle}>{subtitle}</span>}
        </div>
      )}
      <div className={styles.headerButtons}>
        {menu}
        <Button isRound className={styles.headerButton} ariaLabel={lang('Close')} onClick={onClose}>
          <i className={buildClassName(styles.headerCloseIcon, 'icon-close')} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

export default TradeHeader;
