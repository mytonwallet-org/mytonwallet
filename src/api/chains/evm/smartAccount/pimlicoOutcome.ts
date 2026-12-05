import type { ApiNetwork, EVMChain } from '../../../types';
import type { EvmGaslessBatchStatus, EvmGaslessSendUserOperation } from './evmDieselBackend';

import { classifyFetchFailure } from '../../../../util/fetch';
import { logDebugError } from '../../../../util/logs';
import { pause } from '../../../../util/schedulers';
import { ApiServerError } from '../../../errors';
import { getEvmGaslessBatchStatus, sendEvmGaslessBatch } from './evmDieselBackend';

/** `notExecuted` never reaches a block. `unknown` is no verdict: the operation may still execute after it */
export type PimlicoUserOpOutcome =
  | { status: 'executed'; txHash: string }
  | { status: 'reverted'; txHash?: string }
  | { status: 'notExecuted' }
  | { status: 'unknown' };

/** `outcome` is set only when it is already final at the moment the send returns */
export type SentPimlicoUserOp = {
  userOpHash: string;
  outcome?: Exclude<PimlicoUserOpOutcome, { status: 'unknown' }>;
};

const DEFAULT_OUTCOME_TIMEOUT = 120_000;
// The bundler answers "not found" for an operation it never had and for one it is still taking in. Only that
// answer held for longer than a send can take means the operation is not coming
const NOT_FOUND_PERIOD_UNTIL_NOT_EXECUTED = 30_000;
const UNANSWERED_SEND_TIMEOUT = 15_000;
const SEND_REFUSED_CODE = 'userOperationRefused';

function readFinalOutcome({ status, success, txHash }: EvmGaslessBatchStatus): SentPimlicoUserOp['outcome'] {
  if (status === 'rejected') {
    return { status: 'notExecuted' };
  }

  const isIncluded = status === 'included' || (status === undefined && success !== undefined);

  if (!isIncluded) {
    return undefined;
  }

  if (success === false) {
    return { status: 'reverted', txHash };
  }

  return success && txHash ? { status: 'executed', txHash } : undefined;
}

/** Follows a sent operation by its hash. A read that fails is no verdict, so only the deadline ends such a wait */
export async function waitForPimlicoUserOpOutcome(
  chain: EVMChain,
  network: ApiNetwork,
  userOpHash: string,
  timeout = DEFAULT_OUTCOME_TIMEOUT,
): Promise<PimlicoUserOpOutcome> {
  const startedAt = Date.now();
  let notFoundSince: number | undefined;

  while (Date.now() - startedAt < timeout) {
    await pause(getPollInterval(Date.now() - startedAt));

    let batchStatus: EvmGaslessBatchStatus;

    try {
      batchStatus = await getEvmGaslessBatchStatus(chain, network, userOpHash);
    } catch (err) {
      logDebugError(`evm:${chain}:waitForPimlicoUserOpOutcome`, err);

      // A request the backend refuses as such will be refused every time, so waiting cannot bring a verdict
      if (isTerminalError(err)) {
        return { status: 'unknown' };
      }

      continue;
    }

    const outcome = readFinalOutcome(batchStatus);

    if (outcome) {
      return outcome;
    }

    if (batchStatus.status !== 'notFound') {
      notFoundSince = undefined;
    } else if (notFoundSince === undefined) {
      notFoundSince = Date.now();
    } else if (Date.now() - notFoundSince >= NOT_FOUND_PERIOD_UNTIL_NOT_EXECUTED) {
      return { status: 'notExecuted' };
    }
  }

  return { status: 'unknown' };
}

// A block usually comes within the first minute; the long tail is a transfer already shown as sent
function getPollInterval(elapsed: number) {
  if (elapsed < 60_000) return 2000;
  if (elapsed < 15 * 60_000) return 5000;
  return 30_000;
}

function isTerminalError(err: unknown) {
  return err instanceof ApiServerError && classifyFetchFailure(err.statusCode) === 'terminal';
}

/** Returns `undefined` only when the bundler does not have the operation. An unanswered send may have reached
 * it, so it is settled by the operation's hash and counts as sent until that says otherwise */
export async function sendPimlicoUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  userOperation: EvmGaslessSendUserOperation,
  userOpHash: string,
): Promise<SentPimlicoUserOp | undefined> {
  try {
    const sent = await sendEvmGaslessBatch(chain, network, userOperation);

    return { userOpHash: sent.userOpHash || userOpHash, outcome: readFinalOutcome(sent) };
  } catch (err) {
    logDebugError(`evm:${chain}:sendPimlicoUserOp`, err);

    if (isTerminalError(err) || (err instanceof ApiServerError && err.code === SEND_REFUSED_CODE)) {
      return undefined;
    }
  }

  const outcome = await waitForPimlicoUserOpOutcome(chain, network, userOpHash, UNANSWERED_SEND_TIMEOUT);

  if (outcome.status === 'notExecuted') {
    return undefined;
  }

  return { userOpHash, outcome: outcome.status === 'unknown' ? undefined : outcome };
}
