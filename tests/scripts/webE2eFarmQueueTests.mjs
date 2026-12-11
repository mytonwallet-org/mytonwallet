import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { estimateJobMinutes, FARM_PLAN_TITLE, pickChromiumRunner } from './webE2eFarmQueue.mjs';

const FARM = 'farm-4c4g';
const NOW = Date.parse('2026-11-29T14:00:00Z');
const OWN_RUN_ID = 50;
const context = { repo: { owner: 'o', repo: 'r' }, runId: OWN_RUN_ID };
const silentCore = { info() {}, warning() {} };
const ENV_NAMES = ['FARM_RUNNER', 'FARM_VMS', 'OVERFLOW_MINUTES'];
let savedEnv;
let realNow;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { FARM_RUNNER: FARM, FARM_VMS: '2', OVERFLOW_MINUTES: '20' });
  realNow = Date.now;
  Date.now = () => NOW;
});

afterEach(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  Date.now = realNow;
});

test('a pull request job takes the share of the cases it picks', () => {
  assert.deepEqual(estimateJobMinutes(['mobile-chromium', 'desktop-chromium'], 0, 100), {
    'mobile-chromium': 29, 'desktop-chromium': 27,
  });
  assert.deepEqual(estimateJobMinutes(['mobile-chromium'], 10, 100), { 'mobile-chromium': 5 });
  assert.deepEqual(estimateJobMinutes(['mobile-chromium'], 200, 100), { 'mobile-chromium': 29 });
});

test('a job without case counts or known minutes takes the full estimate', () => {
  assert.deepEqual(estimateJobMinutes(['mobile-chromium'], 5, Number.NaN), { 'mobile-chromium': 29 });
  assert.deepEqual(estimateJobMinutes(['mobile-firefox'], 0, 0), { 'mobile-firefox': 30 });
});

test('a run stays on the farm while the queue is short', async () => {
  const github = createGithub({ web: { 1: [plan(), farmJob('mobile-chromium', 'queued')] } });
  assert.equal(await pickChromiumRunner({ github, context, core: silentCore }), FARM);
});

test('queued and running jobs of other runs fill the queue, not its own', async () => {
  const github = createGithub({
    web: {
      1: [plan(), farmJob('mobile-chromium', 'queued'), farmJob('desktop-chromium', 'in_progress', 7)],
      [OWN_RUN_ID]: [plan(), farmJob('mobile-chromium', 'queued'), farmJob('desktop-chromium', 'queued')],
    },
  });
  assert.equal(await measure(github), Math.round((29 + 27 - 7) / 2));
});

test('a job running past its estimate adds nothing', async () => {
  const github = createGithub({ web: { 1: [plan(), farmJob('mobile-chromium', 'in_progress', 45)] } });
  assert.equal(await measure(github), 0);
});

test('a planned job the matrix has not listed yet counts', async () => {
  const minutes = { 'mobile-chromium': 10, 'mobile-chromium-multichain': 2, 'mobile-chromium-testnet': 3 };
  const github = createGithub({
    web: { 1: [plan(1), farmJob('mobile-chromium', 'queued'), farmJob('mobile-chromium-testnet-wallet-2', 'queued')] },
    annotations: { 1: { isOnFarm: true, minutes } },
  });
  assert.equal(await measure(github), Math.round((10 + 2 + 3) / 2));
});

test('a run its plan sent to GitHub adds nothing', async () => {
  const github = createGithub({
    web: { 1: [plan(1), farmJob('mobile-chromium', 'queued')] },
    annotations: { 1: { isOnFarm: false, minutes: { 'mobile-chromium': 29 } } },
  });
  assert.equal(await measure(github), 0);
});

test('only older runs still planning count', async () => {
  const github = createGithub({
    web: { 40: [plan(undefined, 'in_progress')], 60: [plan(undefined, 'in_progress')] },
    agent: { 41: [agentPlan('queued')], 61: [] },
    statuses: { 40: ['in_progress'], 60: ['in_progress'] },
  });
  assert.equal(await measure(github), Math.round((30 + 15) / 2));
});

test('an Agent V2 job counts by its own estimate', async () => {
  const github = createGithub({
    agent: { 1: [agentPlan(), farmJob('Agent V2 / Chromium E2E', 'queued')] },
  });
  assert.equal(await measure(github), Math.round(15 / 2));
});

test('a job off the farm adds nothing', async () => {
  const github = createGithub({
    agent: { 1: [agentPlan(), { ...farmJob('Agent V2 / Chromium E2E', 'queued'), labels: ['ubuntu-latest'] }] },
  });
  assert.equal(await measure(github), 0);
});

test('a plan that cannot be read leaves the jobs counted by their names', async () => {
  const github = createGithub({ web: { 1: [plan(1), farmJob('mobile-chromium', 'queued')] } });
  github.rest.checks.listAnnotations = async () => { throw new Error('forbidden'); };
  assert.equal(await measure(github), Math.round(29 / 2));
});

test('a run leaves the farm once the wait reaches the limit', async () => {
  const github = createGithub({
    web: { 1: [plan(), farmJob('mobile-chromium', 'queued'), farmJob('mobile-chromium', 'queued')] },
  });
  process.env.OVERFLOW_MINUTES = '29';
  assert.equal(await pickChromiumRunner({ github, context, core: silentCore }), '');
});

test('a job waiting for an approval counts in full', async () => {
  const github = createGithub({ web: { 1: [plan(), farmJob('mobile-chromium-funded', 'waiting')] } });
  assert.equal(await measure(github), Math.round(12 / 2));
});

test('a run listed under two statuses counts once', async () => {
  const github = createGithub({
    web: { 1: [plan(), farmJob('mobile-chromium', 'in_progress'), farmJob('desktop-chromium', 'queued')] },
    statuses: { 1: ['queued', 'in_progress'] },
  });
  assert.equal(await measure(github), Math.round((29 + 27) / 2));
});

test('a failed request keeps the farm', async () => {
  const failing = { paginate: async () => { throw new Error('rate limited'); }, rest: createGithub({}).rest };
  const warnings = [];
  const core = { info() {}, warning: (message) => warnings.push(message) };
  assert.equal(await pickChromiumRunner({ github: failing, context, core }), FARM);
  assert.match(warnings[0], /Could not measure/);
});

test('missing numbers keep the farm, warning only when one is set', async () => {
  const busy = createGithub({
    web: { 1: [plan(), farmJob('mobile-chromium', 'queued'), farmJob('mobile-chromium', 'queued')] },
  });
  const warnings = [];
  const core = { info() {}, warning: (message) => warnings.push(message) };
  process.env.OVERFLOW_MINUTES = '';
  assert.equal(await pickChromiumRunner({ github: busy, context, core }), FARM);
  assert.match(warnings[0], /Set both/);
  process.env.FARM_VMS = '';
  assert.equal(await pickChromiumRunner({ github: busy, context, core }), FARM);
  assert.equal(warnings.length, 1);
  process.env.FARM_RUNNER = '';
  assert.equal(await pickChromiumRunner({ github: busy, context, core }), '');
});

test('numbers in a wrong format keep the farm', async () => {
  const busy = createGithub({
    web: { 1: [plan(), farmJob('mobile-chromium', 'queued'), farmJob('mobile-chromium', 'queued')] },
  });
  for (const [vms, overflow] of [['0', '1'], ['2', 'abc']]) {
    Object.assign(process.env, { FARM_VMS: vms, OVERFLOW_MINUTES: overflow });
    assert.equal(await pickChromiumRunner({ github: busy, context, core: silentCore }), FARM);
  }
});

// The wait as the picker logs it, rounded
async function measure(github) {
  const infos = [];
  const core = { info: (message) => infos.push(message), warning: (message) => assert.fail(message) };
  process.env.OVERFLOW_MINUTES = '9999';
  await pickChromiumRunner({ github, context, core });
  return Number(/about (\d+) minutes/.exec(infos[0])[1]);
}

function plan(id = 0, status = 'completed') {
  return { id, name: 'Plan', status, labels: ['ubuntu-24.04'] };
}

function agentPlan(status = 'completed') {
  return { name: 'Detect changes', status, labels: ['ubuntu-latest'] };
}

function farmJob(name, status, minutesAgo = 0) {
  return { id: 100, name, status, labels: [FARM], started_at: new Date(NOW - minutesAgo * 60_000).toISOString() };
}

// Run ids are unique across both workflows, as the jobs are looked up by the id alone; a run is `queued` unless
// `statuses` lists it under others
function createGithub({ web = {}, agent = {}, annotations = {}, statuses = {} }) {
  const runsByWorkflow = { 'web-e2e.yml': web, 'agent-v2-e2e.yml': agent };
  const isListed = (id, status) => (statuses[id] ?? ['queued']).includes(status);
  return {
    paginate: async (method, params) => (await method(params)).data,
    rest: {
      actions: {
        listWorkflowRuns: async ({ workflow_id: workflowId, status }) => ({
          data: Object.keys(runsByWorkflow[workflowId]).filter((id) => isListed(id, status))
            .map((id) => ({ id: Number(id) })),
        }),
        listJobsForWorkflowRun: async ({ run_id: runId }) => ({ data: web[runId] ?? agent[runId] }),
      },
      checks: {
        listAnnotations: async ({ check_run_id: checkRunId }) => ({
          data: annotations[checkRunId]
            ? [{ title: FARM_PLAN_TITLE, message: JSON.stringify(annotations[checkRunId]) }]
            : [],
        }),
      },
    },
  };
}
