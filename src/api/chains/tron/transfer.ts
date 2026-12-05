// Importing from `tronweb/lib/commonjs/types` breaks eslint (eslint doesn't like any of import placement options)
// eslint-disable-next-line simple-import-sort/imports
import type { TronWeb } from 'tronweb';
import { DIESEL_NOT_AVAILABLE } from '../../common/other';

import { ApiCommonError, ApiTransactionDraftError, ApiTransactionError } from '../../types';
import type {
  ApiCheckTransactionDraftOptions,
  ApiCheckTransactionDraftResult,
  ApiFetchEstimateDieselResult,
  ApiSubmitGasfullTransferOptions,
  ApiSubmitGasfullTransferResult,
} from '../../types';

import { parseAccountId } from '../../../util/account';
import { raceWithAbortSignal, throwIfAborted } from '../../../util/abortSignal';
import { explainApiTransferFee } from '../../../util/fee/transferFee';
import { logDebugError } from '../../../util/logs';
import { getNativeToken } from '../../../util/tokens';
import { getTokenByAddress } from '../../common/tokens';
import { fetchPrivateKeyString } from './auth';
import { fetchChainParameters, getChainParameters, getTronClient } from './util/tronweb';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { handleServerError } from '../../errors';
import { getTrc20Balance, getWalletBalance } from './wallet';
import { normalizeAddress } from './address';
import { hexToString } from '../../../util/stringFormat';
import { ONE_TRX, TRON_GAS } from './constants';

const SIGNATURE_SIZE = 65;

export async function checkTransactionDraft(
  options: ApiCheckTransactionDraftOptions,
  signal?: AbortSignal,
): Promise<ApiCheckTransactionDraftResult> {
  const {
    accountId, amount, toAddress, tokenAddress, payload,
  } = options;
  const { network } = parseAccountId(accountId);

  if (payload) {
    throw new Error('Transfer payload is not supported in TRON');
  }

  const tronWeb = getTronClient(network);
  const result: ApiCheckTransactionDraftResult = {};

  try {
    if (!tronWeb.isAddress(toAddress)) {
      return { error: ApiTransactionDraftError.InvalidToAddress };
    }

    result.resolvedAddress = normalizeAddress(toAddress);

    const { address } = await fetchStoredWallet(accountId, 'tron');
    const [trxBalance, bandwidth, { energyUnitFee, bandwidthUnitFee }] = await Promise.all([
      raceWithAbortSignal(() => getWalletBalance(network, address), signal),
      raceWithAbortSignal(() => tronWeb.trx.getBandwidth(address), signal),
      signal ? fetchChainParameters(network, signal) : getChainParameters(network),
    ]);

    let fee: bigint;
    let isEnoughToken = true;

    if (tokenAddress) {
      const tokenBalance = await raceWithAbortSignal(() => getTrc20Balance(network, tokenAddress, address), signal);
      // A token transfer above the balance is still broadcast, then fails on chain and burns the fee
      isEnoughToken = amount === undefined || amount <= tokenBalance;
      fee = await estimateTrc20TransferFee(tronWeb, {
        toAddress,
        tokenAddress,
        amount,
        tokenBalance,
        energyUnitFee,
        fromAddress: address,
        signal,
      });
    } else {
      // This call throws "Error: Invalid amount provided" when the amount is 0.
      // It doesn't throw when the amount is > than the balance.
      const [transaction, account] = await Promise.all([
        raceWithAbortSignal(
          () => tronWeb.transactionBuilder.sendTrx(toAddress, Number(amount ?? 1), address),
          signal,
        ),
        raceWithAbortSignal(() => tronWeb.trx.getAccount(toAddress), signal),
      ]);

      const size = 9 + 60 + Buffer.from(transaction.raw_data_hex, 'hex').byteLength + SIGNATURE_SIZE;
      fee = bandwidth > size ? 0n : BigInt(size) * BigInt(bandwidthUnitFee);

      // If the account is not activated, we pay an extra 1 TRX and 100 bandwidth fees for activation
      if (account.balance === undefined) {
        fee += ONE_TRX + 100n * BigInt(bandwidthUnitFee);
      }
    }

    const tokenId = tokenAddress
      ? getTokenByAddress(tokenAddress, 'tron')!.tokenId
      : getNativeToken('tron').tokenId;

    result.explainedFee = explainApiTransferFee({
      fee,
      realFee: fee,
      tokenId,
    });

    const trxAmount = tokenAddress ? fee : (amount ?? 0n) + fee;
    const isEnoughTrx = trxBalance >= trxAmount;

    if (!isEnoughTrx || !isEnoughToken) {
      result.error = ApiTransactionDraftError.InsufficientBalance;
    }

    return result;
  } catch (err) {
    throwIfAborted(signal);
    logDebugError('tron:checkTransactionDraft', err);
    return {
      ...handleServerError(err),
      ...result,
    };
  }
}

export async function submitGasfullTransfer(
  options: ApiSubmitGasfullTransferOptions,
): Promise<ApiSubmitGasfullTransferResult | { error: string }> {
  const {
    accountId, enclaveToken = '', toAddress, amount, fee = 0n, tokenAddress, payload, noFeeCheck,
  } = options;
  const { network } = parseAccountId(accountId);

  if (payload) {
    throw new Error('Transfer payload is not supported in TRON');
  }

  try {
    const tronWeb = getTronClient(network);

    const account = await fetchStoredChainAccount(accountId, 'tron');
    if (account.type === 'ledger') throw new Error('Not supported by Ledger accounts');
    if (account.type === 'view') throw new Error('Not supported by View accounts');

    const { address } = account.byChain.tron;

    if (!noFeeCheck) {
      const trxBalance = await getWalletBalance(network, address);
      const trxAmount = tokenAddress ? fee : fee + amount;
      const isEnoughTrx = trxBalance >= trxAmount;

      if (!isEnoughTrx) {
        return { error: ApiTransactionError.InsufficientBalance };
      }

      // todo: Check that the amount ≤ the token balance (in case of a token transfer)
    }

    const privateKey = await fetchPrivateKeyString(accountId, enclaveToken, account);
    if (!privateKey) return { error: ApiCommonError.InvalidPassword };

    if (tokenAddress) {
      const { transaction } = await buildTrc20Transfer(tronWeb, {
        toAddress, tokenAddress, amount, feeLimit: fee, fromAddress: address,
      });

      const signedTx = await tronWeb.trx.sign(transaction, privateKey);
      const result = await tronWeb.trx.sendRawTransaction(signedTx);

      // The node answers a rejected broadcast with a code instead of throwing
      if (!result.result) {
        return { error: getBroadcastError(result) };
      }

      return { txId: result.transaction.txID, msgHashForCexSwap: result.transaction.txID };
    } else {
      const result = await tronWeb.trx.sendTransaction(toAddress, Number(amount), {
        privateKey,
      });

      if ('code' in result && !('result' in result && result.result)) {
        return { error: getBroadcastError(result) };
      }

      return { txId: result.transaction.txID, msgHashForCexSwap: result.transaction.txID };
    }
  } catch (err: any) {
    logDebugError('submitTransfer', err);
    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

export function fetchEstimateDiesel(accountId: string, tokenAddress: string): ApiFetchEstimateDieselResult {
  return DIESEL_NOT_AVAILABLE;
}

function getBroadcastError(result: { code?: string | number; message?: string }) {
  const error = result.message
    ? hexToString(result.message)
    : result.code !== undefined ? String(result.code) : ApiTransactionError.UnsuccesfulTransfer;

  logDebugError('submitTransfer', { error, result });

  return error;
}

async function estimateTrc20TransferFee(tronWeb: TronWeb, options: {
  tokenAddress: string;
  toAddress: string;
  amount?: bigint;
  tokenBalance: bigint;
  energyUnitFee: number;
  fromAddress: string;
  signal?: AbortSignal;
}) {
  const {
    tokenAddress, toAddress, tokenBalance, energyUnitFee, fromAddress, signal,
  } = options;

  let { amount } = options;

  if (!tokenBalance) {
    return TRON_GAS.transferTrc20Estimated;
  }

  if (amount === undefined || amount > tokenBalance) {
    amount = 1n;
  }

  // This call throws "Error: REVERT opcode executed" when the given amount is more than the token balance.
  // It doesn't throw when the amount is 0.
  const { energy_required: energyRequired } = await raceWithAbortSignal(
    () => tronWeb.transactionBuilder.estimateEnergy(
      tokenAddress,
      'transfer(address,uint256)',
      {},
      [
        { type: 'address', value: toAddress },
        { type: 'uint256', value: Number(amount) },
      ],
      fromAddress,
    ),
    signal,
  );

  return BigInt(energyUnitFee * energyRequired);
}

async function buildTrc20Transfer(tronWeb: TronWeb, options: {
  tokenAddress: string;
  toAddress: string;
  amount: bigint;
  feeLimit: bigint;
  fromAddress: string;
}) {
  const {
    amount, tokenAddress, toAddress, feeLimit, fromAddress,
  } = options;

  const { transaction } = await tronWeb.transactionBuilder.triggerSmartContract(
    tokenAddress,
    'transfer(address,uint256)',
    { feeLimit: Number(feeLimit) },
    [
      { type: 'address', value: toAddress },
      { type: 'uint256', value: Number(amount) },
    ],
    fromAddress,
  );

  return { transaction };
}
