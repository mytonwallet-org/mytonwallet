import React, {
  memo, useEffect, useMemo, useState,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiTokenWithPrice } from '../../api/types';
import type { Account, UserSwapToken, UserToken } from '../../global/types';

import { DEFAULT_CHAIN } from '../../config';
import renderText from '../../global/helpers/renderText';
import {
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectHasMultipleAccounts,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { getChainConfig, getOrderedAccountChains } from '../../util/chain';
import { fromDecimal } from '../../util/decimals';
import getTestId from '../../util/getTestId';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';
import { getChainByTokenId } from '../../util/tokens';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AccountSwitcherPill from '../common/AccountSwitcherPill';
import AccountSwitcherSlide from '../common/AccountSwitcherSlide';
import SelectTokenButton from '../common/SelectTokenButton';
import TokenSelector from '../common/TokenSelector';
import Input from '../ui/Input';
import InteractiveTextField from '../ui/InteractiveTextField';
import Modal from '../ui/Modal';
import ModalHeader from '../ui/ModalHeader';
import RichNumberInput from '../ui/RichNumberInput';
import Transition from '../ui/Transition';

import modalStyles from '../ui/Modal.module.scss';
import styles from './ReceiveModal.module.scss';

interface StateProps {
  isOpen?: boolean;
  tokenId?: string;
  tokensByTokenId?: Record<string, ApiTokenWithPrice>;
  byChain?: Account['byChain'];
  currentAccountId?: string;
  accountTitle?: string;
  hasMultipleAccounts?: boolean;
}

const enum SLIDES {
  Initial,
  TokenSelector,
  AccountSelector,
}

function InvoiceModal({
  byChain,
  tokenId,
  tokensByTokenId,
  isOpen,
  currentAccountId,
  accountTitle,
  hasMultipleAccounts,
}: StateProps) {
  const { changeInvoiceToken, closeInvoiceModal, switchAccount } = getActions();

  const selectedChain = tokenId ? getChainByTokenId(tokenId) : DEFAULT_CHAIN;
  const { isTransferPayloadSupported, nativeToken, formatTransferUrl } = getChainConfig(selectedChain);
  const selectedToken = (tokenId && tokensByTokenId?.[tokenId]) || nativeToken;
  const address = byChain?.[selectedChain]?.address;

  const lang = useLang();
  const [isTokenSelectorOpen, openTokenSelector, closeTokenSelector] = useFlag(false);
  const [isAccountSelectorOpen, openAccountSelector, closeAccountSelector] = useFlag(false);
  const [amountValue, setAmountValue] = useState<string | undefined>(undefined);
  const [comment, setComment] = useState<string>('');

  useEffect(() => {
    if (!isOpen) closeAccountSelector();
  }, [isOpen, closeAccountSelector]);

  // Leave the selector only after the account actually changes and the main slide remounts with it
  useEffect(closeAccountSelector, [closeAccountSelector, currentAccountId]);

  const avalableChains = useMemo(
    () => byChain
      ? getOrderedAccountChains(byChain).filter((chain) => getChainConfig(chain).formatTransferUrl)
      : [],
    [byChain],
  );

  const amount = amountValue ? fromDecimal(amountValue, selectedToken.decimals) : 0n;
  const tokenAddress = 'tokenAddress' in selectedToken ? selectedToken?.tokenAddress : undefined;
  const invoiceUrl = address && formatTransferUrl ? formatTransferUrl(address, amount, comment, tokenAddress) : '';

  const handleTokenSelect = useLastCallback((token: UserToken | UserSwapToken) => {
    changeInvoiceToken({ tokenId: token.tokenId });
  });

  const handleSelectAccount = useLastCallback((accountId: string) => {
    switchAccount({ accountId });
  });

  const activeKey = isAccountSelectorOpen
    ? SLIDES.AccountSelector
    : (isTokenSelectorOpen ? SLIDES.TokenSelector : SLIDES.Initial);
  const nextKey = activeKey === SLIDES.Initial ? SLIDES.TokenSelector : SLIDES.Initial;

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: SLIDES) {
    switch (currentKey) {
      case SLIDES.Initial:
        return (
          <>
            <div className={styles.headerWithSwitcher}>
              <ModalHeader
                title={lang('Deposit Link')}
                onClose={closeInvoiceModal}
              />
              {hasMultipleAccounts && currentAccountId && (
                <AccountSwitcherPill
                  accountId={currentAccountId}
                  title={accountTitle}
                  className={styles.accountPill}
                  onClick={openAccountSelector}
                />
              )}
            </div>
            <div className={buildClassName(styles.content, 'custom-scroll')}>
              <div className={styles.contentTitle}>
                {renderText(lang('$receive_invoice_description'))}
              </div>
              <RichNumberInput
                key="amount"
                id="amount"
                value={amountValue}
                labelText={lang('Amount')}
                testId={isActive ? getTestId('invoice_amount_input') : undefined}
                onChange={setAmountValue}
              >
                <SelectTokenButton
                  noChainIcon={avalableChains.length <= 1}
                  token={selectedToken}
                  onClick={openTokenSelector}
                />
              </RichNumberInput>
              {isTransferPayloadSupported && (
                <Input
                  value={comment}
                  label={lang('Comment')}
                  placeholder={lang('Optional')}
                  wrapperClassName={styles.invoiceComment}
                  testId={isActive ? getTestId('invoice_comment_input') : undefined}
                  onInput={setComment}
                />
              )}

              <p className={styles.labelForInvoice}>
                {lang('Share this URL to receive %token%', { token: selectedToken?.symbol })}
              </p>
              <InteractiveTextField
                text={invoiceUrl}
                noExplorer
                copyNotification={lang('Invoice Link Copied')}
                className={styles.invoiceLinkField}
                testId={isActive ? getTestId('invoice_link') : undefined}
              />
            </div>
          </>
        );

      case SLIDES.TokenSelector:
        return (
          <TokenSelector
            isActive={isActive}
            shouldHideNotSupportedTokens
            selectedChain={avalableChains}
            onTokenSelect={handleTokenSelect}
            onBack={closeTokenSelector}
            onClose={closeInvoiceModal}
          />
        );

      case SLIDES.AccountSelector:
        return (
          <AccountSwitcherSlide
            isActive={isActive}
            onAccountSelect={handleSelectAccount}
            onBack={closeAccountSelector}
            onClose={closeInvoiceModal}
          />
        );
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      dialogClassName={styles.modalDialog}
      onClose={closeInvoiceModal}
      onCloseAnimationEnd={closeTokenSelector}
    >
      <Transition
        name={resolveSlideTransitionName()}
        className={buildClassName(modalStyles.transition, 'custom-scroll')}
        slideClassName={modalStyles.transitionSlide}
        activeKey={activeKey}
        nextKey={nextKey}
      >
        {renderContent}
      </Transition>
    </Modal>
  );
}

export default memo(
  withGlobal((global): StateProps => {
    const account = selectCurrentAccount(global);
    const { invoiceTokenId } = selectCurrentAccountState(global) || {};

    return {
      isOpen: global.isInvoiceModalOpen,
      tokenId: invoiceTokenId,
      tokensByTokenId: global.tokenInfo?.byTokenId,
      byChain: account?.byChain,
      currentAccountId: selectCurrentAccountId(global),
      accountTitle: account?.title,
      hasMultipleAccounts: selectHasMultipleAccounts(global),
    };
  })(InvoiceModal),
);
