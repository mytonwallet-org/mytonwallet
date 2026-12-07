import { basename } from 'node:path';

import { APP_VERSION } from '../../config';

const PACKAGE_NAME = '@mywallet-io/agents';

const SHELL_SAFE_REGEX = /^[\w@%+=:,./-]+$/;

/**
 * A command the owner can paste into a terminal to act on the same wallet as this process: the same executable, or
 * the same pinned package when an agent host started this one through npx, with the wallet's home and profile named
 * explicitly, so whatever the owner's shell exports cannot point it at another wallet. The wallet secret is never
 * part of it.
 */
export function formatOwnerCommand(args: string, wallet?: { home: string; profile: string }) {
  return [
    wallet && `MYWALLET_HOME=${quoteForShell(wallet.home)}`,
    getExecutable(),
    args,
    wallet && `--profile ${wallet.profile}`,
  ].filter(Boolean).join(' ');
}

function getExecutable() {
  const script = process.argv[1] ?? '';

  if (/[\\/]_npx[\\/]/.test(script)) return `npx -y ${PACKAGE_NAME}@${APP_VERSION}`;
  if (basename(script) === 'mywallet') return 'mywallet';

  return `node ${quoteForShell(script)}`;
}

function quoteForShell(value: string) {
  return SHELL_SAFE_REGEX.test(value) ? value : `'${value.replaceAll('\'', '\'\\\'\'')}'`;
}
