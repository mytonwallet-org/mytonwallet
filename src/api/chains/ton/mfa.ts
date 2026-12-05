import { Address, contractAddress, external } from '@ton/core';
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/WalletContractV5R1';

import type { ApiMfaRecoveryState, ApiNetwork } from '../../types';
import type { MfaSeedAuthOpCode } from './util/signer';
import { ApiCommonError, ApiTransactionError } from '../../types';

import { MFA_RECOVERY_GAS_THRESHOLD } from '../../../config';
import { parseAccountId } from '../../../util/account';
import { logDebugError } from '../../../util/logs';
import { pause } from '../../../util/schedulers';
import { getExternalMsgHashNormalized, sendExternal } from './util/sendExternal';
import { getSigner } from './util/signer';
import { getTonClient } from './util/tonCore';
import { getContractCode, MfaExtension, mfaExtensionConfigToCell, OpCode } from './contracts/MfaExtension';
import { resolveMfaExtensionAddress } from './contracts/util';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { withoutTransferConcurrency } from '../../common/preventTransferConcurrency';
import { fetchTrace } from './toncenter/traces';
import { TRANSFER_TIMEOUT_SEC } from './constants';
import { toRecoveryPhase } from './mfaRecoveryPhase';
import { resolveTransactionError } from './transfer';
import { getTonWallet, getWalletInfo } from './wallet';

/** Resolves the MFA extension address from a string wallet address (universal-interface friendly). */
export function resolveExtensionAddress(network: ApiNetwork, walletAddress: string) {
  return resolveMfaExtensionAddress(network, Address.parse(walletAddress));
}

export async function createRemoveMfaExtensionPayload(accountId: string, enclaveToken?: string) {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const signer = getSigner(accountId, account, enclaveToken);
  const wallet = getTonWallet(account.byChain.ton);
  const { network } = parseAccountId(accountId);
  const { mfa } = account.byChain.ton;

  if (!mfa) return { error: 'Mfa Extension is not installed!' };
  if (!(wallet instanceof WalletContractV5R1)) {
    return { error: 'Only V5R1 wallets supported!' };
  }

  const mfaExtension = getTonClient(network).open(
    MfaExtension.createFromAddress(Address.parse(mfa.address)),
  );
  const mfaExtensionSeqno = await mfaExtension.getSeqno();

  return await signer.signRemoveMfaRequest(mfaExtensionSeqno);
}

export async function installMfaExtension(
  accountId: string,
  telegramId: string,
  enclaveToken?: string,
) {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const signer = getSigner(accountId, account, enclaveToken);
  const wallet = getTonWallet(account.byChain.ton);
  const { network } = parseAccountId(accountId);
  const { address: fromAddress } = account.byChain.ton;

  if (!(wallet instanceof WalletContractV5R1)) {
    return { error: 'Only V5R1 wallets supported!' };
  }

  const code = getContractCode();
  const data = mfaExtensionConfigToCell({
    telegramId,
    walletAddress: wallet.address,
    seedPubkey: wallet.publicKey,
  });
  const init = { code, data };

  try {
    return await withoutTransferConcurrency(network, fromAddress, async (finalizeInBackground) => {
      const { seqno } = await getWalletInfo(network, wallet);

      const request = await signer.signInstallMfaRequest(init, seqno);
      if ('error' in request) return request;

      const client = getTonClient(network);
      const { msgHash, msgHashNormalized } = await sendExternal(client, wallet, request);

      const address = contractAddress(0, init);

      return {
        txId: msgHashNormalized,
        msgHashForCexSwap: msgHash,
        localActivityParams: {
          externalMsgHashNorm: msgHashNormalized,
        },
        mfaContractAddress: address.toRawString(),
      };
    });
  } catch (err) {
    logDebugError('installMfaExtension', err);

    return { error: resolveTransactionError(err) };
  }
}

export async function fetchMfaRecoveryState(
  accountId: string,
  knownExtensionAddress?: string,
): Promise<ApiMfaRecoveryState> {
  const { network } = parseAccountId(accountId);
  const wallet = await fetchStoredWallet(accountId, 'ton');
  const extensionAddress = knownExtensionAddress ?? await resolveExtensionAddress(network, wallet.address);
  if (!extensionAddress) {
    const { isSignatureAllowed } = await getWalletInfo(network, wallet.address);
    return { phase: isSignatureAllowed ? 'removed' : 'unknown', blockedUntil: 0, isGasSufficient: false };
  }
  const client = getTonClient(network);
  const extension = client.open(MfaExtension.createFromAddress(Address.parse(extensionAddress)));
  const [{ isRecoveryStarted, blockedUntil }, { balance }] = await Promise.all([
    extension.getRecoveryState(), client.getAddressInfo(extensionAddress),
  ]);
  return {
    phase: toRecoveryPhase(isRecoveryStarted, blockedUntil, Math.floor(Date.now() / 1000)),
    extensionAddress,
    blockedUntil,
    isGasSufficient: BigInt(balance) >= MFA_RECOVERY_GAS_THRESHOLD,
    isStartedHere: isRecoveryStarted && wallet.mfaRecoveryStartedHereUntil === blockedUntil,
  };
}

export function startOrFinishMfaRecovery(accountId: string, enclaveToken?: string, isFinishing = false) {
  return submitMfaSeedAuthRequest(accountId, OpCode.RECOVERY, enclaveToken, isFinishing);
}

export function cancelMfaRecovery(accountId: string, enclaveToken?: string) {
  return submitMfaSeedAuthRequest(accountId, OpCode.CANCEL_RECOVERY, enclaveToken);
}

async function submitMfaSeedAuthRequest(
  accountId: string,
  opCode: MfaSeedAuthOpCode,
  enclaveToken?: string,
  isFinishing = false,
): Promise<ApiMfaRecoveryState | { error: string }> {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  if (account.type !== 'ton' && account.type !== 'bip39') return { error: ApiCommonError.UnsupportedVersion };
  const { network } = parseAccountId(accountId);
  try {
    return await withoutTransferConcurrency(network, account.byChain.ton.address, async () => {
      const state = await fetchMfaRecoveryState(accountId);
      const isExpectedState = opCode === OpCode.CANCEL_RECOVERY
        ? state.phase === 'inProgress' || state.phase === 'readyToFinish'
        : state.phase === (isFinishing ? 'readyToFinish' : 'idle');
      if (!state.extensionAddress || !isExpectedState) return { error: ApiTransactionError.ConcurrentTransaction };
      if (!state.isGasSufficient) return { error: ApiTransactionError.InsufficientBalance };
      const signer = getSigner(accountId, account, enclaveToken);
      const extension = getTonClient(network).open(
        MfaExtension.createFromAddress(Address.parse(state.extensionAddress)),
      );
      const seqno = await extension.getSeqno();
      const validUntil = Math.floor(Date.now() / 1000) + TRANSFER_TIMEOUT_SEC;
      const message = await signer.signMfaSeedAuthRequest(opCode, seqno, validUntil);
      if ('error' in message) return message;
      const msgHashNormalized = getExternalMsgHashNormalized(external({ to: extension.address, body: message }));
      await extension.sendExternalMessage(message);
      const expectedPhase = opCode === OpCode.CANCEL_RECOVERY ? 'cooldown' : isFinishing ? 'removed' : 'inProgress';
      // External transport success does not prove acceptance or completion of the removal cascade
      for (let attempt = 0; attempt < 6; attempt++) {
        await pause(5000);
        const result = await fetchMfaRecoveryState(accountId).catch(() => undefined);
        if (result?.phase !== expectedPhase) continue;
        const { trace } = await fetchTrace({ network, msgHashNormalized }).catch(() => ({ trace: undefined }));
        const transaction = trace?.transactions[trace.trace.tx_hash];
        if (transaction && !transaction.description.aborted && transaction.description.compute_ph.success) {
          return result;
        }
      }
      return { error: ApiTransactionError.MfaRecoveryNotConfirmed };
    });
  } catch (err) {
    logDebugError('submitMfaSeedAuthRequest', err);
    return { error: resolveTransactionError(err) };
  }
}
