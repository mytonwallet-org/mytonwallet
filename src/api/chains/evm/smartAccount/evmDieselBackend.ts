import type { ApiNetwork, EVMChain } from '../../../types';
import type { PimlicoEip7702Auth } from './pimlico';
import type { EvmMetaTransaction } from './types';
import type { UserOperationV07Data } from './userOperation';

import { callBackendPost } from '../../../common/backend';

export type EvmGaslessEstimateResult = {
  userOperation: UserOperationV07Data;
  maxCost: string;
  exchangeRate: string;
  paymaster: string;
  gasTokenAddress: string;
  chainId: string;
};

export type EvmGaslessSendUserOperation = UserOperationV07Data & {
  signature: string;
  eip7702Auth?: PimlicoEip7702Auth | null;
};

export type EvmGaslessBatchStatus = {
  userOpHash: string;
  /** Absent when the backend answered a send with the receipt itself, without this field */
  status?: 'pending' | 'included' | 'rejected' | 'notFound';
  /** Known once the operation is in a block: `false` when its calls reverted */
  success?: boolean;
  txHash?: string;
  actualGasCost?: string;
};

// Longer than the bundler may take to answer the backend: cutting the request earlier hides a refusal on its way
const SEND_TIMEOUT = 25_000;

function serializeEvmMetaTransactions(calls: EvmMetaTransaction[]) {
  return calls.map(({ to, value = 0n, data = '0x' }) => ({
    to,
    value: value.toString(),
    data,
  }));
}

export function estimateEvmGaslessBatch(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  calls: EvmMetaTransaction[],
  gasToken: string,
  eip7702Auth?: PimlicoEip7702Auth,
): Promise<EvmGaslessEstimateResult> {
  return callBackendPost('/diesel/evm/estimate', {
    chain,
    network,
    address,
    gasToken,
    calls: serializeEvmMetaTransactions(calls),
    eip7702Auth,
  });
}

export function sendEvmGaslessBatch(
  chain: EVMChain,
  network: ApiNetwork,
  userOperation: EvmGaslessSendUserOperation,
): Promise<EvmGaslessBatchStatus> {
  return callBackendPost('/diesel/evm/send', {
    chain,
    network,
    userOperation,
    shouldWaitForReceipt: false,
  }, { timeout: SEND_TIMEOUT });
}

export function getEvmGaslessBatchStatus(
  chain: EVMChain,
  network: ApiNetwork,
  userOpHash: string,
): Promise<EvmGaslessBatchStatus> {
  return callBackendPost('/diesel/evm/status', { chain, network, userOpHash });
}
