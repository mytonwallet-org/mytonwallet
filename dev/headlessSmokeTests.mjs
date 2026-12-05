import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const PACKAGE_SCRIPT = path.join(PROJECT_ROOT, 'dev/headlessPackage.mjs');
const BUILD_TIMEOUT = 300000;
const PACKAGE_NAME = '@mywallet-io/agents';
const PACKAGE_FILES = ['LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.txt', 'mywallet.mjs', 'package.json'];
// Words in the skill that look like identifiers but are not tools or parameters
const SKILL_TERMS = new Set(['awaiting_approval', 'network_error', 'owner_only', 'approval_policy']);
const CHAIN_COUNT = 19;
const MNEMONIC_WORD_COUNT = 12;
/** Every owner command; the help output must list as many, so a new one cannot be missed here */
const OWNER_COMMANDS = [
  'backup',
  'add_contact',
  'remove_contact',
  'update_settings',
  'approve_operation',
  'resolve_operation',
  'unfreeze_wallet',
  'set_mode',
  'set_limits',
  'set_policy',
  'set_agent_confirmation',
];
const require = createRequire(import.meta.url);
const BIP39_WORDS = new Set(require('bip39/src/wordlists/english.json'));

// Runs the bundle with the network cut off, so the smoke test depends on nothing outside the machine
const OFFLINE_PRELOAD = `
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

const offline = () => Object.assign(new Error('The network is disabled in the smoke test'), { code: 'ENOTFOUND' });
dns.lookup = (hostname, options, callback) => (typeof options === 'function' ? options : callback)(offline());
dns.promises.lookup = () => Promise.reject(offline());
syncBuiltinESMExports();
globalThis.fetch = () => Promise.reject(new TypeError('fetch failed'));
globalThis.WebSocket = class { constructor() { throw offline(); } };
`;

test('the published package runs the CLI and MCP server without a network', async (context) => {
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'mywallet-smoke-'));
  context.after(() => rmSync(workDir, { recursive: true, force: true }));

  // The package and plugins exactly as they are published, installed the way npm installs them. A release checks the
  // very output it publishes, passed in `MYWALLET_SMOKE_AGENTS_DIR`.
  const agentsDir = process.env.MYWALLET_SMOKE_AGENTS_DIR
    ? path.resolve(process.env.MYWALLET_SMOKE_AGENTS_DIR)
    : path.join(workDir, 'agents');
  if (!process.env.MYWALLET_SMOKE_AGENTS_DIR) {
    execFileSync(process.execPath, [PACKAGE_SCRIPT, '--out', agentsDir], {
      cwd: PROJECT_ROOT, stdio: 'ignore', timeout: BUILD_TIMEOUT,
    });
  }
  const { version } = JSON.parse(readFileSync(path.join(agentsDir, 'package/package.json'), 'utf8'));
  const tarball = path.join(agentsDir, `mywallet-io-agents-${version}.tgz`);
  const prefix = path.join(workDir, 'prefix');
  execFileSync('npm', ['install', '--prefix', prefix, '--offline', '--no-audit', '--no-fund', tarball], {
    stdio: 'ignore', env: { ...process.env, npm_config_cache: path.join(workDir, 'npm-cache') },
  });

  const preloadPath = path.join(workDir, 'offline.mjs');
  writeFileSync(preloadPath, OFFLINE_PRELOAD);

  const home = path.join(workDir, 'home');
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    MYWALLET_HOME: home,
    MYWALLET_SECRET_BACKEND: 'file',
  };
  const binPath = path.join(prefix, 'node_modules/.bin/mywallet');
  const outputs = [];
  const tools = [];

  const run = (...args) => {
    const result = spawnSync(process.execPath, ['--import', preloadPath, binPath, ...args, '--compact'], {
      env, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    outputs.push(result.stdout, result.stderr);

    return { code: result.status, body: JSON.parse(result.stdout) };
  };

  await context.test('reports a profile without a wallet', () => {
    const { code, body } = run('status');
    assert.equal(code, 0);
    assert.equal(body.data.hasWallet, false);
  });

  await context.test('creates the wallet once, with an address on every chain', () => {
    const created = run('create');
    assert.equal(created.code, 0, JSON.stringify(created.body));
    assert.equal(created.body.data.addresses.length, CHAIN_COUNT);

    const again = run('create');
    assert.equal(again.code, 1);
    assert.equal(again.body.error.code, 'wallet_exists');

    assert.equal(run('addresses').body.data.addresses.length, CHAIN_COUNT);
  });

  await context.test('reports unknown balances as unavailable, not zero', () => {
    const { code, body } = run('balances', '--wait-ms', '500');
    assert.equal(code, 0);
    assert.equal(body.data.chains.length, CHAIN_COUNT);
    assert.ok(body.data.chains.every((chain) => chain.status === 'unavailable' && !chain.assets.length));
  });

  await context.test('refuses owner commands outside an interactive terminal', () => {
    const { code, body } = run('backup');
    assert.equal(code, 3);
    assert.equal(body.error.code, 'owner_only');
  });

  await context.test('keeps the profile readable only by its owner', () => {
    const profileDir = path.join(home, 'default');
    assert.equal(statSync(profileDir).mode & 0o777, 0o700);
    for (const name of readdirSync(profileDir)) {
      assert.equal(statSync(path.join(profileDir, name)).mode & 0o777, 0o600, name);
    }
  });

  await context.test('serves agent tools over MCP with nothing else on standard output', async () => {
    const { messages, nonJsonLines, stderr } = await talkMcp(binPath, preloadPath, env, [
      ['initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'smoke', version: '1' },
      }],
      ['tools/list', {}],
      ['tools/call', { name: 'status', arguments: {} }],
      ['tools/call', { name: 'backup', arguments: {} }],
    ]);
    outputs.push(...messages.map((message) => JSON.stringify(message)), stderr);

    assert.deepEqual(nonJsonLines, []);
    const [initialized, list, status, backup] = messages;
    const toolNames = list.result.tools.map((tool) => tool.name);
    tools.push(...list.result.tools);
    // The owner commands the server names run as installed
    assert.match(initialized.result.instructions, /home mywallet backup --profile default`/);
    assert.ok(toolNames.includes('get_balances'));
    assert.deepEqual(toolNames.filter((name) => OWNER_COMMANDS.includes(name)), []);
    const help = spawnSync(process.execPath, ['--import', preloadPath, binPath, 'help'], { env, encoding: 'utf8' });
    assert.equal(help.stderr.match(/\(owner, interactive\)/g)?.length, OWNER_COMMANDS.length);
    assert.equal(status.result.structuredContent.data.hasWallet, true);
    assert.equal(backup.result.isError, true);
  });

  await context.test('changes limits only through the host\'s own approval dialog', async () => {
    const request = ['tools/call', {
      name: 'request_limits_change',
      arguments: { scope: 'hard', daily_usd: 150 },
    }];

    const withoutDialog = await talkMcp(binPath, preloadPath, env, [INITIALIZE, request]);
    assert.equal(withoutDialog.messages[1].result.structuredContent.error.code, 'owner_only');

    const elicitations = [];
    const withDialog = await talkMcp(binPath, preloadPath, env, [
      ['initialize', { ...INITIALIZE[1], capabilities: { elicitation: {} } }],
      request,
    ], (elicitation) => {
      elicitations.push(elicitation);
      return { action: 'accept', content: { decision: 'approve' } };
    });
    outputs.push(withDialog.stderr);

    // Apps that show only a yes/no prompt answer without the form's fields, which never counts as an approval
    const withoutForm = await talkMcp(binPath, preloadPath, env, [
      ['initialize', { ...INITIALIZE[1], capabilities: { elicitation: {} } }],
      request,
    ], () => ({ action: 'accept', content: {} }));
    assert.match(withoutForm.messages[1].result.structuredContent.error.message, /without filling in its form/);

    assert.equal(elicitations.length, 1);
    assert.match(elicitations[0].message, /\$150 per 24 hours/);
    assert.equal(withDialog.messages[1].result.structuredContent.data.isChanged, true);
    assert.equal(run('limits').body.data.hardCaps.dailyUsd, 150);
  });

  await context.test('prints owner commands that run the same pinned package when started through npx', () => {
    const result = spawnSync('npm', [
      'exec', '--offline', '--yes', `--package=file:${tarball}`, '--', 'mywallet', 'status', '--compact',
    ], {
      env: { ...env, npm_config_cache: path.join(workDir, 'npm-cache') },
      encoding: 'utf8',
      timeout: 60000,
    });
    outputs.push(result.stdout, result.stderr);

    const { data } = JSON.parse(result.stdout);
    assert.ok(data.warnings.some((warning) => warning.includes(`npx -y ${PACKAGE_NAME}@${version} backup`)));
  });

  await context.test('ships exactly the package files, without source maps', () => {
    const packageDir = path.join(agentsDir, 'package');
    const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    assert.equal(manifest.name, PACKAGE_NAME);
    assert.equal(manifest.version, version);
    assert.deepEqual(manifest.bin, { mywallet: 'mywallet.mjs' });
    assert.equal(manifest.dependencies, undefined);
    assert.equal(manifest.scripts, undefined);

    const files = listFiles(packageDir);
    assert.deepEqual(files.filter((file) => !file.startsWith('chunks/')), PACKAGE_FILES);
    assert.ok(files.every((file) => !file.endsWith('.map')));
    for (const file of files.filter((name) => name.endsWith('.mjs'))) {
      assert.doesNotMatch(readFileSync(path.join(packageDir, file), 'utf8'), /sourceMappingURL/, file);
    }
  });

  await context.test('lists every bundled third-party component in the notices', () => {
    const notices = readFileSync(path.join(agentsDir, 'package/THIRD_PARTY_NOTICES.txt'), 'utf8');
    const listed = new Set(notices.split(/^={80}\n/m).slice(1).map((section) => section.split(' (')[0]));

    const overrides = JSON.parse(readFileSync(
      path.join(PROJECT_ROOT, 'src/headless/distribution/thirdPartyOverrides.json'), 'utf8',
    ));
    const bundled = new Set();
    const sourcemapsDir = path.join(agentsDir, 'sourcemaps');
    for (const mapFile of listFiles(sourcemapsDir)) {
      const { sources } = JSON.parse(readFileSync(path.join(sourcemapsDir, mapFile), 'utf8'));
      for (const source of sources) {
        // The maps were written next to the code, in the build folder
        const sourcePath = path.resolve(agentsDir, 'build', path.dirname(mapFile), source);
        const index = sourcePath.lastIndexOf('/node_modules/');
        if (index !== -1) {
          const [first, second] = sourcePath.slice(index + '/node_modules/'.length).split('/');
          const packageName = first.startsWith('@') ? `${first}/${second}` : first;
          const packageRoot = sourcePath.slice(0, index + '/node_modules/'.length) + packageName;
          const { version: packageVersion } = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
          bundled.add(`${packageName} ${packageVersion}`);
        } else if (sourcePath.includes('/src/lib/')) {
          bundled.add(overrides.vendored[sourcePath.split('/src/lib/')[1].split('/')[0]].name);
        } else if (overrides.files[path.relative(PROJECT_ROOT, sourcePath)]) {
          bundled.add(overrides.files[path.relative(PROJECT_ROOT, sourcePath)].name);
        }
      }
    }

    assert.deepEqual([...bundled].sort(), [...listed].sort());
  });

  await context.test('publishes plugin manifests that agree with the package', () => {
    const pluginsDir = path.join(agentsDir, 'plugins');
    const readJson = (relativePath) => JSON.parse(readFileSync(path.join(pluginsDir, relativePath), 'utf8'));
    const pinnedArgs = ['-y', `${PACKAGE_NAME}@${version}`, 'mcp'];

    const plugin = readJson('plugins/mywallet/plugin.json');
    const claudePlugin = readJson('plugins/mywallet/.claude-plugin/plugin.json');
    assert.equal(plugin.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    assert.equal(plugin.version, version);
    assert.equal(claudePlugin.version, version);
    assert.equal(claudePlugin.name, plugin.name);

    assert.deepEqual(readJson('plugins/mywallet/mcp.json').mcpServers.mywallet, {
      type: 'stdio', command: 'npx', args: pinnedArgs,
    });
    assert.deepEqual(claudePlugin.mcpServers.mywallet, { command: 'npx', args: pinnedArgs });
    // Claude Code would also start a server declared in `.mcp.json`
    assert.equal(existsSync(path.join(pluginsDir, 'plugins/mywallet/.mcp.json')), false);

    for (const marketplace of ['.claude-plugin', '.agents/plugins', '.cursor-plugin']) {
      const [entry] = readJson(`${marketplace}/marketplace.json`).plugins;
      assert.equal(entry.name, plugin.name);
      assert.equal(entry.version, version);
      const source = typeof entry.source === 'string' ? entry.source : entry.source.path;
      assert.ok(existsSync(path.join(pluginsDir, source, 'plugin.json')), marketplace);
    }

    const readme = readFileSync(path.join(pluginsDir, 'README.md'), 'utf8');
    assert.doesNotMatch(readme, /\{\{/);
    assert.match(readme, new RegExp(`${PACKAGE_NAME}@${version.replaceAll('.', '\\.')}`));
  });

  await context.test('names only the tools and parameters the server offers in the skill and its references', () => {
    const skillDir = path.join(agentsDir, 'plugins/plugins/mywallet/skills/mywallet');
    const known = new Set([
      ...tools.map((tool) => tool.name),
      ...tools.flatMap((tool) => Object.keys(tool.inputSchema.properties ?? {})),
      ...SKILL_TERMS,
    ]);

    for (const file of listFiles(skillDir).filter((name) => name.endsWith('.md'))) {
      const text = readFileSync(path.join(skillDir, file), 'utf8');
      const named = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map(([, word]) => word);

      assert.ok(named.length > 5, file);
      assert.deepEqual(named.filter((word) => !known.has(word)), [], file);
      // Every reference the skill links to is in the plugin
      for (const [, link] of text.matchAll(/\]\((references\/[\w.-]+)\)/g)) {
        assert.ok(existsSync(path.join(skillDir, link)), link);
      }
    }
  });

  await context.test('never prints a recovery phrase', () => {
    for (const output of outputs) {
      assert.equal(hasMnemonicRun(output), false);
    }
  });
});

const INITIALIZE = ['initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'smoke', version: '1' },
}];

function talkMcp(binPath, preloadPath, env, requests, answerElicitation) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', preloadPath, binPath, 'mcp'], {
      env, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const messages = [];
    const nonJsonLines = [];
    let buffer = '';
    let stderr = '';

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('The MCP server did not answer in time'));
    }, 60000);

    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          nonJsonLines.push(line);
          continue;
        }

        if (message.method === 'elicitation/create') {
          const result = answerElicitation?.(message.params) ?? { action: 'cancel' };
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n`);
        } else {
          messages[message.id - 1] = message;
        }
      }

      if (messages.filter(Boolean).length === requests.length) {
        child.stdin.end();
      }
    });

    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code !== 0) reject(new Error(`The MCP server exited with ${code}`));
      else resolve({ messages, nonJsonLines, stderr });
    });

    requests.forEach(([method, params], index) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: index + 1, method, params })}\n`);
      if (method === 'initialize') {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      }
    });
  });
}

function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix)).sort().flatMap((name) => {
    const relativePath = prefix ? `${prefix}/${name}` : name;

    return statSync(path.join(dir, relativePath)).isDirectory() ? listFiles(dir, relativePath) : [relativePath];
  });
}

function hasMnemonicRun(text) {
  let run = 0;
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    run = BIP39_WORDS.has(word) ? run + 1 : 0;
    if (run >= MNEMONIC_WORD_COUNT) return true;
  }

  return false;
}
