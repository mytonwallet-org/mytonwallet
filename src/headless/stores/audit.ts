import { appendFile } from 'node:fs/promises';

import type { ProfilePaths } from '../runtime/paths';

/** An append-only record of the profile's custody and owner events. It never holds secrets. */
export async function appendAudit(paths: ProfilePaths, entry: Record<string, string | number | boolean>) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });

  await appendFile(paths.auditFile, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
}
