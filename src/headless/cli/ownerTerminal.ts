import { createInterface } from 'node:readline/promises';

import type { OwnerTerminal } from '../commands/types';

import { HeadlessError } from '../runtime/errors';

/**
 * Variables that agent hosts set in the environment of the commands they run. Their presence means the command
 * came from an agent, not from the owner at a keyboard.
 */
const AGENT_HOST_ENV_MARKERS = ['CLAUDECODE'];

const ALTERNATE_SCREEN_ON = '\x1b[?1049h\x1b[H\x1b[2J';
const ALTERNATE_SCREEN_OFF = '\x1b[2J\x1b[?1049l';

/**
 * The owner's own terminal. Owner commands run only when both standard input and output are an interactive
 * terminal, which agent hosts do not give the commands they run. This keeps an agent from using owner commands by
 * accident; a determined program can still emulate a terminal, so it is not a security boundary.
 */
export function openOwnerTerminal(): OwnerTerminal & { confirm(action: string): Promise<boolean> } {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new HeadlessError('owner_only', 'This command is for the wallet owner: run it yourself in a terminal');
  }

  if (AGENT_HOST_ENV_MARKERS.some((name) => process.env[name])) {
    throw new HeadlessError(
      'owner_only',
      'This command is for the wallet owner and cannot run inside an agent session: run it yourself in a terminal',
    );
  }

  return {
    async showPrivately(text) {
      process.stdout.write(`${ALTERNATE_SCREEN_ON}${text}\n`);
      try {
        await ask('');
      } finally {
        process.stdout.write(ALTERNATE_SCREEN_OFF);
      }
    },

    async confirm(action) {
      // Control and formatting characters could move the cursor and paint different text over the real values
      const lines = action.split('\n').map((line) => line.replace(/[\p{Cc}\p{Cf}]/gu, ''));
      process.stdout.write(`${lines.join('\n')}\n`);
      const answer = await ask('Type "yes" to confirm: ');

      return answer.trim().toLowerCase() === 'yes';
    },
  };
}

async function ask(prompt: string) {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await readline.question(prompt);
  } finally {
    readline.close();
  }
}
