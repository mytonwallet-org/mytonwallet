import React, { memo, useEffect, useRef, useState } from '../../../../lib/teact/teact';
import { getActions, getGlobal } from '../../../../global';

import type { prepareReserveKeyRegistration } from '../../../../api/methods/reserveKeys';
import type { ApiCheckTransactionDraftResult } from '../../../../api/types';
import type { AccountSettings } from '../../../../global/types';
import { ApiCommonError } from '../../../../api/types';

import { TONCOIN } from '../../../../config';
import { dropEnclaveSessionHold, holdEnclaveSession } from '../../../../global/helpers/enclave';
import { errorCodeToMessage } from '../../../../global/helpers/errors';
import { selectCurrentAccountId } from '../../../../global/selectors';
import { parseAccountId } from '../../../../util/account';
import { getExplorerTransactionUrl } from '../../../../util/url';
import { callApi, callApiWithThrow } from '../../../../api';

import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import Button from '../../../ui/Button';
import FeeLine from '../../../ui/FeeLine';
import Modal from '../../../ui/Modal';
import PasswordForm from '../../../ui/PasswordForm';

import modalStyles from '../../../ui/Modal.module.scss';
import styles from './ReserveKeysWarning.module.scss';
import warningStyles from './Warnings.module.scss';

interface OwnProps {
  accountId: string;
  publication?: AccountSettings['reserveKeyPublicationV2'];
  legacyTxHash?: string;
}

const SELF_TRANSFER_AMOUNT = 1_000_000n; // 0.001 TON in nanoton

function ReserveKeysWarning({ accountId, publication, legacyTxHash }: OwnProps) {
  const lang = useLang();
  const [isOpen, setIsOpen] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [error, setError] = useState<string>();
  const [record, setRecord] = useState<Awaited<ReturnType<typeof prepareReserveKeyRegistration>>>();
  const [draft, setDraft] = useState<ApiCheckTransactionDraftResult>();
  const [quoteVersion, setQuoteVersion] = useState(0);
  const generation = useRef(0);
  const isCurrent = () => selectCurrentAccountId(getGlobal()) === accountId;
  const isTestnet = parseAccountId(accountId).network === 'testnet';
  const txUrl = publication?.txHash && getExplorerTransactionUrl('ton', { hash: publication.txHash }, isTestnet);
  const legacyTxUrl = legacyTxHash && getExplorerTransactionUrl('ton', { hash: legacyTxHash }, isTestnet);
  const title = lang(publication?.txHash ? '$qday_published' : legacyTxHash ? '$qday_legacy_title' : '$qday_title');

  useEffect(() => {
    if (!record || !isOpen) return undefined;
    let isCancelled = false;
    setDraft(undefined);
    void callApi('checkTransactionDraft', 'ton', {
      accountId, toAddress: record.address, amount: SELF_TRANSFER_AMOUNT, payload: { type: 'base64', data: record.boc },
    }).then((result) => {
      if (!isCancelled) setDraft(result ?? { error: ApiCommonError.Unexpected });
    });
    return () => {
      isCancelled = true;
    };
  }, [isOpen, accountId, record, quoteVersion]);

  useEffect(() => {
    if (publication?.txHash) return undefined;
    let isCancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function checkPublication() {
      const found = await callApi('findReserveKeyPublication', accountId);
      if (isCancelled) return;
      if (found) {
        getActions().rememberReserveKeyPublication({ accountId, ...found });
        if (found.version === 2) return;
      }
      if ((publication || found === undefined) && ++attempts < 12) {
        timer = setTimeout(checkPublication, 10000);
      }
    }
    void checkPublication();
    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [accountId, publication, isOpen]);

  const close = useLastCallback(() => {
    generation.current++;
    setIsOpen(false);
    setIsUnlocking(false);
    setIsPreparing(false);
    setError(undefined);
  });

  const prepare = useLastCallback(async (enclaveToken: string) => {
    holdEnclaveSession(enclaveToken);
    const request = ++generation.current;
    try {
      if (!isCurrent() || isPreparing) return;
      setIsPreparing(true);
      const result = await callApiWithThrow('prepareReserveKeyRegistration', accountId, enclaveToken);
      if (request !== generation.current || !isCurrent()) return;
      setRecord(result);
      setIsUnlocking(false);
      getActions().rememberReserveKeyPublication({
        accountId, version: 2, address: result.address, bodyHash: result.bodyHash,
      });
    } catch {
      if (request === generation.current) {
        setError('$qday_prepare_error');
        setIsUnlocking(false);
      }
    } finally {
      if (dropEnclaveSessionHold(enclaveToken)) getActions().releaseEnclaveSession({ enclaveToken });
      if (request === generation.current) setIsPreparing(false);
    }
  });

  const reviewTransfer = useLastCallback(() => {
    if (!isCurrent() || !record || !draft?.explainedFee || draft.error || publication?.txHash) return;
    close();
    getActions().reviewReserveKeyTransfer({
      accountId,
      address: record.address,
      amount: SELF_TRANSFER_AMOUNT,
      boc: record.boc,
      explainedFee: draft.explainedFee,
    });
  });

  return (
    <>
      <button type="button" className={warningStyles.wrapper} onClick={() => setIsOpen(true)}>
        {title}
        <i className={`${warningStyles.icon} icon-chevron-right`} aria-hidden />
      </button>
      <Modal isOpen={isOpen} title={title} titleClassName={styles.title} hasCloseButton onClose={close}>
        {publication?.txHash ? (
          <div className={styles.content}>
            <p>{lang('$qday_published_info')}</p>
            <a href={txUrl} target="_blank" rel="noopener noreferrer">{lang('$qday_view_transaction')}</a>
          </div>
        ) : isUnlocking ? (
          <PasswordForm
            containerClassName={styles.passwordContent}
            isActive={isOpen}
            isLoading={isPreparing}
            noAutoConfirm
            operationTitle="$qday_unlock"
            submitLabel={lang('$qday_prepare')}
            onAuthorize={prepare}
            onUpdate={() => setError(undefined)}
            onCancel={close}
          />
        ) : (
          <div className={styles.content}>
            {legacyTxUrl ? (
              <>
                <p>{lang('$qday_legacy_info')}</p>
                <a href={legacyTxUrl} target="_blank" rel="noopener noreferrer">{lang('$qday_legacy_transaction')}</a>
              </>
            ) : <p>{lang('$qday_intro')}</p>}
            {error ? <p role="alert">{lang(error)}</p> : undefined}
            <details>
              <summary>{lang('$qday_why')}</summary>
              <p>{lang('$qday_explanation')}</p>
              <p>{lang('$qday_shared')}</p>
            </details>
            {record ? (
              <>
                <dl className={styles.hashes}>
                  <dt>{lang(isTestnet ? 'Testnet' : 'Mainnet')}</dt><dd>{record.address}</dd>
                  <dt>ML-DSA-44 · SHA-512</dt><dd>{record.mlHash}</dd>
                  <dt>SLH-DSA-SHA2-192s · SHA-512</dt><dd>{record.slhHash}</dd>
                </dl>
                {draft?.explainedFee?.realFee && (
                  <FeeLine terms={draft.explainedFee.realFee.terms} token={TONCOIN} precision="approximate" />
                )}
                {draft?.error ? (
                  <>
                    <p role="alert">{lang(errorCodeToMessage(draft.error))}</p>
                    <Button isText onClick={() => setQuoteVersion(quoteVersion + 1)}>{lang('Retry')}</Button>
                  </>
                ) : undefined}
                <Button
                  className={modalStyles.buttonFullWidth}
                  isPrimary
                  isLoading={!draft}
                  isDisabled={!draft?.explainedFee || Boolean(draft.error)}
                  onClick={reviewTransfer}
                >
                  {lang('$qday_publish')}
                </Button>
                <p>{lang('$qday_confirm')}</p>
              </>
            ) : (
              <Button isPrimary className={modalStyles.buttonFullWidth} onClick={() => setIsUnlocking(true)}>
                {lang('$qday_unlock')}
              </Button>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

export default memo(ReserveKeysWarning);
