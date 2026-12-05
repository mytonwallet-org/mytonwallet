import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { SourceMapConsumer } = require('source-map');
const ts = require('typescript');

const ROOT_DIR = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const WHOLE_ENVIRONMENT = '*';

// A read the build does not bake in is answered by whoever launches the packaged app, and the build is green either way
const SHELL_READS = {
  'src/electron/main.ts': ['WAYLAND_DISPLAY', 'XDG_SESSION_TYPE'],
  'src/electron/utils.ts': ['MTW_GTK_VERSION'],
};

// None of these names selects code to run, an origin the shell trusts or a debugging interface. `*@hash` is a file
// that takes the environment as a whole, pinned to the source that was read for what it does with it.
const DEPENDENCY_READS = {
  'debug/src/browser.js': ['DEBUG'],
  'debug/src/node.js': ['*@d7b26d7c92f8', 'DEBUG'],
  'electron-conf/dist/main.mjs': ['SNAP'],
  'electron-is-dev/index.js': ['*@4c977f8e4950'],
  'electron-updater/out/AppAdapter.js': ['LOCALAPPDATA', 'XDG_CACHE_HOME'],
  'electron-updater/out/AppImageUpdater.js': ['*@59dc2fee8251', 'APPIMAGE', 'SNAP'],
  'electron-updater/out/BaseUpdater.js': ['*@9cff8b894ed7'],
  'semver/internal/debug.js': ['*@8a9f42057226'],
  'supports-color/index.js': ['*@479fd04f71a0'],
};

const MY_WALLET = { IS_GRAM_WALLET: '0', APP_NAME: '', BASE_URL: 'https://shell.example' };
const GRAM_WALLET = { IS_GRAM_WALLET: '1', APP_NAME: 'Shell Under Test', BASE_URL: '' };

// The flags are folded at build time, so each variant keeps branches the others drop
const BUILD_VARIANTS = [
  { APP_ENV: 'production', IS_PREVIEW: 'false', ...MY_WALLET },
  { APP_ENV: 'production', IS_PREVIEW: 'true', ...GRAM_WALLET },
  { APP_ENV: 'staging', IS_PREVIEW: 'false', ...GRAM_WALLET },
  { APP_ENV: 'staging', IS_PREVIEW: 'true', ...MY_WALLET },
];

for (const variant of BUILD_VARIANTS) {
  describe(`Electron bundle built with ${JSON.stringify(variant)}`, () => {
    let outDir;

    before(() => {
      outDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mywallet-electron-bundle-')));
      execFileSync(process.execPath, [
        path.join(ROOT_DIR, 'node_modules/vite/bin/vite.js'), 'build',
        '--config', 'vite-electron.config.ts', '--outDir', outDir, '--sourcemap', '--logLevel', 'error',
      ], {
        cwd: ROOT_DIR,
        // An inherited `BUILD_ENV_FILE` would make the build overwrite that file
        env: { ...process.env, ...variant, BUILD_ENV_FILE: '' },
        stdio: ['ignore', 'ignore', 'inherit'],
      });
    });

    after(() => {
      fs.rmSync(outDir, { recursive: true, force: true });
    });

    it('reads the launch environment in the main process only where listed', async () => {
      assert.deepEqual(
        await findEnvReads(path.join(outDir, 'electron.js')),
        sortKeys({ ...SHELL_READS, ...DEPENDENCY_READS }),
      );
    });

    it('does not read the launch environment in the preload script', async () => {
      assert.deepEqual(await findEnvReads(path.join(outDir, 'preload.js')), {});
    });

    it('carries the brand, the name and the address it was built with', () => {
      const strings = listStringLiterals(path.join(outDir, 'electron.js'));
      const isGramWallet = variant.IS_GRAM_WALLET === '1';

      assert.equal(strings.has('https://wallet.ton.org'), isGramWallet);
      assert.equal(strings.has('https://web.mywallet.io'), !isGramWallet);
      assert.equal(strings.has(variant.APP_NAME || (isGramWallet ? 'Gram Wallet' : 'My Wallet')), true);
      assert.equal(strings.has('https://shell.example'), variant.BASE_URL === 'https://shell.example');
    });
  });
}

// `process.env.NAME` is a read of that name. Any other way to the object counts as the whole environment:
// a computed key, a spread, a write, a destructured or imported `env`, `.env` on anything but `process`.
async function findEnvReads(bundlePath) {
  const sourceFile = parse(bundlePath);
  const mapPath = `${bundlePath}.map`;
  const consumer = fs.existsSync(mapPath) ? await new SourceMapConsumer(fs.readFileSync(mapPath, 'utf8')) : undefined;
  const readsByOwner = {};

  function record(node, name) {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const source = consumer?.originalPositionFor({ line: line + 1, column: character }).source;
    const owner = getOwner(source, path.dirname(bundlePath));

    (readsByOwner[owner] ??= new Set()).add(name === WHOLE_ENVIRONMENT ? `${name}@${hashSource(source)}` : name);
  }

  function hashSource(source) {
    const content = source ? consumer.sourceContentFor(source, true) : undefined;

    return content ? createHash('sha256').update(content).digest('hex').slice(0, 12) : 'unknown';
  }

  function visit(node) {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'env') {
      const isProcess = ts.isIdentifier(node.expression) && node.expression.text === 'process';
      const isNamedRead = isProcess && ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node
        && !isWriteTarget(node.parent);

      record(node, isNamedRead ? node.parent.name.text : WHOLE_ENVIRONMENT);
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
      && node.argumentExpression.text === 'env') {
      record(node, WHOLE_ENVIRONMENT);
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)
      && (node.propertyName ?? node.name).getText(sourceFile) === 'env') {
      record(node, WHOLE_ENVIRONMENT);
    }

    ts.forEachChild(node, visit);
  }

  try {
    visit(sourceFile);
  } finally {
    consumer?.destroy();
  }

  return sortKeys(Object.fromEntries(
    Object.entries(readsByOwner).map(([owner, names]) => [owner, Array.from(names).sort()]),
  ));
}

function isWriteTarget(node) {
  const { parent } = node;

  return (ts.isBinaryExpression(parent) && parent.left === node
    && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) || ts.isDeleteExpression(parent);
}

function listStringLiterals(bundlePath) {
  const strings = new Set();

  (function visit(node) {
    if (ts.isStringLiteralLike(node)) {
      strings.add(node.text);
    }
    ts.forEachChild(node, visit);
  })(parse(bundlePath));

  return strings;
}

function parse(bundlePath) {
  const code = fs.readFileSync(bundlePath, 'utf8');

  return ts.createSourceFile(bundlePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}

// A repository path for the shell's code, a path inside its package for a dependency
function getOwner(source, bundleDir) {
  if (!source) {
    return 'unmapped';
  }

  const packagePath = source.split('/node_modules/').pop();
  if (packagePath !== source) {
    return packagePath;
  }

  return path.relative(ROOT_DIR, path.resolve(bundleDir, source)).split(path.sep).join('/');
}

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
}
