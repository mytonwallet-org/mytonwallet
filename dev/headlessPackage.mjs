/**
 * Builds the npm package of the headless runtime and the agent plugins that start it.
 *
 *   node dev/headlessPackage.mjs [--out <dir>] [--local] [--home <dir>]
 *
 * Writes to `dist-agents/` unless `--out` says otherwise:
 *   package/          the npm package exactly as published, packed next to it as `<name>-<version>.tgz`
 *   sourcemaps/       the source maps of the published code, which stay out of the package
 *   plugins/          the contents of the public plugins repository
 *
 * `--local` points the plugins at this build instead of the published package, to try them in agent apps before a
 * release; `--home` also gives them a `MYWALLET_HOME`, such as a testnet profile.
 */

import { execFileSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
const VITE_BIN = path.join(ROOT_DIR, 'node_modules/vite/bin/vite.js');
const DISTRIBUTION_DIR = path.join(ROOT_DIR, 'src/headless/distribution');
const BUILD_TIMEOUT_MS = 300_000;
/** Marks a folder this script made, so it only ever replaces its own output */
const OUTPUT_MARKER = '.mywallet-agents-output';

const PACKAGE_NAME = '@mywallet-io/agents';
const PLUGIN_NAME = 'mywallet';
const MARKETPLACE_NAME = 'mywallet-agents-plugins';
const SERVER_NAME = 'mywallet';
const HOMEPAGE = 'https://agents.mywallet.io';
const SOURCE_REPOSITORY = 'https://github.com/mytonwallet-org/mytonwallet';
const PLUGINS_REPOSITORY = 'https://github.com/mytonwallet-org/mywallet-agents-plugins';
const AUTHOR = { name: 'My Wallet', url: 'https://mywallet.io' };
const DESCRIPTION = 'A self-custodial crypto wallet your AI agent operates, with you in control: balances, '
  + 'receiving, and transfers within your rules and approvals';
const KEYWORDS = ['wallet', 'crypto', 'mcp', 'agent', 'ton', 'tron', 'solana', 'bitcoin', 'ethereum'];
const PACKAGE_FILES = ['mywallet.mjs', 'chunks/', 'THIRD_PARTY_NOTICES.txt'];

const { values: options } = parseArgs({
  options: {
    out: { type: 'string' },
    local: { type: 'boolean', default: false },
    home: { type: 'string' },
  },
});

const outDir = path.resolve(options.out ?? path.join(ROOT_DIR, 'dist-agents'));
const version = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;

clearOutDir();
const buildDir = build();
const packageDir = assemblePackage(buildDir);
const tarballPath = pack(packageDir);
renderPlugins(packageDir);
rmSync(buildDir, { recursive: true, force: true });

process.stdout.write(`${JSON.stringify({ version, tarball: tarballPath, outDir })}\n`);

function clearOutDir() {
  if (existsSync(outDir) && readdirSync(outDir).length && !existsSync(path.join(outDir, OUTPUT_MARKER))) {
    throw new Error(`${outDir} is not empty and was not made by this script; pass another --out`);
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, OUTPUT_MARKER), '');
}

function build() {
  const dir = path.join(outDir, 'build');
  execFileSync(process.execPath, [VITE_BIN, 'build', '--config', 'vite-headless.config.ts', '--outDir', dir], {
    cwd: ROOT_DIR,
    env: { ...process.env, MYWALLET_RELEASE: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: BUILD_TIMEOUT_MS,
  });

  return dir;
}

/** Splits the build into the package and its source maps, and adds the package's own files */
function assemblePackage(buildDir) {
  const packageDir = path.join(outDir, 'package');
  const sourcemapsDir = path.join(outDir, 'sourcemaps');

  for (const relativePath of listFiles(buildDir)) {
    const target = path.join(relativePath.endsWith('.map') ? sourcemapsDir : packageDir, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(buildDir, relativePath), target);
  }
  chmodSync(path.join(packageDir, 'mywallet.mjs'), 0o755);

  writeJson(path.join(packageDir, 'package.json'), {
    name: PACKAGE_NAME,
    version,
    description: DESCRIPTION,
    keywords: KEYWORDS,
    homepage: HOMEPAGE,
    repository: { type: 'git', url: `git+${SOURCE_REPOSITORY}.git`, directory: 'src/headless' },
    bugs: { url: `${SOURCE_REPOSITORY}/issues` },
    license: 'SEE LICENSE IN LICENSE',
    author: AUTHOR,
    type: 'module',
    bin: { mywallet: 'mywallet.mjs' },
    files: PACKAGE_FILES,
    engines: { node: '>=22.6' },
    os: ['darwin', 'linux'],
    publishConfig: { access: 'public' },
  });
  cpSync(path.join(ROOT_DIR, 'LICENSE'), path.join(packageDir, 'LICENSE'));
  writeFileSync(
    path.join(packageDir, 'README.md'),
    fillTemplate(readFileSync(path.join(DISTRIBUTION_DIR, 'package/README.md'), 'utf8')),
  );

  return packageDir;
}

/** Packs the package and checks that the tarball holds exactly the assembled files */
function pack(packageDir) {
  const [{ filename, files }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', outDir], {
    cwd: packageDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }));

  const packed = files.map((file) => file.path).sort();
  const assembled = listFiles(packageDir).sort();
  if (JSON.stringify(packed) !== JSON.stringify(assembled)) {
    throw new Error(`The tarball differs from the package folder:\n${packed.join('\n')}\n---\n${assembled.join('\n')}`);
  }

  return path.join(outDir, filename);
}

/** The public plugins repository: one plugin folder that the Agent Plugins apps and Claude Code all load */
function renderPlugins(packageDir) {
  const pluginsDir = path.join(outDir, 'plugins');
  const pluginDir = path.join(pluginsDir, 'plugins', PLUGIN_NAME);
  const templatesDir = path.join(DISTRIBUTION_DIR, 'plugins');

  for (const relativePath of listFiles(templatesDir)) {
    const target = path.join(relativePath === 'README.md' || relativePath === 'LICENSE' ? pluginsDir : pluginDir,
      relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    if (/\.(md|txt)$/.test(relativePath) || relativePath === 'LICENSE') {
      writeFileSync(target, fillTemplate(readFileSync(path.join(templatesDir, relativePath), 'utf8')));
    } else {
      cpSync(path.join(templatesDir, relativePath), target);
    }
  }

  // Agent Plugins apps accept only a bare command name, looked up on their PATH
  const server = options.local
    ? {
      command: 'node',
      args: [path.join(packageDir, 'mywallet.mjs'), 'mcp'],
      ...(options.home && { env: { MYWALLET_HOME: path.resolve(options.home) } }),
    }
    : { command: 'npx', args: ['-y', `${PACKAGE_NAME}@${version}`, 'mcp'] };
  const pluginInfo = {
    version,
    description: DESCRIPTION,
    author: AUTHOR,
    homepage: HOMEPAGE,
    repository: PLUGINS_REPOSITORY,
    license: 'MIT',
    keywords: KEYWORDS,
  };

  // Agent Plugins 1.0: Codex, Cursor, OpenClaw and Hermes
  writeJson(path.join(pluginDir, 'plugin.json'), {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    name: PLUGIN_NAME,
    ...pluginInfo,
    extensions: {
      'com.openai': {
        interface: { displayName: 'My Wallet', shortDescription: DESCRIPTION, logo: './assets/icon.svg' },
      },
    },
  });
  writeJson(path.join(pluginDir, 'mcp.json'), {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: { [SERVER_NAME]: { type: 'stdio', ...server } },
  });

  // Claude Code declares the server in its own manifest, so no app finds two copies of it
  writeJson(path.join(pluginDir, '.claude-plugin/plugin.json'), {
    name: PLUGIN_NAME,
    displayName: 'My Wallet',
    ...pluginInfo,
    mcpServers: { [SERVER_NAME]: server },
  });

  const marketplaceEntry = { name: PLUGIN_NAME, description: DESCRIPTION, version };
  writeJson(path.join(pluginsDir, '.claude-plugin/marketplace.json'), {
    name: MARKETPLACE_NAME,
    description: 'My Wallet for agents: a self-custodial crypto wallet your AI agent operates',
    owner: AUTHOR,
    plugins: [{ ...marketplaceEntry, source: `./plugins/${PLUGIN_NAME}`, homepage: HOMEPAGE, license: 'MIT' }],
  });
  writeJson(path.join(pluginsDir, '.agents/plugins/marketplace.json'), {
    name: MARKETPLACE_NAME,
    plugins: [{
      ...marketplaceEntry,
      source: { source: 'local', path: `./plugins/${PLUGIN_NAME}` },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category: 'Finance',
    }],
  });
  writeJson(path.join(pluginsDir, '.cursor-plugin/marketplace.json'), {
    name: MARKETPLACE_NAME,
    owner: AUTHOR,
    plugins: [{ ...marketplaceEntry, source: `./plugins/${PLUGIN_NAME}` }],
  });
}

function fillTemplate(text) {
  const npx = `npx -y ${PACKAGE_NAME}@${version}`;
  const cursorConfig = Buffer.from(JSON.stringify({
    command: 'npx',
    args: ['-y', `${PACKAGE_NAME}@${version}`, 'mcp'],
  })).toString('base64');
  // GitHub drops links with other schemes than http(s), so the web link that opens Cursor
  const cursorLink = `https://cursor.com/install-mcp?name=${SERVER_NAME}&config=${cursorConfig}`;

  return text
    .replaceAll('{{PACKAGE}}', PACKAGE_NAME)
    .replaceAll('{{VERSION}}', version)
    .replaceAll('{{NPX}}', npx)
    .replaceAll('{{CURSOR_DEEPLINK}}', cursorLink);
}

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, undefined, 2)}\n`);
}

function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix)).flatMap((name) => {
    const relativePath = prefix ? `${prefix}/${name}` : name;

    return statSync(path.join(dir, relativePath)).isDirectory() ? listFiles(dir, relativePath) : [relativePath];
  });
}
