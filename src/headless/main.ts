import { logDebugFailure } from './runtime/errors';

const MIN_NODE_VERSION = [22, 6];

/**
 * The `mywallet` executable. It loads the CLI or the MCP server on demand, so a version mismatch is reported
 * before the SDK is loaded.
 */
async function main() {
  if (!isNodeVersionSupported()) {
    process.stderr.write(`My Wallet requires Node.js ${MIN_NODE_VERSION.join('.')} or later\n`);
    process.exit(1);
  }

  // Windows has no keychain backend yet and does not enforce the profile's file permissions
  if (process.platform === 'win32') {
    process.stderr.write('My Wallet runs on macOS and Linux; on Windows, use it inside WSL\n');
    process.exit(1);
  }

  // Warnings about deprecated Node APIs come from bundled libraries, which the user cannot act on
  process.noDeprecation = true;
  redirectConsoleToStderr();
  keepRunningOnBackgroundFailures();

  const args = process.argv.slice(2);

  if (args[0] === 'mcp') {
    const { runMcpServer } = await import('./mcp/server');
    await runMcpServer(readProfileOption(args.slice(1)));
    return;
  }

  const { runCli } = await import('./cli/runCli');
  await runCli(args);
}

function isNodeVersionSupported() {
  const [major, minor] = process.versions.node.split('.').map(Number);

  return major > MIN_NODE_VERSION[0] || (major === MIN_NODE_VERSION[0] && minor >= MIN_NODE_VERSION[1]);
}

/**
 * Standard output carries only command results, or the MCP protocol, which a stray log line would corrupt. The SDK
 * and its libraries log through `console`, so all of it goes to standard error.
 */
/* eslint-disable no-console -- The console is rerouted here, not used */
function redirectConsoleToStderr() {
  const writeToStderr = console.error.bind(console);

  console.log = writeToStderr;
  console.info = writeToStderr;
  console.debug = writeToStderr;
  console.warn = writeToStderr;
  console.dir = writeToStderr;
  console.table = writeToStderr;
}
/* eslint-enable no-console */

/**
 * The SDK was written for browsers, where a failed background request (a poll while offline) or an exception in an
 * event handler (a malformed socket frame) only logs an error. Node ends the process instead, which would take down
 * the MCP session or a command that does not even need that request. Commands report their own failures, so these
 * are only logged.
 */
function keepRunningOnBackgroundFailures() {
  process.on('unhandledRejection', (reason) => {
    logDebugFailure('Unhandled rejection', reason);
  });
  process.on('uncaughtException', (err) => {
    logDebugFailure('Uncaught exception', err);
  });
}

function readProfileOption(args: string[]) {
  const index = args.indexOf('--profile');
  if (index !== -1) return args[index + 1];

  return args.find((arg) => arg.startsWith('--profile='))?.slice('--profile='.length);
}

void main().catch((err) => {
  process.stderr.write(`${err?.stack ?? err}\n`);
  process.exit(1);
});
