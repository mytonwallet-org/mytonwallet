import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';

// These shape every test run, so a change to them can break a test that imports nothing they changed
const FULL_RUN_PATTERN = new RegExp([
  '^package(-lock)?\\.json$',
  '^jest\\.config\\.js$',
  '^babel\\.config\\.js$',
  '^\\.browserslistrc$',
  '^tsconfig\\.json$',
  '^\\.npmrc$',
  '^\\.node-version$',
  '^\\.github/workflows/test\\.yml$',
  '^tests/init\\.ts$',
  '^tests/staticFileMock\\.js$',
  // The job builds the default translations with these before Jest, and tests import only the output
  '^dev/locales/(?:buildDefault|convertI18nYamlToJson)\\.js$',
  '^patches/',
  '(?:^|/)__mocks__/',
].join('|'));
const CODE_PATTERN = /\.(?:[cm]?[jt]sx?)$/;
const DOC_DIRECTIVE = new RegExp([
  '[@#!]',
  '\\b(?:eslint|tslint|prettier|biome|oxlint|globals?|exported|jshint|jslint)\\b',
  '\\b(?:istanbul|c8|v8|coverage|webpack\\w*|vite)\\b',
].join('|'), 'i');
// Jest stubs the assets, and a test reads Markdown only through `READ_FILES`
const STUBBED_PATTERN = /\.(?:css|scss|svg|png|jpe?g|gif|webp|eot|otf|ttf|woff2?|mp4|webm|wav|mp3|m4a|aac|oga|tgs|md)$/;
const DATA_ROOT_PATTERN = /^(?:src|deploy|dev\/mfa|tests(?!\/(?:playwright|maestro|scripts|skills)\/))\//;
// Keeps the file list well under the argument size limit of a single command
export const MAX_RELATED_FILES = 500;
// Scripts a test starts as a child process, which Jest's import graph does not follow
const SPAWNED_SCRIPTS = {
  'src/api/storages/nodeFile.concurrent-writer.js': 'src/api/storages/nodeFile.concurrent.test.ts',
};
// Files a test reads as text, which Jest's import graph does not follow either
const REGISTRY_TEST = 'tests/featureFlagsRegistry.test.ts';
export const READ_FILES = {
  'docs/features/feature-flags/server-config.md': REGISTRY_TEST,
  'src/api/types/backend.ts': REGISTRY_TEST,
  'src/api/types/updates.ts': REGISTRY_TEST,
  'mobile/ios/Air/SubModules/WalletCore/Updates/UpdateConfig.swift': REGISTRY_TEST,
  'mobile/android/air/SubModules/WalletCore/src/main/java/io/mywallet/app_air/walletcore/moshi/api/ApiUpdate.kt':
    REGISTRY_TEST,
};
// A test that reads whole folders as text
const READ_FOLDERS_PATTERN = /^src\/(?:(?:api|util|enclave|lib)\/|config\.ts$)/;
const READ_FOLDERS_TEST = 'src/headless/buildEnv.test.ts';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const jestConfig = createRequire(import.meta.url)('../jest.config.js');
const IGNORED_TEST_PATHS = (jestConfig.testPathIgnorePatterns ?? [])
  .map((pattern) => new RegExp(pattern.replace('<rootDir>/', '^')));
const SETUP_FILES = (jestConfig.setupFilesAfterEnv ?? [])
  .map((file) => path.relative(ROOT, path.resolve(ROOT, file.replace('<rootDir>', '.'))));
// Nothing imports a mock, so a module it imports reaches tests only through the mock
const MOCK_FILES = execFileSync('git', ['ls-files', '-z', '--', ':(glob)**/__mocks__/**'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter((file) => CODE_PATTERN.test(file));
const UNTRACED_ENTRIES = [...SETUP_FILES, ...MOCK_FILES, ...Object.keys(SPAWNED_SCRIPTS)];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head] = process.argv.slice(2);
  process.exit(runJest(pickJestRunForDiff(base, head)));
}

function runJest(run) {
  if (run.mode === 'related') {
    const untraced = findUntracedEntries(run.files);
    if (!untraced) {
      run.mode = 'full';
      run.reason = 'an unreadable import graph';
    } else if (untraced.some((file) => !SPAWNED_SCRIPTS[file])) {
      run.mode = 'full';
      run.reason = 'a module the Jest setup or a mock loads';
    } else {
      run.files.push(...untraced.map((file) => SPAWNED_SCRIPTS[file]));
    }
  }
  if (run.mode === 'none') {
    console.log('No changed module can reach a Jest test');
    return 0;
  }
  const args = run.mode === 'related' ? ['--findRelatedTests', '--passWithNoTests', ...run.files] : [];
  console.log(run.mode === 'related'
    ? `Running the Jest tests related to ${run.files.length} changed module(s)`
    : `Running every Jest test${run.reason ? ` because of ${run.reason}` : ''}`);
  const { status } = spawnSync('npm', ['test', '--', ...args], { cwd: ROOT, stdio: 'inherit' });
  return status ?? 1;
}

// `--findRelatedTests` traces only test files, so the setup files, mocks and spawned scripts stand in for them.
// Returns the entries the files reach, or nothing when that cannot be told.
export function findUntracedEntries(files) {
  if (!UNTRACED_ENTRIES.every((file) => existsSync(path.join(ROOT, file)))) {
    return undefined;
  }
  const { status, stdout } = spawnSync('npx', [
    '--no-install', 'jest', '--listTests', '--json', '--findRelatedTests', ...files,
    '--testMatch', ...UNTRACED_ENTRIES.map((file) => `<rootDir>/${file}`),
  ], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, APP_ENV: 'test' } });
  if (status !== 0) {
    return undefined;
  }
  try {
    return JSON.parse(stdout).map((file) => path.relative(ROOT, file));
  } catch {
    return undefined;
  }
}

export function pickJestRun(paths, isPresent) {
  // With no readable range every test runs
  if (!paths?.length) {
    return { mode: 'full' };
  }
  const files = [];
  for (const file of paths) {
    if (FULL_RUN_PATTERN.test(file)) {
      return { mode: 'full', reason: file };
    }
    if (READ_FILES[file] && !files.includes(READ_FILES[file])) {
      files.push(READ_FILES[file]);
    }
    if (READ_FOLDERS_PATTERN.test(file) && !files.includes(READ_FOLDERS_TEST)) {
      files.push(READ_FOLDERS_TEST);
    }
    if (CODE_PATTERN.test(file)) {
      // Jest cannot trace the importers of a deleted module
      if (!isPresent(file)) {
        return { mode: 'full', reason: file };
      }
      if (!files.includes(file)) {
        files.push(file);
      }
      if (files.length > MAX_RELATED_FILES) {
        return { mode: 'full', reason: `more than ${MAX_RELATED_FILES} changed modules` };
      }
    } else if (DATA_ROOT_PATTERN.test(file) && !STUBBED_PATTERN.test(file)) {
      // Locales, fixtures and scripts reach tests outside the import graph
      return { mode: 'full', reason: file };
    }
  }
  return files.length ? { mode: 'related', files } : { mode: 'none' };
}

export function pickJestRunForDiff(base, head, cwd = ROOT, env = process.env) {
  const options = { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  try {
    const diff = execFileSync('git', [
      'diff', '--raw', '-z', '--no-abbrev', '--find-renames', base, head, '--',
    ], options);
    if (!diff) return { mode: 'full' };

    const fields = diff.split('\0');
    const files = [];
    const removed = new Set();
    const renamedTests = [];
    for (let i = 0; i < fields.length - 1;) {
      const [oldMode, newMode, oldBlob, newBlob, status] = fields[i++].slice(1).split(' ');
      const file = fields[i++];
      const isRegularFile = oldMode === '100644' && newMode === oldMode;
      if (status.startsWith('R')) {
        const destination = fields[i++];
        files.push(destination);
        if (isRegularFile && isUnitTest(file) && isUnitTest(destination) && !FULL_RUN_PATTERN.test(file)) {
          renamedTests.push(file);
          continue;
        }
        removed.add(file);
      } else if (status === 'D') {
        removed.add(file);
      } else if (status === 'M' && isRegularFile && /^src\/.*\.tsx?$/.test(file)
        && !FULL_RUN_PATTERN.test(file) && !READ_FILES[file] && !READ_FOLDERS_PATTERN.test(file)) {
        const before = execFileSync('git', ['cat-file', 'blob', oldBlob], options);
        const after = execFileSync('git', ['cat-file', 'blob', newBlob], options);
        if (before.includes('/**') && after.includes('/**')
          && withoutDocProse(file, before) === withoutDocProse(file, after)) continue;
      }
      files.push(file);
    }
    if (renamedTests.length) {
      // Even an extensionless reference to an old name in the base tree keeps the full run.
      const patterns = renamedTests.flatMap((file) => ['-e', path.basename(file, path.extname(file))]);
      const references = spawnSync('git', ['grep', '-qiIF', ...patterns, base, '--'], options);
      if (references.status !== 1) return { mode: 'full', reason: 'a possible reference to a renamed test' };
    }
    if (!files.length) return { mode: 'none' };
    return pickJestRun(files, (file) => !removed.has(file) && existsSync(path.join(cwd, file)));
  } catch {
    return { mode: 'full' };
  }
}

function isUnitTest(file) {
  return /\.(?:test|spec)\.[jt]sx?$/.test(file) && !IGNORED_TEST_PATHS.some((pattern) => pattern.test(file));
}

// Only mask plain text in attached JSDoc. Everything outside it, including line breaks and pragmas, stays comparable.
function withoutDocProse(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  if (source.parseDiagnostics.length) return text;

  const parts = [];
  let end = 0;
  function visit(node) {
    for (const doc of node.jsDoc ?? []) {
      if (doc.pos < end || doc.tags?.length || typeof doc.comment !== 'string') continue;
      const comment = text.slice(doc.pos, doc.end);
      if (DOC_DIRECTIVE.test(comment)) continue;
      parts.push(text.slice(end, doc.pos), '/**', comment.replace(/[^\r\n\u2028\u2029]/gu, ''), '*/');
      end = doc.end;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return parts.join('') + text.slice(end);
}
