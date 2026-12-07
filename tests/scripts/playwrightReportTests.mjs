import assert from 'node:assert/strict';
import test from 'node:test';

import { listFailedTests, listTests } from './playwrightReport.mjs';

const PROJECTS = ['mobile-chromium', 'desktop-chromium'];

test('a report lists each project\'s test of a spec, a suite\'s specs before its nested suites', () => {
  const report = buildReport();

  assert.deepEqual(listTests(report).map(({ spec, test }) => `${test.projectName}: ${spec.title}`), [
    'mobile-chromium: Send — opens',
    'desktop-chromium: Send — opens',
    'mobile-chromium: Send — sends',
    'desktop-chromium: Send — sends',
    'mobile-chromium: Send — tops up',
    'desktop-chromium: Send — tops up',
    'mobile-chromium: Send — to a domain',
    'desktop-chromium: Send — to a domain',
    'setup: Wallet — imports',
  ]);
});

test('a test keeps its spec and results', () => {
  const [{ spec, test: first }] = listTests(buildReport());

  assert.equal(spec.file, 'send/itShouldSend.spec.ts');
  assert.deepEqual(spec.tags, ['smoke']);
  assert.equal(first.results.length, 1);
});

test('only a test that failed every try is failed, not a flaky, skipped or interrupted one', () => {
  assert.deepEqual(listFailedTests(buildReport()).map(({ spec, test }) => `${test.projectName}: ${spec.title}`), [
    'mobile-chromium: Send — sends',
    'setup: Wallet — imports',
  ]);
});

test('a report that stopped before its cases lists none', () => {
  const report = { suites: [], errors: [{ message: 'Error: Timed out waiting 60000ms from config.webServer.' }] };

  assert.deepEqual(listTests(report), []);
  assert.deepEqual(listFailedTests(report), []);
});

// The shape of Playwright's JSON reporter: a file suite holds its top-level specs and a suite per `describe`
function buildReport() {
  return {
    suites: [
      {
        title: 'send/itShouldSend.spec.ts',
        file: 'send/itShouldSend.spec.ts',
        specs: [buildSpec('Send — opens', ['passed'], ['passed'])],
        suites: [{
          title: 'Send',
          file: 'send/itShouldSend.spec.ts',
          specs: [
            buildSpec('Send — sends', ['timedOut', 'timedOut', 'failed'], ['failed', 'passed']),
            buildSpec('Send — tops up', ['skipped'], ['interrupted']),
          ],
          suites: [{
            title: 'domains',
            file: 'send/itShouldSend.spec.ts',
            specs: [buildSpec('Send — to a domain', ['passed'], ['skipped'])],
          }],
        }],
      },
      {
        title: 'wallet.setup.ts',
        file: 'wallet.setup.ts',
        specs: [{
          title: 'Wallet — imports',
          file: 'wallet.setup.ts',
          tags: [],
          tests: [buildTest('setup', ['failed'])],
        }],
      },
    ],
    errors: [],
    stats: { expected: 2, unexpected: 2, flaky: 1, skipped: 3, duration: 65000 },
  };
}

function buildSpec(title, ...statusesByProject) {
  return {
    title,
    file: 'send/itShouldSend.spec.ts',
    tags: ['smoke'],
    tests: PROJECTS.map((projectName, index) => buildTest(projectName, statusesByProject[index])),
  };
}

function buildTest(projectName, statuses) {
  return {
    projectName,
    status: getOutcome(statuses),
    annotations: [],
    results: statuses.map((status, retry) => ({ status, retry, duration: 1000, errors: [] })),
  };
}

function getOutcome(statuses) {
  if (statuses.every((status) => status === 'skipped' || status === 'interrupted')) return 'skipped';
  if (statuses.at(-1) !== 'passed') return 'unexpected';

  return statuses.length > 1 ? 'flaky' : 'expected';
}
