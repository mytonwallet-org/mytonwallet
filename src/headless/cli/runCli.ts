import { parseArgs } from 'node:util';

import type { ParamSpec } from '../commands/params';
import type { CommandContext } from '../commands/types';

import { APP_VERSION } from '../../config';
import { validateInput } from '../commands/params';
import { getCommands } from '../commands/registry';
import { serializeResult } from '../output/serialize';
import { HeadlessError, toHeadlessError } from '../runtime/errors';
import { formatOwnerCommand } from '../runtime/ownerCommand';
import { hasWallet } from '../runtime/profile';
import { HeadlessRuntime } from '../runtime/runtime';
import { createOwnerProof } from '../stores/ownerProof';
import { openOwnerTerminal } from './ownerTerminal';

const EXIT_OK = 0;
const EXIT_COMMAND_ERROR = 1;
const EXIT_USAGE_ERROR = 2;
const EXIT_OWNER_REFUSED = 3;

/** Runs one CLI command and exits. Standard output carries only the JSON result. */
export async function runCli(args: string[]) {
  const { profile, isPretty, rest } = extractGlobalOptions(args);

  if (!rest.length || rest[0] === 'help' || rest.includes('--help')) {
    process.stderr.write(buildUsage());
    return exit(rest.length ? EXIT_OK : EXIT_USAGE_ERROR);
  }

  if (rest[0] === 'version' || rest[0] === '--version') {
    return writeResultAndExit({ ok: true, data: { version: APP_VERSION } }, isPretty, EXIT_OK);
  }

  let runtime: HeadlessRuntime | undefined;
  let exitCode = EXIT_OK;
  let result: unknown;

  try {
    const { command, input: parsedInput } = parseCommand(rest);
    runtime = await HeadlessRuntime.open(profile);

    const context: CommandContext = { runtime, surface: 'cli' };
    if (command.access === 'owner') {
      // Before anything is looked up, so an agent that runs an owner command learns only that it cannot
      const terminal = openOwnerTerminal();
      const input = command.prepare ? await command.prepare(context, parsedInput) : parsedInput;
      const action = command.describeOwnerAction?.(input) ?? command.title;
      if (!await terminal.confirm(`${await describeWallet(runtime)}\n\n${action}`)) {
        throw new HeadlessError('owner_confirmation_refused', 'The owner did not confirm the command');
      }

      const ownerContext = { ...context, ownerProof: createOwnerProof('tty'), ownerTerminal: terminal };
      result = { ok: true, data: await command.run(ownerContext, input) };
    } else {
      const input = command.prepare ? await command.prepare(context, parsedInput) : parsedInput;
      result = { ok: true, data: await command.run(context, input) };
    }
  } catch (err) {
    const error = toHeadlessError(err);
    exitCode = error.code === 'usage' || error.code === 'invalid_input' ? EXIT_USAGE_ERROR
      : error.code === 'owner_confirmation_refused' || error.code === 'owner_only' ? EXIT_OWNER_REFUSED
        : EXIT_COMMAND_ERROR;
    result = { ok: false, error: { code: error.code, message: error.message, isRetryable: error.isRetryable } };
  }

  try {
    await runtime?.close();
  } catch {
    // The result is already known; a failed shutdown must not replace it
  }

  return writeResultAndExit(result, isPretty, exitCode);
}

function extractGlobalOptions(args: string[]) {
  const rest: string[] = [];
  let profile: string | undefined;
  let isPretty = Boolean(process.stdout.isTTY);

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--profile') {
      profile = args[++i];
    } else if (arg.startsWith('--profile=')) {
      profile = arg.slice('--profile='.length);
    } else if (arg === '--pretty') {
      isPretty = true;
    } else if (arg === '--compact') {
      isPretty = false;
    } else {
      rest.push(arg);
    }
  }

  return { profile, isPretty, rest };
}

/** Which wallet an owner command acts on, so a command pasted with the wrong home or profile is caught */
async function describeWallet(runtime: HeadlessRuntime) {
  const profile = await runtime.readProfile();
  const location = `Profile "${runtime.paths.profile}" in ${runtime.paths.dir}`;
  if (!hasWallet(profile)) {
    return `${location}, no wallet yet`;
  }

  return `${location}: ${profile.network} wallet, account ${profile.accountId}`;
}

/** Matches the longest command path, then reads its parameters from `--kebab-case` options */
function parseCommand(args: string[]) {
  const firstOptionIndex = args.findIndex((arg) => arg.startsWith('--'));
  const words = firstOptionIndex === -1 ? args : args.slice(0, firstOptionIndex);
  const command = getCommands('cli')
    .filter(({ cliPath }) => cliPath.every((word, index) => words[index] === word))
    .sort((a, b) => b.cliPath.length - a.cliPath.length)[0];

  if (!command || words.length > command.cliPath.length) {
    throw new HeadlessError(
      'usage',
      `Unknown command "${words.join(' ')}". Run \`${formatOwnerCommand('help')}\` for the list.`,
    );
  }

  const options = Object.fromEntries(Object.keys(command.params).map((name) => [
    toOptionName(name),
    { type: 'string' as const },
  ]));

  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({ args: args.slice(command.cliPath.length), options, strict: true }));
  } catch (err: any) {
    throw new HeadlessError('usage', err?.message ?? 'Invalid options');
  }

  const input = Object.fromEntries(Object.entries(command.params).flatMap(([name, spec]) => {
    const value = values[toOptionName(name)];

    return typeof value === 'string' ? [[name, parseOptionValue(spec, value)]] : [];
  }));

  return { command, input: validateInput(command.params, input) };
}

function parseOptionValue(spec: ParamSpec, value: string) {
  switch (spec.type) {
    case 'integer':
      return /^-?\d+$/.test(value) ? Number(value) : value;
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
    case 'boolean':
      return value === 'true' ? true : value === 'false' ? false : value;
    case 'chains':
    case 'tokenIds':
      return value.split(',').map((item) => item.trim()).filter(Boolean);
    default:
      return value;
  }
}

function toOptionName(paramName: string) {
  return paramName.replace(/_/g, '-');
}

function buildUsage() {
  const lines = getCommands('cli').map((command) => {
    const options = Object.entries(command.params)
      .map(([name, spec]) => (spec.isRequired ? `--${toOptionName(name)} <value>` : `[--${toOptionName(name)}]`))
      .join(' ');
    const owner = command.access === 'owner' ? ' (owner, interactive)' : '';

    return `  mywallet ${[...command.cliPath, options].filter(Boolean).join(' ')}${owner}\n      ${command.title}`;
  });

  return [
    `My Wallet for agents ${APP_VERSION}`,
    '',
    'Usage:',
    ...lines,
    '  mywallet mcp',
    '      Start the MCP server on standard input and output',
    '',
    'Global options: --profile <name>, --pretty, --compact',
    '',
  ].join('\n');
}

function writeResultAndExit(result: unknown, isPretty: boolean, exitCode: number) {
  process.stdout.write(`${serializeResult(result, isPretty ? 2 : undefined)}\n`, () => exit(exitCode));
}

// The SDK keeps timers and sockets open, so a finished command exits explicitly
function exit(code: number) {
  process.exit(code);
}
