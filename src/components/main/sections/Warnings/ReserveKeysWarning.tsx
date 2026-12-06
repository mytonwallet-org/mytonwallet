import React, { memo, useEffect, useRef, useState } from '../../../../lib/teact/teact';
import { getActions, getGlobal } from '../../../../global';

import type { prepareReserveKeyRegistration } from '../../../../api/methods/reserveKeys';
import type { ApiCheckTransactionDraftResult } from '../../../../api/types';
import type { AccountSettings } from '../../../../global/types';
import { ApiCommonError } from '../../../../api/types';

import { ANIMATED_STICKER_MIDDLE_SIZE_PX, TONCOIN } from '../../../../config';
import { dropEnclaveSessionHold, holdEnclaveSession } from '../../../../global/helpers/enclave';
import { errorCodeToMessage } from '../../../../global/helpers/errors';
import { selectCurrentAccountId } from '../../../../global/selectors';
import { parseAccountId } from '../../../../util/account';
import buildClassName from '../../../../util/buildClassName';
import { getExplorerTransactionUrl } from '../../../../util/url';
import { callApi, callApiWithThrow } from '../../../../api';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';

import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';
import FeeLine from '../../../ui/FeeLine';
import Modal from '../../../ui/Modal';
import PasswordForm from '../../../ui/PasswordForm';
import ReserveKeyExplanation from './ReserveKeyExplanation';

import modalStyles from '../../../ui/Modal.module.scss';
import styles from './ReserveKeysWarning.module.scss';
import warningStyles from './Warnings.module.scss';

interface OwnProps {
  accountId: string;
  publication?: AccountSettings['reserveKeyRegistration'];
}

const SELF_TRANSFER_AMOUNT = 1_000_000n; // 0.001 TON in nanoton

function ReserveKeysWarning({ accountId, publication }: OwnProps) {
  const lang = useLang();
  const { isLandscape } = useDeviceScreen();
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
  const title = lang(publication?.txHash ? '$qday_published' : '$qday_title');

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
      } else if ((publication || found === undefined) && ++attempts < 12) {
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
      getActions().rememberReserveKeyPublication({ accountId, address: result.address, bodyHash: result.bodyHash });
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
      {!publication?.txHash && (
        <button
          type="button"
          className={buildClassName(
            warningStyles.wrapper, isLandscape && warningStyles.wrapper_landscape, styles.banner,
          )}
          onClick={() => setIsOpen(true)}
        >
          {title}
          <i className={buildClassName(warningStyles.icon, 'icon-chevron-right')} aria-hidden />
          <span className={warningStyles.text}>{lang('$qday_subtitle')}</span>
        </button>
      )}
      <Modal isOpen={isOpen} title={title} titleClassName={styles.title} hasCloseButton onClose={close}>
        {(!isUnlocking || publication?.txHash) && (
          <AnimatedIconWithPreview
            className={styles.sticker}
            tgsUrl={ANIMATED_STICKERS_PATHS.tnt}
            previewUrl={ANIMATED_STICKERS_PATHS.tntPreview}
            size={ANIMATED_STICKER_MIDDLE_SIZE_PX}
            play={isOpen}
            noLoop={false}
            nonInteractive
          />
        )}
        {publication?.txHash ? (
          <div className={styles.content}>
            <p>{lang('$qday_published_info')}</p>
            <a href={txUrl} target="_blank" rel="noopener noreferrer">{lang('$qday_view_transaction')}</a>
            <ReserveKeyExplanation />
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
            <p>{lang('$qday_intro')}</p>
            {error ? <p role="alert">{lang(error)}</p> : undefined}
            <ReserveKeyExplanation />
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
