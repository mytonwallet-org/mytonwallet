import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { formatSummary, selectCases } from './webE2eSelect.mjs';

const REPO_DIR = join(dirname(fileURLToPath(import.meta.url)), '../..');
const CASES = 'tests/playwright/web';

const AREAS = {
  watch: ['src/**', `${CASES}/**`, 'package.json'],
  smoke: ['home/itShouldOpen'],
  rules: [
    { paths: ['**/*.md', '**/*.test.ts', `${CASES}/deferred/**`], run: [] },
    { paths: ['src/components/futures/**'], run: [], gap: 'futures' },
    { paths: ['src/components/transfer/**'], run: ['send'] },
    { paths: ['src/components/swap/**'], run: ['swap'] },
    { paths: ['src/components/main/**'], run: ['home'] },
    { paths: ['src/components/a/**'], run: ['a'] },
    { paths: ['src/components/b/**'], run: ['b'] },
    { paths: ['src/components/c/**'], run: ['c'] },
    { paths: ['src/components/d/**'], run: ['d'] },
    { paths: ['src/**', 'package.json', `${CASES}/playwright.config.ts`], run: ['smoke'] },
  ],
  traced: ['src/util/**', 'src/components/ui/**'],
};

const FILES = {
  'src/index.tsx': "import './components/main/Main';\n",
  'src/components/main/Main.tsx': "import '../transfer/Transfer';\nimport '../ui/Button';\n",
  'src/components/transfer/Transfer.tsx': "import { format } from '../../util/format';\n",
  'src/components/swap/Swap.tsx': "import { format } from '../../util/format';\nimport type { X } from '../../util/types';\n",
  'src/components/futures/Futures.tsx': "import '../../util/futuresMath';\n",
  'src/components/ui/Button.tsx': "import '../../util/press';\n",
  'src/components/a/A.tsx': "import '../../util/wide';\n",
  'src/components/b/B.tsx': "import '../../util/wide';\n",
  'src/components/c/C.tsx': "import '../../util/wide';\n",
  'src/components/d/D.tsx': "import '../../util/wide';\n",
  'src/components/swap/Lazy.tsx': "const load = () => import('../../util/lazy');\n",
  'src/util/format.ts': 'export function format() {}\n',
  'src/util/types.ts': 'export type X = string;\n',
  'src/util/futuresMath.ts': 'export {};\n',
  'src/util/press.ts': 'export {};\n',
  'src/util/wide.ts': 'export {};\n',
  'src/util/lazy.ts': 'export {};\n',
  'src/util/orphan.ts': 'export {};\n',
  'src/util/format.test.ts': "import { format } from './format';\n",
  [`${CASES}/playwright.config.ts`]: "import './wallets';\n",
  [`${CASES}/wallets.ts`]: '',
  [`${CASES}/fixtures.ts`]: '',
  [`${CASES}/home/itShouldOpen.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/home/itShouldClose.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/send/helpers.ts`]: "import '../fixtures';\n",
  [`${CASES}/send/itShouldSend.spec.ts`]: "import { send } from './helpers';\n",
  [`${CASES}/send/itShouldSendOnTestnet.spec.ts`]: "import './helpers';\ntest('', ({ testnetWalletPage }) => {});\n",
  [`${CASES}/swap/itShouldSwap.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/a/itShouldA.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/b/itShouldB.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/c/itShouldC.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/d/itShouldD.spec.ts`]: "import '../fixtures';\n",
  [`${CASES}/deferred/itShouldWait.spec.ts`]: '',
  [`${CASES}/deadClicks/itShouldCrawl.spec.ts`]: '',
};

let repoDir;

test.before(() => {
  repoDir = mkdtempSync(join(tmpdir(), 'web-e2e-select-'));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(repoDir, path)), { recursive: true });
    writeFileSync(join(repoDir, path), text);
  }
});

test.after(() => rmSync(repoDir, { recursive: true, force: true }));

test('a changed case runs alone, and a deleted or deferred one runs nothing', () => {
  assert.deepEqual(select([`${CASES}/swap/itShouldSwap.spec.ts`]).cases, ['swap/itShouldSwap']);
  assert.equal(select([`${CASES}/swap/itShouldGone.spec.ts`]).scope, 'none');
  assert.equal(select([`${CASES}/deferred/itShouldWait.spec.ts`]).scope, 'none');
});

test('a helper runs the cases and the config rules that import it, and the shared fixtures run every case', () => {
  assert.deepEqual(select([`${CASES}/send/helpers.ts`]).cases, ['send/itShouldSend', 'send/itShouldSendOnTestnet']);
  assert.equal(select([`${CASES}/fixtures.ts`]).scope, 'all');
  assert.deepEqual(select([`${CASES}/wallets.ts`]).cases, ['home/itShouldOpen']);
});

test('an area file runs its folders and a gap runs nothing but is named', () => {
  assert.deepEqual(select(['src/components/swap/Swap.tsx']).cases, ['swap/itShouldSwap']);

  const selection = select(['src/components/futures/Futures.tsx']);
  assert.equal(selection.scope, 'none');
  assert.match(formatSummary(selection), /No web cases cover \*\*futures\*\*/);
});

test('a shared file runs the areas whose files import it, through dynamic imports but not type imports', () => {
  assert.deepEqual(select(['src/util/format.ts']).cases, ['send/itShouldSend', 'send/itShouldSendOnTestnet', 'swap/itShouldSwap']);
  assert.deepEqual(select(['src/util/lazy.ts']).cases, ['swap/itShouldSwap']);
  assert.equal(select(['src/util/types.ts']).cases.join(), 'home/itShouldOpen');
});

test('a shared file runs smoke when it reaches an entry point, a smoke rule or too many areas', () => {
  // `Button` is traced on to `Main`, whose area rule stops it
  assert.deepEqual(select(['src/components/ui/Button.tsx']).cases, ['home/itShouldClose', 'home/itShouldOpen']);
  assert.deepEqual(select(['src/util/orphan.ts']).cases, ['home/itShouldOpen']);
  assert.deepEqual(select(['src/util/wide.ts']).cases, ['a/itShouldA', 'b/itShouldB', 'c/itShouldC', 'd/itShouldD']);

  writeFileSync(join(repoDir, 'src/components/main/Wide.tsx'), "import '../../util/wide';\n");
  try {
    assert.deepEqual(select(['src/util/wide.ts']).cases, ['home/itShouldOpen']);
  } finally {
    rmSync(join(repoDir, 'src/components/main/Wide.tsx'));
  }
});

test('a deleted shared file runs smoke unless its own rule names cases', () => {
  assert.deepEqual(select(['src/util/gone.ts']).cases, ['home/itShouldOpen']);
  assert.deepEqual(select(['src/components/transfer/Gone.tsx']).cases, ['send/itShouldSend', 'send/itShouldSendOnTestnet']);
});

test('unwatched paths are skipped, unmapped ones run smoke with a warning', () => {
  assert.equal(select(['mobile/ios/App.swift', 'docs/readme.txt']).scope, 'none');

  const areas = { ...AREAS, watch: [...AREAS.watch, 'deploy/**'] };
  const selection = selectCases(['deploy/copy.sh'], areas, repoDir);
  assert.deepEqual(selection.cases, ['home/itShouldOpen']);
  assert.match(formatSummary(selection), /not in `tests\/playwright\/web\/areas\.json`, so they run smoke:\n> - `deploy\/copy\.sh`/);
});

test('notes, unit tests and config follow their rules', () => {
  assert.equal(select(['src/util/format.test.ts', 'src/README.md']).scope, 'none');
  assert.deepEqual(select([`${CASES}/playwright.config.ts`]).cases, ['home/itShouldOpen']);
});

test('more files than GitHub lists run smoke on top of what the listed ones reach', () => {
  const changed = Array.from({ length: 3000 }, (_, index) => `docs/${index}.txt`);
  assert.deepEqual(select([...changed, `${CASES}/swap/itShouldSwap.spec.ts`]).cases, ['home/itShouldOpen', 'swap/itShouldSwap']);
});

test('a picked case that sends on testnet asks for the testnet job', () => {
  assert.equal(select([`${CASES}/send/itShouldSendOnTestnet.spec.ts`]).isTestnet, true);
  assert.equal(select([`${CASES}/send/itShouldSend.spec.ts`]).isTestnet, false);
});

test('a rule naming a missing case or folder fails', () => {
  const areas = { ...AREAS, rules: [{ paths: ['src/**'], run: ['nowhere'] }] };
  assert.throws(() => selectCases([], areas, repoDir), /do not exist: nowhere/);
});

test('the repository map names only existing cases and covers every component folder', () => {
  const areas = readRepositoryAreas();
  assert.doesNotThrow(() => selectCases([], areas, REPO_DIR));

  const folders = readdirSync(join(REPO_DIR, 'src/components'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `src/components/${entry.name}/`);
  const named = [...areas.traced, ...areas.rules.flatMap((rule) => rule.paths)];
  const unnamed = folders.filter((folder) => !named.includes(`${folder}**`));
  assert.deepEqual(unnamed, [], 'A component folder gets its cases, a gap or a trace in areas.json');
});

function select(changed) {
  return selectCases(changed, AREAS, repoDir);
}

function readRepositoryAreas() {
  return JSON.parse(readFileSync(join(REPO_DIR, CASES, 'areas.json'), 'utf8'));
}
