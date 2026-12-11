import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { findChangedStrings, formatSummary, loadPatches, selectCases } from './webE2eSelect.mjs';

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
  [`${CASES}/token/helpers.ts`]: [
    "import { expect } from '../fixtures';",
    '',
    'const pages = new WeakMap();',
    '',
    'export const TIMEOUT = 1000;',
    '',
    'export function getRow(name) {',
    '  return name;',
    '}',
    '',
    'export function openToken(name) {',
    '  return getRow(name);',
    '}',
    '',
    'export function rememberPage(page) {',
    '  pages.set(page, true);',
    '}',
    '',
    'export function isRemembered(page) {',
    '  return pages.has(page);',
    '}',
    '',
    'export { openToken as openAsset };',
    '',
  ].join('\n'),
  [`${CASES}/token/stake.ts`]: "import { getRow } from './helpers';\n\nexport function showBalance() {\n  return getRow('GRAM');\n}\n\nexport function openEarn() {}\n",
  [`${CASES}/token/hooks.ts`]: "import { test } from '../fixtures';\n\ntest.beforeEach(() => {});\n\nexport const SHORT = 1, LONG = 2;\n\nexport function waitLong() {}\n",
  [`${CASES}/token/state.ts`]: "import yaml from 'js-yaml';\nimport { readFileSync } from 'node:fs';\nimport { openEarn } from './stake';\n\nexport const EARN = openEarn();\n\nexport function readRow() {\n  return readFileSync;\n}\n",
  [`${CASES}/token/lazy.ts`]: "import '../fixtures';\n\nexport function openLazily() {}\n\nexport function openEagerly() {}\n",
  [`${CASES}/token/itShouldReadState.spec.ts`]: "import { readRow } from './state';\n",
  [`${CASES}/token/itShouldOpenEagerly.spec.ts`]: "import { openEagerly } from './lazy';\n",
  [`${CASES}/token/itShouldOpenLazily.spec.ts`]: "import { openEagerly } from './lazy';\nconst load = () => import('./lazy');\n",
  [`${CASES}/token/visits.ts`]: "import '../fixtures';\n\nconst seen = new Set();\n\nfunction track(set, key) {\n  set.add(key);\n}\n\nexport function visit(key) {\n  track(seen, key);\n}\n\nexport function hasVisited(key) {\n  return seen.has(key);\n}\n\nexport function leave() {}\n",
  [`${CASES}/token/counter.ts`]: "import '../fixtures';\n\nlet count = 0, cache = new Map();\n\nexport function store(key) {\n  cache.set(key, true);\n}\n\nexport function isStored(key) {\n  return cache.has(key);\n}\n",
  [`${CASES}/token/cache.ts`]: "import '../fixtures';\nimport { createCache } from './store';\n\nconst cache = createCache();\n\nexport function fill(key) {\n  cache.set(key, true);\n}\n\nexport function isFilled(key) {\n  return cache.has(key);\n}\n",
  [`${CASES}/token/store.ts`]: 'export function createCache() {\n  return new Map();\n}\n',
  [`${CASES}/token/itShouldFill.spec.ts`]: "import { fill } from './cache';\n",
  [`${CASES}/token/itShouldCheckFilled.spec.ts`]: "import { isFilled } from './cache';\n",
  [`${CASES}/token/itShouldVisit.spec.ts`]: "import { visit } from './visits';\n",
  [`${CASES}/token/itShouldCheckVisited.spec.ts`]: "import { hasVisited } from './visits';\n",
  [`${CASES}/token/itShouldLeave.spec.ts`]: "import { leave } from './visits';\n",
  [`${CASES}/token/itShouldStore.spec.ts`]: "import { store } from './counter';\n",
  [`${CASES}/token/itShouldCheckStored.spec.ts`]: "import { isStored } from './counter';\n",
  [`${CASES}/token/itShouldShowRow.spec.ts`]: "import { getRow } from './helpers';\n",
  [`${CASES}/token/itShouldShowAmount.spec.ts`]: "import { getRowAmount } from './helpers';\n",
  [`${CASES}/token/itShouldOpenToken.spec.ts`]: "import { openToken } from './helpers';\n",
  [`${CASES}/token/itShouldOpenAsset.spec.ts`]: "import {\n  openAsset,\n} from './helpers';\n",
  [`${CASES}/token/itShouldCheckPage.spec.ts`]: "import { isRemembered } from './helpers';\n",
  [`${CASES}/token/itShouldUseAll.spec.ts`]: "import * as helpers from './helpers';\n",
  [`${CASES}/token/itShouldWait.spec.ts`]: "import { TIMEOUT } from './helpers';\n",
  [`${CASES}/token/itShouldShowBalance.spec.ts`]: "import { showBalance } from './stake';\n",
  [`${CASES}/token/itShouldOpenEarn.spec.ts`]: "import { openEarn } from './stake';\n",
  [`${CASES}/token/itShouldWaitLong.spec.ts`]: "import { waitLong } from './hooks';\n",
  [`${CASES}/token/itShouldHook.spec.ts`]: "import './hooks';\n",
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

test('a diff that only sets test ids runs the cases that name them, directly or through a helper', () => {
  writeFileSync(join(repoDir, `${CASES}/send/helpers.ts`), "import '../fixtures';\nexport const ROW = 'token_row_';\n");
  writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), "import '../fixtures';\npage.getByTestId('swap_submit');\n");
  try {
    const path = 'src/components/main/Main.tsx';
    const patch = [
      '@@ -1,2 +1,4 @@',
      " import '../transfer/Transfer';",
      "+import getTestId from '../../util/getTestId';",
      "-      <div className={styles.row}>",
      "+      <div className={styles.row} data-testid={getTestId(`token_row_${slug}`)}>",
      "+        testId=\"swap_submit\"",
    ].join('\n');
    // The `div` line keeps its markup and only gains an id
    const selection = selectCases([path], AREAS, repoDir, new Map([[path, patch]]));
    assert.deepEqual(selection.cases, ['send/itShouldSend', 'send/itShouldSendOnTestnet', 'swap/itShouldSwap']);
    assert.match(formatSummary(selection), /Only test ids changed in `src\/components\/main\/Main\.tsx`/);
    const changed = patch.replace('+        testId', '+        isDisabled testId');
    assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, changed]])).cases, ['home/itShouldClose', 'home/itShouldOpen']);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/send/helpers.ts`), FILES[`${CASES}/send/helpers.ts`]);
    writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), FILES[`${CASES}/swap/itShouldSwap.spec.ts`]);
  }
});

test('a diff that adds an id with another import or delimiter is not an id change', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), "page.getByTestId('main_root');\n");
  try {
    const path = 'src/components/main/Main.tsx';
    const id = '+      data-testid="main_root"\n';
    const home = ['home/itShouldClose', 'home/itShouldOpen'];
    for (const line of ["+import './initializeFeature';", '+  {', '-  );']) {
      const patch = `@@ -1,2 +1,2 @@\n${line}\n${id}`;
      assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, patch]])).cases, home, line);
    }
    const helper = `@@ -1,2 +1,2 @@\n+import getTestId from '../../util/getTestId';\n${id}`;
    assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, helper]])).cases, ['a/itShouldA']);
    const other = `@@ -1,2 +1,2 @@\n+import getTestId from '../../lib/tracker';\n${id}`;
    assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, other]])).cases, home);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), FILES[`${CASES}/a/itShouldA.spec.ts`]);
  }
});

test('a diff that adds an id beside an edit of an increment line or code after a comment is not an id change', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), "page.getByTestId('main_root');\n");
  try {
    const path = 'src/components/main/Main.tsx';
    const id = '+      data-testid="main_root"\n';
    const home = ['home/itShouldClose', 'home/itShouldOpen'];
    const select = (patch) => selectCases([path], AREAS, repoDir, new Map([[path, patch]]));
    for (const line of ['+++count;', '---count;', '+/* a */ run(); /* b */', '+    * scale;']) {
      assert.deepEqual(select(`@@ -1,2 +1,2 @@\n    const size = width\n${line}\n${id}`).cases, home, line);
    }
    const doc = '@@ -1,3 +1,4 @@\n /**\n- * Shows the balance\n'
      + '+ * Shows the balance of the wallet\n+ * @param id\n  */\n';
    assert.deepEqual(select(`${doc}+/* Root */\n${id}`).cases, ['a/itShouldA']);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), FILES[`${CASES}/a/itShouldA.spec.ts`]);
  }
});

test('an id change that no case names runs the rule of its file, as a case may find the id in a way not read', () => {
  writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`),
    "page.getByTestId(new RegExp(`^market\\\\.(row|tile)\\\\.`));\n");
  try {
    const path = 'src/components/main/Main.tsx';
    const patch = '@@ -1 +1 @@\n-      <div data-testid={`market.row.${id}`}>\n'
      + '+      <div data-testid={`market.list.${id}`}>\n';
    const selection = selectCases([path], AREAS, repoDir, new Map([[path, patch]]));
    assert.deepEqual(selection.cases, ['home/itShouldClose', 'home/itShouldOpen']);
    assert.doesNotMatch(formatSummary(selection), /Only test ids changed/);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), FILES[`${CASES}/swap/itShouldSwap.spec.ts`]);
  }
});

test('a dotted id reaches the cases that escape its dots in a string or a regex', () => {
  writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`),
    "page.getByTestId(/^swap\\.market\\.card\\..*/);\n");
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`),
    "page.locator('[data-testid^=\"swap\\\\.market\\\\.card\\\\.\"]');\n");
  try {
    const path = 'src/components/main/Main.tsx';
    const patch = '@@ -1 +1 @@\n-      <div data-testid={`market.card.${id}`}>\n'
      + '+      <div data-testid={`swap.market.card.${id}`}>\n';
    assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, patch]])).cases,
      ['a/itShouldA', 'swap/itShouldSwap']);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), FILES[`${CASES}/swap/itShouldSwap.spec.ts`]);
    writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), FILES[`${CASES}/a/itShouldA.spec.ts`]);
  }
});

test('a diff that moves code while it adds an id is not an id change', () => {
  const path = 'src/components/main/Main.tsx';
  const patch = '@@ -1,2 +1,2 @@\n-      await validate();\n-      await sign();\n+      await sign();\n+      await validate();\n+      data-testid="main_root"\n';
  assert.deepEqual(selectCases([path], AREAS, repoDir, new Map([[path, patch]])).cases, ['home/itShouldClose', 'home/itShouldOpen']);
});

test('a change of English strings runs the cases that look for the old or new text or name the key', () => {
  writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), "import '../fixtures';\npage.getByText('Let\\'s swap now');\n");
  writeFileSync(join(repoDir, `${CASES}/send/helpers.ts`), "import '../fixtures';\nexport const KEY = '$send_title';\n");
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const patch = '@@ -10,4 +10,5 @@\n Send: Send\n-Swap Now: Let\'s swap now\n+Swap Now: Let\'s Swap Now\n+$send_title: Send %amount%\n+Only Mobile: Only mobile\n';
    const selection = selectCases([path], areas, repoDir, new Map([[path, patch]]));
    assert.deepEqual(selection.cases, ['send/itShouldSend', 'send/itShouldSendOnTestnet', 'swap/itShouldSwap']);
    assert.match(formatSummary(selection), /runs the 3 cases that look for their old or new text/);
    assert.deepEqual(selectCases([path], areas, repoDir).cases, ['home/itShouldOpen']);
  } finally {
    writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`), FILES[`${CASES}/swap/itShouldSwap.spec.ts`]);
    writeFileSync(join(repoDir, `${CASES}/send/helpers.ts`), FILES[`${CASES}/send/helpers.ts`]);
  }
});

test('a changed string reaches the regexes that escape its punctuation or match a part of it', () => {
  writeFileSync(join(repoDir, `${CASES}/swap/itShouldSwap.spec.ts`),
    'page.getByText(/^Sent 5 TON\\. Funds may take some time\\.$/);\n');
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`),
    'await expect(page.getByText(/Words don.t match/)).toBeVisible();\n');
  writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`), 'const half = total / 2;\nconst rest = /^\\d+$/;\n');
  writeFileSync(join(repoDir, `${CASES}/c/itShouldC.spec.ts`),
    'const error = items.find((text) => /Words don.t match/.test(text));\n');
  writeFileSync(join(repoDir, `${CASES}/d/itShouldD.spec.ts`),
    'await expect(page.getByText(/Received \\d+ TON from \\w+/)).toBeVisible();\n');
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const pick = (patch) => selectCases([path], areas, repoDir, new Map([[path, patch]])).cases;
    assert.deepEqual(pick('@@ -1 +1 @@\n-$deposit_hint: Sent %amount%. Funds may take some time.\n'
      + '+$deposit_hint: Sent %amount%.\n'), ['swap/itShouldSwap']);
    assert.deepEqual(pick('@@ -1 +1 @@\n-$mnemonic_check_error: Words don’t match, please try again.\n'
      + '+$mnemonic_check_error: Words don’t match, try again.\n'), ['a/itShouldA', 'c/itShouldC']);
    assert.deepEqual(pick('@@ -1 +1 @@\n-$received: Received %amount% TON from %address%\n'
      + '+$received: Received **%amount% TON** from %address%\n'), ['d/itShouldD']);
  } finally {
    for (const name of ['swap/itShouldSwap', 'a/itShouldA', 'b/itShouldB', 'c/itShouldC', 'd/itShouldD']) {
      writeFileSync(join(repoDir, `${CASES}/${name}.spec.ts`), FILES[`${CASES}/${name}.spec.ts`]);
    }
  }
});

test('a changed string reaches the cases that find a part of it with several words, ignoring case', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`),
    "await expect(page.getByTestId('receive_address')).toContainText('TON-based assets');\n");
  writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`),
    "page.getByRole('button', { name: 'only gram or ton-based' });\n");
  writeFileSync(join(repoDir, `${CASES}/c/itShouldC.spec.ts`),
    "await page.getByRole('button', { name: 'Address' });\n");
  writeFileSync(join(repoDir, `${CASES}/d/itShouldD.spec.ts`), "const note = 'other tokens';\n");
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const patch = '@@ -1 +1 @@\n'
      + '-$send_only_ton: Send only GRAM or TON-based assets to this address. Sending other tokens will result in loss.\n'
      + '+$send_only_ton: Send only GRAM or TON assets to this address. Sending other tokens will result in loss.\n';
    const selection = selectCases([path], areas, repoDir, new Map([[path, patch]]));
    assert.deepEqual(selection.cases, ['a/itShouldA', 'b/itShouldB']);
  } finally {
    for (const name of ['a/itShouldA', 'b/itShouldB', 'c/itShouldC', 'd/itShouldD']) {
      writeFileSync(join(repoDir, `${CASES}/${name}.spec.ts`), FILES[`${CASES}/${name}.spec.ts`]);
    }
  }
});

test('a changed string reaches the unquoted text selectors and the literals that space its words otherwise', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), "await page.locator('text=GRAM or TON-based assets').click();\n");
  writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`),
    "await page.locator('.receive >> text=only gram or ton assets').click();\n");
  writeFileSync(join(repoDir, `${CASES}/c/itShouldC.spec.ts`),
    "await expect(page.getByTestId('receive_note')).toContainText('to this   address');\n");
  writeFileSync(join(repoDir, `${CASES}/d/itShouldD.spec.ts`), "await page.locator('text=\"Send only GRAM or TON assets\"').click();\n");
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const patch = '@@ -1 +1 @@\n'
      + '-$send_only_ton: Send only GRAM or TON-based assets to this address.\n'
      + '+$send_only_ton: Send only GRAM or TON assets to this address.\n';
    const selection = selectCases([path], areas, repoDir, new Map([[path, patch]]));
    assert.deepEqual(selection.cases, ['a/itShouldA', 'b/itShouldB', 'c/itShouldC']);
  } finally {
    for (const name of ['a/itShouldA', 'b/itShouldB', 'c/itShouldC', 'd/itShouldD']) {
      writeFileSync(join(repoDir, `${CASES}/${name}.spec.ts`), FILES[`${CASES}/${name}.spec.ts`]);
    }
  }
});

test('a changed short label reaches the cases that quote it whole or anchor a regex on it', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`), "await expect(page.getByRole('button', { name: 'Send' })).toBeHidden();\n");
  writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`), "await page.getByText('Send TON').click();\n");
  writeFileSync(join(repoDir, `${CASES}/c/itShouldC.spec.ts`), "await page.getByRole('button', { name: /^Send / }).click();\n");
  writeFileSync(join(repoDir, `${CASES}/d/itShouldD.spec.ts`), 'await page.getByText(/Sending/).click();\n');
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const patch = '@@ -1 +1 @@\n-$send_action: Send\n+$send_action: Transfer\n';
    assert.deepEqual(selectCases([path], areas, repoDir, new Map([[path, patch]])).cases, ['a/itShouldA', 'c/itShouldC']);
    writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`), 'await expect(fee).toHaveText(/^Fee ~\\s?\\d/);\n');
    const feePatch = '@@ -1 +1 @@\n-$fee_value: Fee %fee%\n+$fee_value: Cost %fee%\n';
    assert.deepEqual(selectCases([path], areas, repoDir, new Map([[path, feePatch]])).cases, ['b/itShouldB']);
    writeFileSync(join(repoDir, `${CASES}/d/itShouldD.spec.ts`), 'await expect(balance).toHaveText(/\\d TON$/);\n');
    const tonPatch = '@@ -1 +1 @@\n-$amount_ton: "%amount% TON"\n+$amount_ton: "%amount% GRAM"\n';
    assert.deepEqual(selectCases([path], areas, repoDir, new Map([[path, tonPatch]])).cases, ['d/itShouldD']);
  } finally {
    for (const name of ['a/itShouldA', 'b/itShouldB', 'c/itShouldC', 'd/itShouldD']) {
      writeFileSync(join(repoDir, `${CASES}/${name}.spec.ts`), FILES[`${CASES}/${name}.spec.ts`]);
    }
  }
});

test('a changed string with a placeholder reaches the cases that fill it with a value of their own', () => {
  writeFileSync(join(repoDir, `${CASES}/a/itShouldA.spec.ts`),
    "await expect(page.getByText('Password must contain 4 digits.', { exact: true })).toBeVisible();\n");
  writeFileSync(join(repoDir, `${CASES}/b/itShouldB.spec.ts`), 'await expect(page.getByText(/must contain 4 digits/)).toBeVisible();\n');
  writeFileSync(join(repoDir, `${CASES}/c/itShouldC.spec.ts`), "await expect(button).toHaveText('Password must have 6 digits.');\n");
  try {
    const path = 'src/i18n/en.yaml';
    const areas = { ...AREAS, rules: [{ paths: [path], run: ['smoke'] }, ...AREAS.rules] };
    const patch = '@@ -1 +1 @@\n-Password must contain %length% digits.: Password must contain %length% digits.\n'
      + '+Password must contain %length% digits.: Password must have %length% digits.\n';
    assert.deepEqual(selectCases([path], areas, repoDir, new Map([[path, patch]])).cases,
      ['a/itShouldA', 'b/itShouldB', 'c/itShouldC']);
  } finally {
    for (const name of ['a/itShouldA', 'b/itShouldB', 'c/itShouldC']) {
      writeFileSync(join(repoDir, `${CASES}/${name}.spec.ts`), FILES[`${CASES}/${name}.spec.ts`]);
    }
  }
});

test('the strings of a diff come with their keys, from their own lines or the key above in the hunk', () => {
  assert.deepEqual(findChangedStrings('@@ -1,3 +1,3 @@\n $auth_intro: |\n-  **Securely** store\n+  **Safely** store crypto\n'),
    {
      keys: ['$auth_intro'],
      texts: ['Safely', 'Securely', 'store', 'store crypto'],
      labels: [],
      starts: [],
      ends: [],
      values: ['**Safely** store crypto', '**Securely** store'],
    });
  assert.deepEqual(findChangedStrings("@@ -1 +1 @@\n-'Fee: %fee%': 'Fee is %fee% TON'\n"),
    { keys: ['Fee: %fee%'], texts: ['Fee is'], labels: [], starts: [], ends: ['TON'], values: ['Fee is %fee% TON'] });
  assert.deepEqual(findChangedStrings('@@ -1 +1 @@\n-$send_action: Send\n+$send_action: Pay\n'),
    { keys: ['$send_action'], texts: [], labels: ['Pay', 'Send'], starts: [], ends: [], values: ['Pay', 'Send'] });
  assert.deepEqual(findChangedStrings('@@ -1 +1 @@\n-$max_balance: "Max: %balance%"\n'),
    { keys: ['$max_balance'], texts: [], labels: [], starts: ['Max:'], ends: [], values: ['Max: %balance%'] });
  assert.deepEqual(findChangedStrings('@@ -1,3 +1,3 @@\n $wallets_amount:\n   oneValue: "%count% wallet"\n'
    + '-  otherValue: "%count% wallets"\n+  otherValue: "%count% purses"\n'), {
    keys: ['$wallets_amount'],
    texts: ['purses', 'wallets'],
    labels: [],
    starts: [],
    ends: [],
    values: ['%count% purses', '%count% wallets'],
  });
  const ends = (patch) => {
    const { labels, starts, ends: found } = findChangedStrings(patch);
    return { labels, starts, ends: found };
  };
  assert.deepEqual(ends('@@ -1 +1 @@\n-$fee_value_bold: "**Fee:** %fee%"\n'), { labels: [], starts: ['Fee:'], ends: [] });
  assert.deepEqual(ends('@@ -1 +1 @@\n-$disconnect: "Disconnect %dappname%?"\n'), { labels: [], starts: [], ends: [] });
  assert.deepEqual(ends('@@ -1,3 +1,3 @@\n $intro: |\n-  Send %a% to\n-  Go\n'), { labels: [], starts: [], ends: [] });
  assert.equal(findChangedStrings('@@ -5,2 +5,2 @@\n-  continued text\n+  continued text!\n'), undefined);
  assert.equal(findChangedStrings(undefined), undefined);
});

test('a version bump runs nothing, a dependency change follows its rule', () => {
  const bump = '@@ -2,3 +2,3 @@\n   "name": "app",\n-  "version": "26.11.13",\n+  "version": "26.12.0",\n';
  const dependency = '@@ -40 +40 @@\n-    "vite": "7.1.0",\n+    "vite": "7.2.0",\n';
  assert.equal(selectCases(['package.json'], AREAS, repoDir, new Map([['package.json', bump]])).scope, 'none');
  assert.deepEqual(selectCases(['package.json'], AREAS, repoDir, new Map([['package.json', dependency]])).cases, ['home/itShouldOpen']);
});

test('a case file whose diff changes only comments runs nothing, a commented out or uncommented line runs as before', () => {
  const path = `${CASES}/send/helpers.ts`;
  const selectWith = (patch) => selectCases([path], AREAS, repoDir, new Map([[path, patch]]));
  const sendCases = ['send/itShouldSend', 'send/itShouldSendOnTestnet'];
  const comments = '@@ -1,5 +1,6 @@\n /**\n- * Sends\n+ * Sends a transfer\n  */\n-// Old\n+// New\n+\n send();\n';
  assert.equal(selectWith(comments).scope, 'none');
  assert.equal(selectWith('@@ -1 +1 @@\n-// Old\n+// New\n\\ No newline at end of file\n').scope, 'none');
  assert.match(formatSummary(selectWith(comments)), /Only comments changed in `tests\/playwright\/web\/send\/helpers\.ts`/);
  const runningPatches = [
    '@@ -1,2 +1,2 @@\n const a = 1;\n+run(); // c\n',
    '@@ -1,2 +1,2 @@\n const a = 1;\n+  * scale;\n',
    '@@ -1,2 +1,2 @@\n const a = 1;\n+/* a */ run();\n',
    '@@ -5,2 +5,2 @@\n- * Old\n+ * New\n',
    '@@ -1,1 +1,3 @@\n+/*\n run();\n+*/\n',
    '@@ -1,3 +1,1 @@\n-/*\n run();\n-*/\n',
    '@@ -1,1 +1,2 @@\n+/*\n run();\n',
    '@@ -1,2 +1,3 @@\n /*\n+ */ run();\n+/*\n',
    '@@ -1,1 +1,1 @@\n-run();\n+walk();\n\\ No newline at end of file\n',
    '@@ -1,1 +1,1 @@\n-// Old\n+// New\n@@ -9,1 +9,1 @@\n-run();\n+walk();\n',
  ];
  for (const patch of runningPatches) {
    assert.deepEqual(selectWith(patch).cases, sendCases, patch);
  }
  assert.deepEqual(selectCases([path], AREAS, repoDir).cases, sendCases);
  const spec = `${CASES}/swap/itShouldSwap.spec.ts`;
  assert.equal(selectCases([spec], AREAS, repoDir, new Map([[spec, '@@ -1 +1 @@\n-// a\n+// b\n']])).scope, 'none');
});

test('the repository map runs canaries for the pipeline, smoke and two testnet sends for the guards and nothing for release scripts', () => {
  const areas = readRepositoryAreas();
  const canaries = ['home/itShouldOpenSettingsWhenAvatarIsTapped', 'onboarding/itShouldCreateNewWallet'];
  assert.deepEqual(selectCases(['.github/workflows/web-e2e.yml'], areas, REPO_DIR).cases, canaries);
  assert.deepEqual(selectCases(['.github/workflows/e2e.yml'], areas, REPO_DIR).cases, canaries);
  const guarded = selectCases(['tests/scripts/broadcastGuard.mjs'], areas, REPO_DIR).cases;
  assert.deepEqual(guarded.filter((spec) => !areas.smoke.includes(spec)),
    ['send/itShouldDeliverTonTransferOnTestnet', 'send/itShouldDeliverTrxTransferOnTestnet']);
  assert.equal(selectCases(['deploy/import_store_listings.rb'], areas, REPO_DIR).scope, 'none');
  assert.ok(selectCases(['deploy/copy_to_dist.sh'], areas, REPO_DIR).cases.length > 10);
});

test('a helper diff runs the cases that use the names it changes, through the helpers and exports between them', () => {
  const helpers = `${CASES}/token/helpers.ts`;
  const bodyChange = '@@ -7,3 +7,3 @@ import\n export function getRow(name) {\n-  return name.trim();\n+  return name;\n }';
  const bodyCases = [
    'token/itShouldOpenAsset', 'token/itShouldOpenToken', 'token/itShouldShowBalance', 'token/itShouldShowRow',
    'token/itShouldUseAll',
  ];
  const selection = selectWithPatch(helpers, bodyChange);
  assert.deepEqual(selection.cases, bodyCases);
  assert.match(formatSummary(selection), /`tests\/playwright\/web\/token\/helpers\.ts` changes `getRow`, `openAsset`, `openToken`, so it runs the cases that use them/);

  const deletion = '@@ -9,6 +9,10 @@ export function getRow(name) {\n }\n \n-export function getRowAmount(name) {\n-  return getRow(name);\n-}\n-\n export function openToken(name) {';
  assert.deepEqual(selectWithPatch(helpers, deletion).cases, ['token/itShouldShowAmount', 'token/itShouldUseAll']);
});

test('a helper diff that adds a writer of module state runs the cases that read it', () => {
  const addition = '@@ -12,6 +12,10 @@ export function openToken(name) {\n   return getRow(name);\n }\n \n+export function rememberPage(page) {\n+  pages.set(page, true);\n+}\n+\n export function isRemembered(page) {';
  assert.deepEqual(selectWithPatch(`${CASES}/token/helpers.ts`, addition).cases, ['token/itShouldCheckPage', 'token/itShouldUseAll']);
});

test('a helper diff that hands module state to a function that changes it runs the cases that read it', () => {
  const change = '@@ -9,3 +9,3 @@\n export function visit(key) {\n-  track(seen, key.trim());\n+  track(seen, key);\n }';
  assert.deepEqual(selectWithPatch(`${CASES}/token/visits.ts`, change).cases, ['token/itShouldCheckVisited', 'token/itShouldVisit']);
});

test('a helper diff that writes state a factory made runs the cases that read it', () => {
  const change = '@@ -6,3 +6,3 @@\n export function fill(key) {\n-  cache.set(key, false);\n+  cache.set(key, true);\n }';
  assert.deepEqual(selectWithPatch(`${CASES}/token/cache.ts`, change).cases, ['token/itShouldCheckFilled', 'token/itShouldFill']);
});

test('a helper diff that changes the state of a statement with several declarators runs every importer', () => {
  const change = '@@ -5,3 +5,3 @@\n export function store(key) {\n-  cache.set(key, false);\n+  cache.set(key, true);\n }';
  assert.deepEqual(selectWithPatch(`${CASES}/token/counter.ts`, change).cases, ['token/itShouldCheckStored', 'token/itShouldStore']);
});

test('a helper diff of an import that no code uses runs nothing', () => {
  const importChange = "@@ -1,3 +1,3 @@\n-import { test } from '../fixtures';\n+import { expect } from '../fixtures';\n \n const pages = new WeakMap();";
  assert.equal(selectWithPatch(`${CASES}/token/helpers.ts`, importChange).scope, 'none');
});

test('a helper diff runs every importer when it is not the checked out file or changes code outside a named declaration', () => {
  const importers = [
    'token/itShouldCheckPage', 'token/itShouldOpenAsset', 'token/itShouldOpenEarn', 'token/itShouldOpenToken',
    'token/itShouldReadState', 'token/itShouldShowAmount', 'token/itShouldShowBalance', 'token/itShouldShowRow',
    'token/itShouldUseAll', 'token/itShouldWait',
  ];
  const helpers = `${CASES}/token/helpers.ts`;
  assert.deepEqual(selectWithPatch(helpers, '@@ -7,3 +7,3 @@\n export function getRow(name) {\n-  return name;\n+  return name.trim();\n }').cases, importers);
  assert.deepEqual(select([helpers]).cases, importers);

  const hooks = `${CASES}/token/hooks.ts`;
  const hookCases = ['token/itShouldHook', 'token/itShouldWaitLong'];
  assert.deepEqual(selectWithPatch(hooks, '@@ -2,3 +2,3 @@\n \n-test.afterEach(() => {});\n+test.beforeEach(() => {});\n ').cases, hookCases);
  assert.deepEqual(selectWithPatch(hooks, '@@ -4,3 +4,3 @@\n \n-export const SHORT = 2, LONG = 2;\n+export const SHORT = 1, LONG = 2;\n ').cases, hookCases);
  assert.deepEqual(selectWithPatch(hooks, '@@ -6,2 +6,2 @@\n \n-export function waitLong(ms) {}\n+export function waitLong() {}').cases, ['token/itShouldWaitLong']);
});

test('a helper diff runs every importer when it loads another package, is loaded dynamically or runs at load', () => {
  const state = `${CASES}/token/state.ts`;
  const packageImport = "@@ -1,2 +1,3 @@\n+import yaml from 'js-yaml';\n import { readFileSync } from 'node:fs';\n import { openEarn } from './stake';";
  assert.deepEqual(selectWithPatch(state, packageImport).cases, ['token/itShouldReadState']);

  const lazy = `${CASES}/token/lazy.ts`;
  assert.deepEqual(selectWithPatch(lazy, '@@ -3,2 +3,2 @@\n-export function openLazily(page) {}\n+export function openLazily() {}\n ').cases,
    ['token/itShouldOpenEagerly', 'token/itShouldOpenLazily']);

  const stake = `${CASES}/token/stake.ts`;
  assert.deepEqual(selectWithPatch(stake, '@@ -7,1 +7,1 @@\n-export function openEarn(page) {}\n+export function openEarn() {}').cases,
    ['token/itShouldOpenEarn', 'token/itShouldReadState', 'token/itShouldShowBalance']);
});

test('GitHub file lists load from JSON lines or an array, without diffs cut short of their changes or of renamed files', () => {
  const path = join(repoDir, 'files.jsonl');
  const patch = '@@ -1 +1 @@\n-a\n+b';
  const edge = '@@ -1,2 +1,2 @@\n----count;\n++++count;\n x\n\\ No newline at end of file';
  writeFileSync(path, [
    { filename: 'a.tsx', patch, changes: 2 },
    { filename: 'b.png', changes: 0 },
    { filename: 'c.tsx', patch, changes: 40 },
    { filename: 'd.tsx', patch },
    { filename: 'e.tsx', patch: edge, changes: 2 },
    { filename: 'f.tsx', previous_filename: 'old.tsx', patch, changes: 2 },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  assert.deepEqual([...loadPatches(path)], [
    ['a.tsx', patch], ['b.png', undefined], ['c.tsx', undefined], ['d.tsx', undefined], ['e.tsx', edge],
    ['f.tsx', undefined],
  ]);
  writeFileSync(path, JSON.stringify([{ filename: 'a.tsx', patch, changes: 2 }]));
  assert.deepEqual([...loadPatches(path)], [['a.tsx', patch]]);
  assert.equal(loadPatches(join(repoDir, 'missing.jsonl')), undefined);
});

function select(changed) {
  return selectCases(changed, AREAS, repoDir);
}

function selectWithPatch(path, patch) {
  return selectCases([path], AREAS, repoDir, new Map([[path, patch]]));
}

function readRepositoryAreas() {
  return JSON.parse(readFileSync(join(REPO_DIR, CASES, 'areas.json'), 'utf8'));
}
