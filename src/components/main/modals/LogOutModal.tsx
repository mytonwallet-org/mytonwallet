import React, {
  memo, useEffect, useMemo, useState,
} from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { Account, AccountState } from '../../../global/types';

import renderText from '../../../global/helpers/renderText';
import {
  selectCurrentAccountId,
  selectNetworkAccounts,
  selectOrderedAccounts,
} from '../../../global/selectors';
import { getAccountTitle } from '../../../util/account';
import buildClassName from '../../../util/buildClassName';
import getTestId from '../../../util/getTestId';
import { isKeyCountGreater } from '../../../util/isEmptyObject';
import isViewAccount from '../../../util/isViewAccount';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import Button from '../../ui/Button';
import Checkbox from '../../ui/Checkbox';
import Modal from '../../ui/Modal';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './LogOutModal.module.scss';

interface OwnProps {
  isOpen?: boolean;
  onClose: (shouldCloseSettings: boolean) => void;
  isInAppLock?: boolean;
  // If provided, logout will be performed for this account instead of current
  targetAccountId?: string;
}

// A modal mounted closed has not mapped its props yet
interface StateProps {
  accountId?: string;
  hasManyAccounts?: boolean;
  orderedAccounts?: Array<[string, Account]>;
  accountStates?: Record<string, AccountState>;
  isBackupRequired?: boolean;
  isViewMode?: boolean;
  isRecoveryRequired?: true;
}

const EMPTY_ACCOUNTS: Record<string, Account> = {};

interface LinkAccount {
  id: string;
  title: string;
}

function LogOutModal({
  isOpen,
  accountId,
  hasManyAccounts,
  orderedAccounts,
  accountStates,
  isBackupRequired,
  isViewMode,
  isRecoveryRequired,
  isInAppLock,
  onClose,
}: OwnProps & StateProps) {
  const { signOut, switchAccount } = getActions();

  const lang = useLang();
  const [isLogOutFromAllAccounts, setIsLogOutFromAllAccounts] = useState<boolean>(!!isInAppLock);

  const accountsWithoutBackups = useMemo(() => {
    if (!hasManyAccounts || !orderedAccounts) {
      return [];
    }

    return orderedAccounts.reduce<LinkAccount[]>((acc, [id, account]) => {
      if (id !== accountId && accountStates?.[id]?.isBackupRequired) {
        acc.push({
          id,
          title: getAccountTitle(account) ?? '',
        });
      }

      return acc;
    }, []);
  }, [orderedAccounts, accountStates, accountId, hasManyAccounts]);

  const recoveryRequiredAccounts = useMemo(() => {
    if (!hasManyAccounts || !orderedAccounts) {
      return [];
    }

    return orderedAccounts.reduce<LinkAccount[]>((acc, [id, account]) => {
      if (id !== accountId && account.isRecoveryRequired) {
        acc.push({
          id,
          title: getAccountTitle(account) ?? '',
        });
      }

      return acc;
    }, []);
  }, [orderedAccounts, accountId, hasManyAccounts]);

  useEffect(() => {
    if (isOpen) {
      setIsLogOutFromAllAccounts(!!isInAppLock);
    }
  }, [isOpen, isInAppLock]);

  const handleSwitchAccount = (accountId: string) => {
    onClose(false);
    switchAccount({ accountId });
  };

  const handleLogOut = useLastCallback(() => {
    onClose(!isLogOutFromAllAccounts && Boolean(hasManyAccounts));
    const level = isLogOutFromAllAccounts ? 'network' : 'account';
    signOut({ level, accountId: level === 'account' ? accountId : undefined });
  });

  const handleClose = useLastCallback(() => {
    onClose(false);
  });

  function renderAccountLink(account: LinkAccount, idx: number, list: LinkAccount[]) {
    const { id, title } = account;

    const fullClassName = buildClassName(
      !isInAppLock && styles.accountLink,
      idx + 2 === list.length && styles.penultimate,
    );

    if (isInAppLock) {
      return (
        <span key={id} className={fullClassName}>
          <strong>{title}</strong>
        </span>
      );
    }

    return (
      <span key={id} className={fullClassName}>
        <a
          href="#"
          className={styles.accountLink_inner}
          onClick={(e: React.MouseEvent) => {
            e.preventDefault();
            handleSwitchAccount(id);
          }}
        >
          {title}
        </a>
      </span>
    );
  }

  function renderBackupWarning() {
    return (
      <p className={modalStyles.text}>
        <b className={styles.warning}>{lang('Warning!')}</b> {lang('$logout_without_backup_warning')}
      </p>
    );
  }

  function renderBackupForAccountsWarning() {
    return (
      <p className={modalStyles.text}>
        <b className={styles.warning}>{lang('Warning!')}</b>{' '}
        {lang('$logout_accounts_without_backup_warning', {
          links: <>{accountsWithoutBackups.map(renderAccountLink)}</>,
        })}
      </p>
    );
  }

  function renderRecoveryRequiredWarning() {
    return (
      <p className={modalStyles.text}>
        <b className={styles.warning}>{lang('Warning!')}</b> {lang('$logout_recovery_required_warning')}
      </p>
    );
  }

  function renderRecoveryRequiredForAccountsWarning() {
    return (
      <p className={modalStyles.text}>
        <b className={styles.warning}>{lang('Warning!')}</b>{' '}
        {lang('$logout_recovery_required_accounts_warning', {
          links: <>{recoveryRequiredAccounts.map(renderAccountLink)}</>,
        })}
      </p>
    );
  }

  const shouldRenderWarningForAnotherAccounts = isLogOutFromAllAccounts && accountsWithoutBackups.length > 0;
  const shouldRenderWarningForCurrentAccount = isBackupRequired && !shouldRenderWarningForAnotherAccounts;

  return (
    <Modal
      isOpen={isOpen}
      isCompact
      title={lang('Remove')}
      onClose={handleClose}
      isInAppLock={isInAppLock}
    >
      <p className={buildClassName(modalStyles.text, modalStyles.text_noExtraMargin)}>
        {renderText(isViewMode || isRecoveryRequired
          ? lang('$logout_current_wallet_warning')
          : `${lang('$logout_current_wallet_warning')} ${lang('$secret_words_backup_reminder')}`)}
      </p>
      {!isInAppLock && hasManyAccounts && (
        <Checkbox
          id="logount_all_accounts"
          className={styles.checkbox}
          checked={isLogOutFromAllAccounts}
          onChange={setIsLogOutFromAllAccounts}
        >
          {renderText(lang('$logout_confirm'))}
        </Checkbox>
      )}

      {shouldRenderWarningForCurrentAccount && renderBackupWarning()}
      {shouldRenderWarningForAnotherAccounts && renderBackupForAccountsWarning()}
      {isRecoveryRequired && renderRecoveryRequiredWarning()}
      {isLogOutFromAllAccounts && recoveryRequiredAccounts.length > 0 && renderRecoveryRequiredForAccountsWarning()}

      <div className={modalStyles.buttons}>
        <Button className={modalStyles.button} onClick={handleClose} testId={getTestId('dialog_secondary')}>
          {lang('Cancel')}
        </Button>
        <Button isDestructive onClick={handleLogOut} className={modalStyles.button} testId={getTestId('dialog_action')}>
          {lang('Exit')}
        </Button>
      </div>
    </Modal>
  );
}

export default memo(
  withGlobal<OwnProps>(
    (global, ownProps): StateProps => {
      const accounts = selectNetworkAccounts(global) ?? EMPTY_ACCOUNTS;
      const orderedAccounts = selectOrderedAccounts(global);
      const fallbackAccountId = selectCurrentAccountId(global);
      const accountId = ownProps.targetAccountId ?? fallbackAccountId!;
      const targetAccountState = global.byAccountId[accountId];
      const targetAccount = accounts[accountId];
      const isViewMode = targetAccount && isViewAccount(targetAccount.type);

      return {
        accountId,
        hasManyAccounts: isKeyCountGreater(accounts, 1),
        orderedAccounts,
        accountStates: global.byAccountId,
        isBackupRequired: targetAccountState?.isBackupRequired,
        isViewMode,
        isRecoveryRequired: targetAccount?.isRecoveryRequired,
      };
    },
    // Every price tick replaces `byAccountId`, so the closed modal follows no updates. A closing modal keeps the
    // warnings it showed while open.
    (global, { isOpen }) => Boolean(isOpen),
  )(LogOutModal),
);
