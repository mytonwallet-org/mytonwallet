import { selectUTXO, type Transaction } from '@scure/btc-signer';

import type {
  ApiCheckTransactionDraftOptions,
  ApiCheckTransactionDraftResult,
  ApiNetwork,
  ApiSubmitGasfullTransferOptions,
  ApiSubmitGasfullTransferResult,
  UTXOChain,
} from '../../types';
import type { UtxoListItem } from './types';
import { ApiCommonError, ApiTransactionDraftError, ApiTransactionError } from '../../types';

import { parseAccountId } from '../../../util/account';
import { explainApiTransferFee } from '../../../util/fee/transferFee';
import { fetchJson } from '../../../util/fetch';
import { logDebugError } from '../../../util/logs';
import { getNativeToken } from '../../../util/tokens';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { DIESEL_NOT_AVAILABLE } from '../../common/other';
import { handleServerError } from '../../errors';
import { isValidAddress, normalizeAddress, toUtxoSignerAddress } from './address';
import { fetchPrivateKeyString, getSignerFromPrivateKey } from './auth';
import {
  DOGECOIN_DEFAULT_FEE_RATE_SAT_VB,
  UTXO_DEFAULT_FEE_RATE_SAT_VB,
  UTXO_RPC_URLS,
  type UtxoAddressType,
} from './constants';
import { getUtxoSignerNetwork } from './network';
import { getUtxoLockingScripts, resolveAddressType } from './payment';
import { signBitcoinCashTransaction } from './signBitcoinCash';
import { bytesToHexLower, signZcashTransaction } from './signZcash';
import {
  fetchSpendableUtxos as fetchSpendableUtxoList,
  getSpendableBalance,
} from './utxos';
import {
  getZcashConsensusBranchIdForHeight,
  parseZcashConsensusBranchIdHex,
} from './zcashConsensusBranchId';
import {
  bumpZcashFeePerByteForZip317,
  estimateZcashConventionalFee,
  resolveZcashFeePerByte,
} from './zcashZip317';

const UTXO_SELECTION_STRATEGY = 'default';

const ZCASH_TRANSFER_OUTPUT_COUNT = 2;

const ZCASH_SWEEP_OUTPUT_COUNT = 1;

function getWireTransferFee(tx: Transaction) {
  let inputTotal = 0n;
  let outputTotal = 0n;

  for (let i = 0; i < tx.inputsLength; i++) {
    inputTotal += tx.getInput(i).witnessUtxo?.amount ?? 0n;
  }

  for (let i = 0; i < tx.outputsLength; i++) {
    outputTotal += tx.getOutput(i).amount ?? 0n;
  }

  return inputTotal - outputTotal;
}

function getSelectUtxoOptions(
  chain: UTXOChain,
  network: ApiNetwork,
  feeRate: bigint,
  changeAddress: string,
  addressType: UtxoAddressType,
  createTx: boolean,
  inputCount?: number,
  zcashOutputCount = ZCASH_TRANSFER_OUTPUT_COUNT,
) {
  const feePerByte = chain === 'zcash' && inputCount !== undefined
    ? resolveZcashFeePerByte(feeRate, inputCount, zcashOutputCount)
    : feeRate;

  return {
    feePerByte,
    changeAddress: toUtxoSignerAddress(chain, network, changeAddress),
    network: getUtxoSignerNetwork(chain, network),
    createTx,
    allowLegacyWitnessUtxo: addressType === 'legacy',
  };
}

export async function checkTransactionDraft(
  chain: UTXOChain,
  options: ApiCheckTransactionDraftOptions,
): Promise<ApiCheckTransactionDraftResult> {
  const {
    accountId, amount, toAddress, tokenAddress, payload,
  } = options;
  const { network } = parseAccountId(accountId);

  if (payload) {
    throw new Error(`Transfer payload is not supported in ${chain}`);
  }

  if (tokenAddress) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  const result: ApiCheckTransactionDraftResult = {};

  try {
    if (!isValidAddress(chain, network, toAddress)) {
      return { error: ApiTransactionDraftError.InvalidToAddress };
    }

    result.resolvedAddress = normalizeAddress(chain, toAddress, network);

    const { address, publicKey, derivation } = await fetchStoredWallet(accountId, chain);
    const addressType = resolveAddressType(address, derivation);

    const transferAmount = amount ?? 0n;

    const { fee, spendableBalance } = await estimateTransferFee(
      chain,
      network,
      address,
      publicKey ?? '',
      toAddress,
      transferAmount,
      addressType,
    );

    const tokenId = getNativeToken(chain).tokenId;

    if (fee !== undefined) {
      result.explainedFee = explainApiTransferFee({
        fee,
        realFee: fee,
        tokenId,
      });
    }

    const isFullBalanceTransfer = transferAmount > 0n && (
      transferAmount >= spendableBalance
      || (fee !== undefined && transferAmount + fee === spendableBalance)
    );
    const isEnoughBalance = fee !== undefined && (
      isFullBalanceTransfer
        ? spendableBalance > fee
        : spendableBalance >= transferAmount + fee
    );

    if (!isEnoughBalance) {
      result.error = ApiTransactionDraftError.InsufficientBalance;
    }

    return result;
  } catch (err) {
    logDebugError(`utxo:${chain}:checkTransactionDraft`, err);

    return {
      ...handleServerError(err),
      ...result,
    };
  }
}

export async function submitGasfullTransfer(
  chain: UTXOChain,
  options: ApiSubmitGasfullTransferOptions,
): Promise<ApiSubmitGasfullTransferResult | { error: string }> {
  const {
    accountId, enclaveToken = '', toAddress, amount, fee = 0n, tokenAddress, payload, noFeeCheck, maxFee,
  } = options;

  const { network } = parseAccountId(accountId);

  if (payload || tokenAddress) {
    throw new Error(`Token transfers are not supported in ${chain}`);
  }

  try {
    const account = await fetchStoredChainAccount(accountId, chain);

    if (account.type === 'ledger') throw new Error('Not supported by Ledger accounts');
    if (account.type === 'view') throw new Error('Not supported by View accounts');

    const { address, publicKey, derivation } = account.byChain[chain];

    if (!publicKey) {
      return { error: ApiCommonError.Unexpected };
    }

    const addressType = resolveAddressType(address, derivation);
    const spendable = await fetchSpendableUtxos(chain, network, address, publicKey, addressType);
    const spendableBalance = getSpendableBalance(spendable.sourceUtxos);
    const feeRate = await fetchFeeRate(network, chain);

    // An amount below the balance spends all of it only together with the confirmed fee that covers the rest, and the
    // recipient then gets exactly that amount whatever the rate is now
    const isConfirmedSweep = amount > 0n && fee > 0n && amount + fee === spendableBalance;
    const isFullBalanceTransfer = amount > 0n && (amount >= spendableBalance || isConfirmedSweep);

    if (!isFullBalanceTransfer && !noFeeCheck && spendableBalance < amount + fee) {
      return { error: ApiTransactionError.InsufficientBalance };
    }

    const sweep = isFullBalanceTransfer
      ? buildSweepTransfer(chain, network, toAddress, addressType, feeRate, spendable.inputs, {
        createTx: true,
        amount: isConfirmedSweep ? amount : undefined,
      })
      : undefined;
    // An amount whose fee cannot pay for every input, such as a swap deposit priced by a quote, goes out exactly
    const transfer = sweep ?? (amount < spendableBalance
      ? selectTransfer(chain, network, address, toAddress, addressType, feeRate, spendable.inputs, amount)
      : undefined);

    if (!transfer?.tx) {
      return { error: ApiTransactionError.InsufficientBalance };
    }

    // Quoted fee (e.g. swap buildTransaction) may use a lighter estimate than createTx signing.
    if (!noFeeCheck && !sweep && spendableBalance < amount + transfer.fee) {
      return { error: ApiTransactionError.InsufficientBalance };
    }

    // The rate and the inputs are picked again here, so the fee may differ from the one the caller showed
    if (maxFee !== undefined && transfer.fee > maxFee) {
      return { error: ApiTransactionError.FeeTooHigh };
    }

    const privateKey = await fetchPrivateKeyString(chain, accountId, enclaveToken, account);

    if (!privateKey) {
      return { error: ApiCommonError.Unexpected };
    }

    const signer = getSignerFromPrivateKey(network, privateKey);
    const zcashSigning = chain === 'zcash' ? await fetchZcashSigningParams(network, chain) : undefined;
    const { tx, rawTxHex } = signTransfer(chain, network, transfer.tx, signer, zcashSigning);

    const endpoint = UTXO_RPC_URLS[network](chain);
    const broadcastPayload = rawTxHex ?? tx?.hex;

    if (!broadcastPayload) {
      return { error: ApiTransactionError.UnsuccesfulTransfer };
    }

    const response = await fetchJson<{ result?: string; error?: { message?: string } }>(
      `${endpoint}/api/v2/sendtx/`,
      undefined,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: broadcastPayload,
      },
    );

    if (response.error || !response.result) {
      throw new Error(response.error?.message ?? 'UTXO broadcast failed');
    }

    return { txId: response.result };
  } catch (err) {
    logDebugError(`utxo:${chain}:submitGasfullTransfer`, err);

    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

export function fetchEstimateDiesel(_accountId: string, _tokenAddress: string) {
  return DIESEL_NOT_AVAILABLE;
}

async function fetchSpendableUtxos(
  chain: UTXOChain,
  network: ApiNetwork,
  address: string,
  publicKeyHex: string,
  addressType: UtxoAddressType,
) {
  const spendable = await fetchSpendableUtxoList(chain, network, address);
  const lockingScripts = getUtxoLockingScripts(chain, network, publicKeyHex, addressType);

  return {
    sourceUtxos: spendable,
    inputs: spendable.map((utxo) => mapUtxoToInput(utxo, lockingScripts)),
  };
}

function mapUtxoToInput(
  utxo: UtxoListItem,
  lockingScripts: ReturnType<typeof getUtxoLockingScripts>,
) {
  // Blockbook returns display-order txids; @scure/btc-signer expects the same format.
  // Zcash v5 serialization reverses prevout hashes in signZcash (same wire order as Bitcoin).
  return {
    txid: utxo.txid,
    index: utxo.vout,
    witnessUtxo: {
      amount: BigInt(utxo.value),
      script: lockingScripts.script,
    },
    ...(lockingScripts.redeemScript && { redeemScript: lockingScripts.redeemScript }),
    ...(lockingScripts.tapInternalKey && { tapInternalKey: lockingScripts.tapInternalKey }),
  };
}

async function estimateTransferFee(
  chain: UTXOChain,
  network: ApiNetwork,
  fromAddress: string,
  publicKeyHex: string,
  toAddress: string,
  amount: bigint,
  addressType: UtxoAddressType,
) {
  const { inputs, sourceUtxos } = await fetchSpendableUtxos(
    chain, network, fromAddress, publicKeyHex, addressType,
  );
  const spendableBalance = getSpendableBalance(sourceUtxos);
  const feeRate = await fetchFeeRate(network, chain);
  const sweep = buildSweepTransfer(chain, network, toAddress, addressType, feeRate, inputs);

  if (amount >= spendableBalance || amount === sweep?.amount) {
    return { fee: sweep?.fee, spendableBalance };
  }

  const selected = selectTransfer(chain, network, fromAddress, toAddress, addressType, feeRate, inputs, amount);

  if (!selected) {
    // The sweep fee lets the form derive `balance - fee` as the maximum for an amount the inputs cannot pay
    return sweep && amount > sweep.amount ? { fee: sweep.fee, spendableBalance } : { spendableBalance };
  }

  return { fee: selected.fee, spendableBalance };
}

// The recipient takes the change of an output-free selection: a zero rate keeps inputs that cost more to spend than
// they hold, a zero dust limit keeps the change of a small balance, and the fee is priced here from the weight
function buildSweepTransfer(
  chain: UTXOChain,
  network: ApiNetwork,
  toAddress: string,
  addressType: UtxoAddressType,
  feeRate: bigint,
  inputs: ReturnType<typeof mapUtxoToInput>[],
  options: { createTx?: boolean; amount?: bigint } = {},
) {
  const { createTx = false, amount: confirmedAmount } = options;
  const { feePerByte, ...selectOptions } = getSelectUtxoOptions(
    chain, network, feeRate, toAddress, addressType, createTx, inputs.length, ZCASH_SWEEP_OUTPUT_COUNT,
  );
  const selected = selectUTXO(inputs, [], 'all', { ...selectOptions, feePerByte: 0n, dustRelayFeeRate: 0n });

  if (!selected || selected.outputs.length !== 1) {
    return undefined;
  }

  const inputTotal = selected.inputs.reduce((total, input) => total + (input.witnessUtxo?.amount ?? 0n), 0n);
  const byteFee = feePerByte * BigInt(Math.ceil(selected.weight / 4));
  const minFee = chain === 'zcash'
    ? estimateZcashConventionalFee(selected.inputs.length, ZCASH_SWEEP_OUTPUT_COUNT)
    : 0n;
  const fee = confirmedAmount === undefined
    ? (byteFee > minFee ? byteFee : minFee)
    : inputTotal - confirmedAmount;
  const amount = inputTotal - fee;

  if (amount <= 0n || fee <= 0n || fee < minFee) {
    return undefined;
  }

  selected.tx?.updateOutput(0, { amount });

  return { tx: selected.tx, amount, fee };
}

type ZcashSigningParams = {
  expiryHeight: number;
  consensusBranchId: number;
};

function selectTransfer(
  chain: UTXOChain,
  network: ApiNetwork,
  fromAddress: string,
  toAddress: string,
  addressType: UtxoAddressType,
  feeRate: bigint,
  inputs: ReturnType<typeof mapUtxoToInput>[],
  amount: bigint,
) {
  const signerToAddress = toUtxoSignerAddress(chain, network, toAddress);
  const selectOptions = getSelectUtxoOptions(
    chain, network, feeRate, fromAddress, addressType, true, inputs.length,
  );

  let selected = selectUTXO(
    inputs,
    [{ address: signerToAddress, amount }],
    UTXO_SELECTION_STRATEGY,
    selectOptions,
  );

  if (chain === 'zcash' && selected?.tx) {
    let { feePerByte } = selectOptions;

    for (let attempt = 0; attempt < 8 && selected?.tx; attempt++) {
      const zip317MinFee = estimateZcashConventionalFee(selected.tx.inputsLength, selected.tx.outputsLength);
      const selectedFee = getWireTransferFee(selected.tx);

      if (selectedFee >= zip317MinFee) {
        break;
      }

      feePerByte = bumpZcashFeePerByteForZip317(feePerByte, selectedFee, zip317MinFee);

      selected = selectUTXO(
        inputs,
        [{ address: signerToAddress, amount }],
        UTXO_SELECTION_STRATEGY,
        {
          ...getSelectUtxoOptions(
            chain,
            network,
            feePerByte,
            fromAddress,
            addressType,
            true,
            selected.tx.inputsLength,
            selected.tx.outputsLength,
          ),
          feePerByte,
        },
      );
    }
  }

  if (!selected?.tx) {
    return undefined;
  }

  const fee = getWireTransferFee(selected.tx);

  if (chain === 'zcash' && fee < estimateZcashConventionalFee(selected.tx.inputsLength, selected.tx.outputsLength)) {
    return undefined;
  }

  return { tx: selected.tx, fee };
}

function signTransfer(
  chain: UTXOChain,
  network: ApiNetwork,
  tx: Transaction,
  signer: Uint8Array,
  zcashSigning?: ZcashSigningParams,
) {
  if (chain === 'zcash') {
    if (!zcashSigning) {
      throw new Error('Zcash transfer requires signing parameters');
    }

    const { expiryHeight, consensusBranchId } = zcashSigning;
    const rawTx = signZcashTransaction(tx, network, signer, expiryHeight, consensusBranchId);

    return { rawTxHex: bytesToHexLower(rawTx) };
  }

  if (chain === 'bitcoincash') {
    signBitcoinCashTransaction(tx, signer);
  } else {
    tx.sign(signer);
  }

  tx.finalize();

  return { tx };
}

async function fetchZcashSigningParams(
  network: ApiNetwork,
  chain: UTXOChain,
): Promise<ZcashSigningParams | undefined> {
  try {
    const info = await fetchJson<{
      blockbook?: { bestHeight?: number };
      backend?: { blocks?: number; consensus?: { chaintip?: string; nextblock?: string } };
    }>(
      `${UTXO_RPC_URLS[network](chain)}/api/v2/status`,
    );
    const bestHeight = info.blockbook?.bestHeight ?? info.backend?.blocks;
    const consensusBranchId = parseZcashConsensusBranchIdHex(info.backend?.consensus?.chaintip)
      ?? parseZcashConsensusBranchIdHex(info.backend?.consensus?.nextblock)
      ?? (typeof bestHeight === 'number' && bestHeight > 0
        ? getZcashConsensusBranchIdForHeight(network, bestHeight)
        : undefined);

    if (typeof bestHeight === 'number' && bestHeight > 0 && consensusBranchId !== undefined) {
      return {
        expiryHeight: bestHeight + 40,
        consensusBranchId,
      };
    }
  } catch (err) {
    logDebugError(`utxo:${chain}:fetchZcashSigningParams`, err);
  }

  return undefined;
}

async function fetchFeeRate(network: ApiNetwork, chain: UTXOChain) {
  try {
    const response = await fetchJson<{ result: string | number }>(
      `${UTXO_RPC_URLS[network](chain)}/api/v2/estimatefee/1`,
    );
    const coinPerKb = Number(response.result);

    if (Number.isFinite(coinPerKb) && coinPerKb > 0) {
      return BigInt(Math.max(1, Math.ceil((coinPerKb * 1e8) / 1000)));
    }
  } catch (err) {
    logDebugError(`utxo:${chain}:fetchFeeRate`, err);
  }

  return chain === 'dogecoin'
    ? DOGECOIN_DEFAULT_FEE_RATE_SAT_VB
    : UTXO_DEFAULT_FEE_RATE_SAT_VB;
}
