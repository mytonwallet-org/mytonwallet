import type { ApiPerpsOrderOperation } from '../types';

import { BRILLIANT_API_BASE_URL } from '../../config';
import { fetchWithTimeout } from '../../util/fetch';
import { logDebugError } from '../../util/logs';
import { parseTokenId } from '../../util/tokenId';
import { MINUTE, SEC } from '../constants';
import { getBackendHeaders } from './backend';
import { PERPS_BALANCE_WITHDRAWAL_ASSET_ID } from './perps';

const REPORT_TIMEOUT = 15 * SEC;
// A report that fails goes again after each of these, then is dropped; it never outlives the app
const RETRY_DELAYS = [5 * SEC, 30 * SEC, 5 * MINUTE];
// A timeout and a rate limit are worth another attempt; the backend refuses every other 4xx for good
const RETRIED_STATUSES = new Set([408, 429]);

/**
 * What the backend's usage analytics learn from the app alone. Only a state, its steps, amounts and an error message
 * go out: never a signature, an authorization or a transaction.
 */
interface UsageReport {
  address: string;
  operationId: string;
  kind: string;
  state: string;
  step?: string;
  steps: string;
  errorCode?: string;
  message?: string;
  assetId?: string;
  side?: string;
  leverage?: number;
  amountUsd?: number;
  chain?: string;
  token?: string;
  tokenAmount?: string;
  at: number;
}

/** Reports a Futures order that moves funds whenever its state or a step changes, including each authorization asked */
export function reportPerpsOrder(previous: ApiPerpsOrderOperation | undefined, operation: ApiPerpsOrderOperation) {
  let report: UsageReport | undefined;
  try {
    report = buildReport(previous, operation);
  } catch (err) {
    logDebugError('perpsUsageReports', err);
  }
  if (report) sendReport(report);
}

function buildReport(previous: ApiPerpsOrderOperation | undefined, operation: ApiPerpsOrderOperation) {
  const steps = describeSteps(operation);
  if (previous?.state === operation.state && describeSteps(previous) === steps) return undefined;

  const { order, error } = operation;
  const amountUsd = Number(order.amount);
  return {
    address: order.address, operationId: operation.id, kind: order.kind, state: operation.state,
    step: (operation.steps.find(({ state }) => state !== 'done') ?? operation.steps.at(-1))?.id, steps,
    errorCode: error?.code, message: error?.message,
    assetId: order.assetId === PERPS_BALANCE_WITHDRAWAL_ASSET_ID ? undefined : order.assetId,
    side: order.side, leverage: order.leverage, amountUsd: Number.isFinite(amountUsd) ? amountUsd : undefined,
    chain: order.deposit && parseTokenId(order.deposit.tokenId)?.chain, token: order.deposit?.symbol,
    tokenAmount: order.deposit?.amount, at: operation.updatedAt,
  };
}

function describeSteps(operation: ApiPerpsOrderOperation) {
  return operation.steps.map(({ id, state }) => `${id}:${state}`).join(',');
}

function sendReport(report: UsageReport, attempt = 0) {
  void postReport(report).then((isDone) => {
    if (isDone || attempt >= RETRY_DELAYS.length) return;
    setTimeout(() => sendReport(report, attempt + 1), RETRY_DELAYS[attempt]);
  });
}

/** Whether the report needs no other attempt: the backend took it, or refused it for good */
async function postReport(report: UsageReport) {
  try {
    const response = await fetchWithTimeout(
      `${BRILLIANT_API_BASE_URL}/perps/operations/report`,
      {
        method: 'POST',
        headers: { ...getBackendHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      },
      REPORT_TIMEOUT,
    );
    return response.ok || (response.status >= 400 && response.status < 500 && !RETRIED_STATUSES.has(response.status));
  } catch (err) {
    logDebugError('perpsUsageReports', err);
    return false;
  }
}
