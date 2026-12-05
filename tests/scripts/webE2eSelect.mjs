import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Picks the Web E2E cases that a pull request's changed files reach, by `tests/playwright/web/areas.json`, the way
// `tests/maestro/scripts/select_cases.py` does for the mobile cases.
//
//   git diff --name-only origin/master... | node tests/scripts/webE2eSelect.mjs
//
// Writes `scope` (`none`, `some` or `all`), `cases` (the spec files to pass to Playwright when `scope` is `some`) and
// `testnet` (a picked case sends on testnet) to `$GITHUB_OUTPUT`, and a table to `$GITHUB_STEP_SUMMARY`.

const REPO_DIR = join(dirname(fileURLToPath(import.meta.url)), '../..');
const CASES_DIR = 'tests/playwright/web';
const AREAS_PATH = `${CASES_DIR}/areas.json`;
const SPEC_SUFFIX = '.spec.ts';
const SMOKE = 'smoke';
// The pull request projects leave these folders out, see `CASE_GROUPS` in `playwright.config.ts`
const UNRUN_FOLDERS = new Set(['deferred', 'deadClicks']);
const TESTNET_FIXTURE = 'testnetWalletPage';
// A shared file used by more areas than this is shared enough to run smoke
const MAX_TRACED_AREAS = 4;
// GitHub lists at most this many files of a pull request
const MAX_LISTED_FILES = 3000;
const TRUNCATED_LIST_PATH = 'more files than GitHub lists';
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'];
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.js', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js'];
// Type-only imports leave nothing in the bundle
const IMPORT_PATTERN = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]*)['"]|\b(?:import|require)\(\s*['"](\.[^'"]*)['"]\s*\)/gm;
const SUMMARY_ROWS_LIMIT = 60;
const SUMMARY_RUNS_LIMIT = 6;
const UNIT_TEST_PATTERN = /\.test\.tsx?$/;
const GLOB_TOKENS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const changed = [...new Set(readFileSync(0, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean))];
  const areas = JSON.parse(readFileSync(join(REPO_DIR, AREAS_PATH), 'utf8'));
  const selection = selectCases(changed, areas, REPO_DIR);
  writeOutputs(selection);
}

export function selectCases(changed, areas, repoDir) {
  const specs = scanSpecs(repoDir);
  const context = {
    repoDir,
    specs,
    folders: new Set(specs.map((spec) => spec.split('/')[0])),
    watch: areas.watch.map(compileGlob),
    rules: compileRules(areas.rules),
    traced: areas.traced.map(compileGlob),
    sourceImporters: buildImporters(repoDir, 'src'),
    caseImporters: buildImporters(repoDir, CASES_DIR),
  };
  validateRuns(areas, context);

  const selection = { runsByPath: new Map(), unmapped: [], gaps: new Map(), cases: [] };
  const picked = new Set();
  const addRuns = (path, runs) => {
    selection.runsByPath.set(path, runs);
    runs.flatMap((run) => expandRun(run, context, areas.smoke)).forEach((spec) => picked.add(spec));
  };
  for (const path of changed) {
    if (!doesMatchAny(path, context.watch)) continue;
    let runs = findRuns(path, context, selection);
    if (!runs) {
      selection.unmapped.push(path);
      runs = [SMOKE];
    }
    addRuns(path, runs);
  }
  if (changed.length >= MAX_LISTED_FILES) addRuns(TRUNCATED_LIST_PATH, [SMOKE]);
  selection.cases = [...picked].sort();
  selection.scope = !selection.cases.length ? 'none' : selection.cases.length === specs.length ? 'all' : 'some';
  selection.isTestnet = selection.cases.some((spec) => readSpec(repoDir, spec).includes(TESTNET_FIXTURE));
  return selection;
}

function writeOutputs(selection) {
  const outputs = {
    scope: selection.scope,
    cases: selection.scope === 'some' ? selection.cases.map((spec) => `${spec}${SPEC_SUFFIX}`).join(' ') : '',
    testnet: String(selection.isTestnet),
  };
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join('');
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, lines);
  } else {
    process.stdout.write(lines);
  }
  const summary = formatSummary(selection);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  process.stderr.write(summary);
  selection.unmapped.forEach((path) => {
    process.stderr.write(`::warning::${path} is not in ${AREAS_PATH}, so it runs smoke\n`);
  });
}

export function formatSummary(selection) {
  const title = `### Affected web cases: ${selection.cases.length}\n\n`;
  if (!selection.runsByPath.size) return `${title}No watched paths changed.\n\n`;

  const rows = [...selection.runsByPath].map(([path, runs]) => `| \`${path}\` | ${describeRuns(runs)} |`);
  const lines = ['| Changed path | Runs |', '| --- | --- |', ...rows.slice(0, SUMMARY_ROWS_LIMIT)];
  if (rows.length > SUMMARY_ROWS_LIMIT) lines.push(`| … and ${rows.length - SUMMARY_ROWS_LIMIT} more | |`);
  let text = `${title}${lines.join('\n')}\n\n`;
  if (selection.gaps.size) {
    text += `No web cases cover ${[...selection.gaps.keys()].map((gap) => `**${gap}**`).join(', ')}.\n\n`;
  }
  if (selection.unmapped.length) {
    text += `> [!WARNING]\n> These paths are not in \`${AREAS_PATH}\`, so they run smoke:\n`
      + `${selection.unmapped.map((path) => `> - \`${path}\`\n`).join('')}\n`;
  }
  return text;
}

function findRuns(path, context, selection) {
  const caseId = getCaseId(path);
  if (caseId && context.specs.includes(caseId)) return [caseId];

  const rule = matchRule(path, context.rules);
  // A traced file's own rule wins unless it is the catch-all smoke rule
  if (doesMatchAny(path, context.traced) && (!rule || isSmokeRule(rule))) {
    return traceSource(path, context, selection);
  }
  if (rule) {
    if (rule.gap) addGap(selection, rule.gap, path);
    return rule.runs;
  }
  if (path.startsWith(`${CASES_DIR}/`)) {
    // A helper that no case or setup imports runs nothing
    return findDependentRuns(path, context);
  }
  return undefined;
}

// Follows the importers of a shared source file to the area rules that cover them, or smoke when it reaches an entry
// point, a smoke rule or too many areas
function traceSource(path, context, selection) {
  if (!existsSync(join(context.repoDir, path))) return [SMOKE];

  const runs = new Set();
  const gaps = new Set();
  const areas = new Set();
  const seen = new Set([path]);
  const queue = [path];
  while (queue.length) {
    const node = queue.pop();
    const importers = context.sourceImporters.get(node);
    if (!importers?.size) return [SMOKE];

    for (const importer of importers) {
      if (seen.has(importer)) continue;
      seen.add(importer);
      const rule = matchRule(importer, context.rules);
      if (doesMatchAny(importer, context.traced) && (!rule || isSmokeRule(rule))) {
        queue.push(importer);
        continue;
      }
      if (!rule || rule.runs.includes(SMOKE)) return [SMOKE];
      rule.runs.forEach((run) => runs.add(run));
      if (rule.gap) gaps.add(rule.gap);
      areas.add(rule);
      if (areas.size > MAX_TRACED_AREAS) return [SMOKE];
    }
  }
  gaps.forEach((gap) => addGap(selection, gap, path));
  return [...runs].sort();
}

// Collects the specs that import a helper, and the rules of the setups and config that import it
function findDependentRuns(path, context) {
  const dependents = new Set();
  const seen = new Set([path]);
  const queue = [path];
  while (queue.length) {
    for (const importer of context.caseImporters.get(queue.pop()) ?? []) {
      if (seen.has(importer)) continue;
      seen.add(importer);
      queue.push(importer);
      const caseId = getCaseId(importer);
      if (caseId && context.specs.includes(caseId)) {
        dependents.add(caseId);
      } else {
        matchRule(importer, context.rules)?.runs.forEach((run) => dependents.add(run));
      }
    }
  }
  return [...dependents].sort();
}

function expandRun(run, context, smoke) {
  if (run === SMOKE) return smoke;
  if (context.folders.has(run)) return context.specs.filter((spec) => spec.startsWith(`${run}/`));
  return [run];
}

function validateRuns(areas, context) {
  const named = [...areas.smoke, ...areas.rules.flatMap((rule) => rule.run)];
  const unknown = named.filter((run) => run !== SMOKE && !context.folders.has(run) && !context.specs.includes(run));
  if (unknown.length) {
    throw new Error(`${AREAS_PATH} names cases or folders that do not exist: ${[...new Set(unknown)].join(', ')}`);
  }
}

function scanSpecs(repoDir) {
  return listFiles(repoDir, CASES_DIR)
    .map(getCaseId)
    .filter((caseId) => caseId && !UNRUN_FOLDERS.has(caseId.split('/')[0]))
    .sort();
}

// Maps each file to the files that import it, following the relative imports of the files under `root`
function buildImporters(repoDir, root) {
  const importers = new Map();
  for (const path of listFiles(repoDir, root)) {
    if (!SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)) || UNIT_TEST_PATTERN.test(path)) continue;

    const text = readFileSync(join(repoDir, path), 'utf8');
    for (const match of text.matchAll(IMPORT_PATTERN)) {
      const target = resolveImport(repoDir, normalize(join(dirname(path), match[1] ?? match[2])));
      if (!target) continue;
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(path);
    }
  }
  return importers;
}

function resolveImport(repoDir, target) {
  const suffix = RESOLVE_SUFFIXES.find((candidate) => isFile(join(repoDir, `${target}${candidate}`)));
  return suffix === undefined ? undefined : `${target}${suffix}`;
}

function listFiles(repoDir, root) {
  const files = [];
  const walk = (directory) => {
    for (const entry of readdirSync(join(repoDir, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(path);
      } else {
        files.push(path);
      }
    }
  };
  walk(root);
  return files;
}

function isFile(path) {
  return existsSync(path) && statSync(path).isFile();
}

function readSpec(repoDir, caseId) {
  return readFileSync(join(repoDir, CASES_DIR, `${caseId}${SPEC_SUFFIX}`), 'utf8');
}

function getCaseId(path) {
  if (!path.startsWith(`${CASES_DIR}/`) || !path.endsWith(SPEC_SUFFIX)) return undefined;
  return relative(CASES_DIR, path).slice(0, -SPEC_SUFFIX.length);
}

function addGap(selection, gap, path) {
  if (!selection.gaps.has(gap)) selection.gaps.set(gap, []);
  selection.gaps.get(gap).push(path);
}

function describeRuns(runs) {
  if (!runs.length) return 'no cases';
  if (runs.length > SUMMARY_RUNS_LIMIT) return `${runs.length} cases or folders`;
  return runs.map((run) => `\`${run}\``).join(', ');
}

function compileRules(rules) {
  return rules.map((rule) => ({ patterns: rule.paths.map(compileGlob), runs: rule.run, gap: rule.gap }));
}

function isSmokeRule(rule) {
  return rule.runs.length === 1 && rule.runs[0] === SMOKE;
}

function matchRule(path, rules) {
  return rules.find((rule) => doesMatchAny(path, rule.patterns));
}

function doesMatchAny(path, patterns) {
  return patterns.some((pattern) => pattern.test(path));
}

function compileGlob(glob) {
  const source = glob.split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => GLOB_TOKENS[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
    .join('');
  return new RegExp(`^${source}$`);
}
