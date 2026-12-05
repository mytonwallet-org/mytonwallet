import type { Draft } from './ledger';

import { getOperationKind } from './kinds';

/**
 * The operation as a person should review it. Built only from the stored draft, never from text the agent wrote. The
 * first line names what goes where, because some apps fold a dialog to its first line.
 */
export function renderSummary(draft: Draft) {
  const { request, facts } = draft;

  return [
    ...getOperationKind(request).renderSummaryLines(request, facts),
    `Network: ${request.network}`,
    ...facts.warnings.map((warning) => `Warning: ${warning}`),
    `Review code: ${draft.reviewCode}, valid until ${new Date(draft.expiresAt).toISOString().slice(11, 16)} UTC`,
  ].join('\n');
}

/** Characters 9 to 12 of the address, which a look-alike address almost never shares */
export function getAddressCheckCharacters(address: string) {
  return address.slice(8, 12);
}
