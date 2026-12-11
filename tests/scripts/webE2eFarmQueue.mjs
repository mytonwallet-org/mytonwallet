// The Chromium jobs of Web and Agent V2 E2E share the farm's VMs. A run takes the farm unless the work already waiting
// for it would keep its jobs out for `CI_CHROMIUM_OVERFLOW_MINUTES` or longer, and then runs on GitHub's runners.
// The wait is the farm minutes left in other runs, queued and running jobs alike, spread over `CI_CHROMIUM_FARM_VMS`.
// A Web run notes its jobs' minutes on its plan, so the jobs its matrix has not listed yet count too.

export const FARM_PLAN_TITLE = 'Farm plan';
// Medians on the farm's 4c4g VMs with 2 Playwright workers, the `-wallet-<n>` suffix left out
const FULL_JOB_MINUTES = {
  'mobile-chromium': 29,
  'desktop-chromium': 27,
  'mobile-chromium-funded': 12,
  'mobile-chromium-multichain': 2,
  'mobile-chromium-testnet': 4,
  'mobile-chromium-mainnet': 30,
};
const UNKNOWN_JOB_MINUTES = 30;
// Checkout, `npm ci`, the build and the browser come before any case
const SETUP_MINUTES = 2;
// Agent V2 notes no plan, and its job stops at 20 minutes
const AGENT_JOB_MINUTES = 15;
// A Web run still planning takes about both layouts of a pull request
const PLANNING_RUN_MINUTES = 30;
const WORKFLOWS = [
  { file: 'web-e2e.yml', planJob: 'Plan', planningMinutes: PLANNING_RUN_MINUTES, hasFarmPlan: true },
  { file: 'agent-v2-e2e.yml', planJob: 'Detect changes', planningMinutes: AGENT_JOB_MINUTES, hasFarmPlan: false },
];
// A run passes `requested` and `pending` within seconds
const ACTIVE_RUN_STATUSES = ['waiting', 'queued', 'in_progress'];
const WALLET_SUFFIX_PATTERN = /-wallet-\d+$/;
const MS_IN_MINUTE = 60_000;
const FARM_VMS_PATTERN = /^[1-9]\d{0,2}$/;
const OVERFLOW_MINUTES_PATTERN = /^\d{1,4}$/;

// Reads `FARM_RUNNER`, `FARM_VMS` and `OVERFLOW_MINUTES`; without the numbers the run stays on the farm
export async function pickChromiumRunner({ github, context, core }) {
  const { FARM_RUNNER: farmRunner, FARM_VMS: farmVms, OVERFLOW_MINUTES: overflowMinutes } = process.env;
  if (!farmRunner) return '';
  if (!FARM_VMS_PATTERN.test(farmVms ?? '') || !OVERFLOW_MINUTES_PATTERN.test(overflowMinutes ?? '')) {
    if (farmVms || overflowMinutes) {
      core.warning('Set both CI_CHROMIUM_FARM_VMS and CI_CHROMIUM_OVERFLOW_MINUTES to numbers; staying on the farm');
    }
    return farmRunner;
  }
  try {
    const wait = await measureFarmWait({ github, context, farmRunner, farmVms: Number(farmVms) });
    core.info(`The farm's queue takes about ${Math.round(wait)} minutes`);
    return wait >= Number(overflowMinutes) ? '' : farmRunner;
  } catch (err) {
    core.warning(`Could not measure the farm's queue, staying on the farm: ${err.message}`);
    return farmRunner;
  }
}

// The minutes of each job a Web run plans, the pull request ones scaled by the share of the cases they pick
export function estimateJobMinutes(projects, pickedCases, totalCases) {
  const share = pickedCases && totalCases ? Math.min(1, pickedCases / totalCases) : 1;
  return Object.fromEntries(projects.map((project) => {
    const fullMinutes = FULL_JOB_MINUTES[project] ?? UNKNOWN_JOB_MINUTES;
    return [project, Math.round(SETUP_MINUTES + (fullMinutes - SETUP_MINUTES) * share)];
  }));
}

async function measureFarmWait({ github, context, farmRunner, farmVms }) {
  const { owner, repo } = context.repo;
  const now = Date.now();
  let minutes = 0;
  for (const workflow of WORKFLOWS) {
    for (const run of await listActiveRuns(github, owner, repo, workflow.file)) {
      if (run.id === context.runId) continue;

      const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
        owner, repo, run_id: run.id, filter: 'latest', per_page: 100,
      });
      const planJob = jobs.find((job) => job.name === workflow.planJob);
      if (planJob?.status !== 'completed') {
        // Runs planning at the same moment would each see the others and all leave the farm, so only the older count
        if (run.id < context.runId) minutes += workflow.planningMinutes;
        continue;
      }
      const farmPlan = workflow.hasFarmPlan ? await readFarmPlan(github, owner, repo, planJob.id) : undefined;
      if (farmPlan && !farmPlan.isOnFarm) continue;

      minutes += countRunMinutes(jobs, farmPlan?.minutes, farmRunner, now);
    }
  }
  return minutes / farmVms;
}

async function listActiveRuns(github, owner, repo, workflowFile) {
  const runs = new Map();
  for (const status of ACTIVE_RUN_STATUSES) {
    const found = await github.paginate(github.rest.actions.listWorkflowRuns, {
      owner, repo, workflow_id: workflowFile, status, per_page: 100,
    });
    for (const run of found) runs.set(run.id, run);
  }
  return [...runs.values()];
}

async function readFarmPlan(github, owner, repo, checkRunId) {
  try {
    const annotations = await github.paginate(github.rest.checks.listAnnotations, {
      owner, repo, check_run_id: checkRunId, per_page: 100,
    });
    const message = annotations.find((annotation) => annotation.title === FARM_PLAN_TITLE)?.message;
    return message ? JSON.parse(message) : undefined;
  } catch {
    // Without the plan the run's farm jobs count by their names
    return undefined;
  }
}

function countRunMinutes(jobs, plannedMinutes, farmRunner, now) {
  let minutes = 0;
  const listed = new Set();
  for (const job of jobs) {
    const project = job.name.replace(WALLET_SUFFIX_PATTERN, '');
    listed.add(project);
    if (!job.labels.includes(farmRunner)) continue;

    const jobMinutes = plannedMinutes?.[project] ?? FULL_JOB_MINUTES[project] ?? AGENT_JOB_MINUTES;
    if (job.status === 'in_progress') {
      minutes += Math.max(0, jobMinutes - (now - Date.parse(job.started_at)) / MS_IN_MINUTE);
    } else if (job.status !== 'completed') {
      minutes += jobMinutes;
    }
  }
  // The jobs past `max-parallel` are listed only once a slot frees
  for (const [project, jobMinutes] of Object.entries(plannedMinutes ?? {})) {
    if (!listed.has(project)) minutes += jobMinutes;
  }
  return minutes;
}
