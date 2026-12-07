import React, { memo } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type { Account } from '../../../../global/types';

import { IS_EXPLORER } from '../../../../config';
import { selectCurrentAccountId, selectNetworkAccounts } from '../../../../global/selectors';
import { getAccountTitle } from '../../../../util/account';
import buildClassName from '../../../../util/buildClassName';

import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import styles from './AccountSelector.module.scss';

interface StateProps {
  currentAccount?: Account;
}

function AccountSelector({ currentAccount }: StateProps) {
  const { openAccountSelector } = getActions();

  const lang = useLang();

  const handleClick = useLastCallback(() => {
    openAccountSelector();
  });

  function renderTitle(account: Account) {
    const title = <span className={styles.accountTitleInner}>{getAccountTitle(account)}</span>;

    if (IS_EXPLORER) {
      return <div className={styles.accountTitle}>{title}</div>;
    }

    return (
      <button
        type="button"
        className={buildClassName(styles.accountTitle, styles.interactive)}
        title={lang('Switch Account')}
        aria-haspopup="dialog"
        onClick={handleClick}
      >
        {title}
        <i className={buildClassName('icon-expand', styles.expandIcon)} aria-hidden />
      </button>
    );
  }

  return (
    <div className={styles.root}>
      {currentAccount && renderTitle(currentAccount)}
    </div>
  );
}

export default memo(withGlobal(
  (global): StateProps => {
    const accounts = selectNetworkAccounts(global);
    const currentAccountId = selectCurrentAccountId(global)!;

    return { currentAccount: accounts?.[currentAccountId] };
  },
  (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
)(AccountSelector));
