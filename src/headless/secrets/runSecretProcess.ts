import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

const DEFAULT_TIMEOUT_MS = 15_000;

export interface SecretProcessResult {
  code: number | undefined;
  stdout: string;
}

/**
 * Runs a keychain tool without a shell. A secret travels only through `input`, never through the arguments,
 * which every local user can read from the process table. Neither the input nor the tool's output ever ends up
 * in an error message.
 */
export function runSecretProcess(
  file: string,
  args: string[],
  input?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<SecretProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { shell: false, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const stdoutChunks: Buffer[] = [];

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${file} did not finish in time`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.on('error', () => {
      clearTimeout(timeout);
      reject(new Error(`${file} could not be started`));
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      resolve({ code: code ?? undefined, stdout: Buffer.concat(stdoutChunks).toString('utf8') });
    });

    child.stdin.end(input ?? '');
  });
}

/**
 * The absolute path of an executable found in `PATH`. Relative entries are skipped: they would resolve against the
 * working directory, which the agent host picks, and hand the wallet secret to whatever program is found there.
 */
export async function findExecutable(name: string) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;

    const filePath = join(dir, name);
    try {
      await access(filePath, constants.X_OK);
      return filePath;
    } catch {
      // Not in this directory
    }
  }

  return undefined;
}
