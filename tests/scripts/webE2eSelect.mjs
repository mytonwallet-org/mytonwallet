import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Picks the Web E2E cases that a pull request's changed files reach, by `tests/playwright/web/areas.json`, the way
// `tests/maestro/scripts/select_cases.py` does for the mobile cases.
//
//   git diff --name-only origin/master... | node tests/scripts/webE2eSelect.mjs
//
// With `E2E_PR_FILES` naming a file of the pull request's files as GitHub's `pulls/N/files` lists them (a JSON array or
// one object per line), a source file whose diff only sets test ids runs just the cases that name those ids, and a
// change to the English strings runs the cases that look for the old or new texts or name the keys. A diff of a shared
// case helper runs just the cases that use the top-level names it changes, through the helpers between them.
//
// Writes `scope` (`none`, `some` or `all`), `cases` (the spec files to pass to Playwright when `scope` is `some`),
// `total` (the cases a full run takes), `testnet` (a picked case sends on testnet) and `broad_paths` to `$GITHUB_OUTPUT`,
// and a table to `$GITHUB_STEP_SUMMARY`.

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
const HELPER_EXTENSIONS = ['.ts', '.js', '.mjs'];
// The top-level statements of a helper, as ESLint lays them out at the start of a line
const DECLARATION_PATTERN = /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|class|const|let|var|type|interface|enum)\s+([\w$]+)/;
const DEFAULT_DECLARATION_PATTERN = /^export\s+default\s+(?:async\s+)?(?:abstract\s+)?(?:function\*?|class)\s+([\w$]+)/;
const BARE_IMPORT_PATTERN = /^import\s*(['"])([^'"]+)\1\s*;?$/;
const IMPORT_STATEMENT_PATTERN = /^import\s+(?:type\s+)?([\s\S]*?)\s*from\s*(['"])([^'"]+)\2\s*;?$/;
const REEXPORT_PATTERN = /^export\s+(?:type\s+)?(?:\*(?:\s+as\s+([\w$]+))?|\{([^}]*)\})\s*from\s*(['"])([^'"]+)\3\s*;?$/;
const EXPORT_LIST_PATTERN = /^export\s+(?:type\s+)?\{([^}]*)\}\s*;?$/;
// A top-level `const` set to a primitive literal cannot hold state that the cases of one worker share
const PRIMITIVE_INITIALIZER_PATTERN = /^[^=]*=\s*(?:-?[\d.][\w.]*|'[^'\\]*'|"[^"\\]*"|true|false|null|undefined)(?:\s+as\s+const)?\s*;?$/;
const DECLARATOR_START_PATTERN = /^\s*(?:[\w$]+\s*(?:[=:,;]|$)|[[{][^;]*?[\]}]\s*=(?![=>]))/;
const VARIABLE_PATTERN = /^(?:export\s+)?(?:const|let|var)\b/;
const NOT_BINDING_WORDS = new Set(['export', 'const', 'let', 'var', 'new', 'await', 'typeof', 'as', 'true', 'false', 'null']);
const COLLECTION_WRITE_METHODS = [
  'set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin',
];
const UNEVALUATED_KEYWORDS = ['function', 'function*', 'type', 'interface'];
const FUNCTION_INITIALIZER_PATTERN = /^[^=]*=\s*(?:async\s+)?(?:function\b|(?:\([^()]*\)|[\w$]+)\s*=>)/;
const IDENTIFIER_PATTERN = /^[\w$]+$/;
// The characters after which a `/` starts a regex rather than divides
const REGEXP_PRECEDING_PATTERN = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|case|typeof|in|of|void|yield|await))\s*$/;
const HUNK_HEADER_PATTERN = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.js', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js'];
// Type-only imports leave nothing in the bundle
const IMPORT_PATTERN = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]*)['"]|\b(?:import|require)\(\s*['"](\.[^'"]*)['"]\s*\)/gm;
const SUMMARY_ROWS_LIMIT = 60;
const SUMMARY_RUNS_LIMIT = 6;
const UNIT_TEST_PATTERN = /\.test\.tsx?$/;
const GLOB_TOKENS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
// The strings the app shows; the other locales translate the same keys, and the mobile apps take their own copy
const EN_STRINGS_PATH = 'src/i18n/en.yaml';
const STRING_KEY_PATTERN = /^(['"]?)(.+?)\1:(?:\s|$)/;
const PLURAL_FIELD_PATTERN = /^\s+(?:zero|one|two|few|many|other)Value:(?:\s|$)/;
// A changed line of a source file that sets a test id, and the ids it names, up to an interpolation
const TEST_ID_LINE_PATTERN = /\bdata-testid\b|\bgetTestId\(|\btestId\s*[=:]/;
const TEST_ID_NAME_PATTERN = /(?:\bdata-testid|\btestId)\s*[=:]\s*\{?\s*(['"`])([\w.-]*)|\bgetTestId\(\s*(['"`])([\w.-]*)/g;
// An id attribute, prop or object field with its value, so a line that gains one compares equal to the line it replaced
const TEST_ID_ATTRIBUTE_PATTERN = new RegExp(
  '\\s*\\b(?:data-testid|testId)\\s*[=:]\\s*(?:\\{(?:[^{}]|\\{[^{}]*\\})*\\}|getTestId\\((?:[^()]|\\([^()]*\\))*\\)|\'[^\']*\'|"[^"]*"|`[^`]*`),?'
  + '|\\bgetTestId\\((?:[^()]|\\([^()]*\\))*\\)',
  'g',
);
// Blank lines, line comments and the import of the id helper itself; any other import may run code of its own
const NEUTRAL_LINE_PATTERN = new RegExp(`^\\s*(?:${[
  '',
  '\\/\\/.*',
  "import\\s+getTestId\\s+from\\s+'(?:\\.\\.?\\/)+(?:util\\/)?getTestId';?",
].join('|')})$`);
const MIN_TEST_ID_LENGTH = 3;
// A shorter part of a string, such as `Send`, shows in too many cases to tell them apart
const MIN_STRING_LENGTH = 5;
const PLACEHOLDER_PATTERN = /%[\w-]+%/g;
// A placeholder of a shown text, as a case fills it with a value of its own
const PLACEHOLDER_FILL = '([^\\n]{1,40}?)';
// A regular expression literal of a case; the characters before it keep a division from reading as one
const REGEXP_LITERAL_PATTERN = new RegExp(
  '(?<=(?:^|[(,=:[!&|?{};+\\-*%<>~^]|\\b(?:return|case|typeof|in|of|void|yield|await))\\s*)'
  + '\\/(?![*/])((?:[^/\\\\\\n[]|\\\\.|\\[(?:[^\\]\\\\\\n]|\\\\.)*\\])+)\\/([dgimsuvy]*)',
  'gm',
);
// A case regular expression without a word this long, such as `/^\d+$/`, matches too many strings to tell cases apart
const REGEXP_WORD_PATTERN = new RegExp(`\\p{L}{${MIN_STRING_LENGTH},}`, 'u');
// A quoted literal that Playwright finds inside a longer text, ignoring case: the text of `toContainText`, `getByText`
// and the like, a `name` or `hasText` option, a `:has-text()` selector, or an unquoted `text=` selector, alone or after
// `>>`, as a quoted one matches the whole text; the exact text of `toHaveText` is a part of itself
const SUBSTRING_LITERAL_PATTERN = new RegExp(
  '(?:\\b(?:toContainText|toHaveText|getByText|getByLabel|getByPlaceholder|getByTitle|getByAltText)\\(\\s*'
  + '|\\b(?:name|hasText|hasNotText)\\s*:\\s*|:has-text\\()'
  + '([\'"`])((?:(?!\\1)[^\\\\\\n$]|\\\\.|\\$(?!\\{))*)\\1'
  + '|([\'"`])(?:(?:(?!\\3)[^\\\\\\n])*?>>\\s*)?text=(?![\'"])((?:(?!\\3)[^\\\\\\n$]|\\\\.|\\$(?!\\{))*)\\3',
  'g',
);
// A literal of more than one word; a one-word literal, such as a `'Continue'` button, is a part of too many texts to
// tell cases apart
const MULTI_WORD_PATTERN = /\S\s+\S/;
// Playwright collapses the whitespace of a text before it looks for a part of it
const WHITESPACE_PATTERN = /\s+/g;
// A version bump changes only these lines of `package.json` and `package-lock.json`, and no case reads the version
const PACKAGE_FILES = ['package.json', 'package-lock.json'];
const VERSION_LINE_PATTERN = /^\s*"version":\s*"[^"]*",?\s*$/;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const changed = [...new Set(readFileSync(0, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean))];
  const areas = JSON.parse(readFileSync(join(REPO_DIR, AREAS_PATH), 'utf8'));
  const selection = selectCases(changed, areas, REPO_DIR, loadPatches(process.env.E2E_PR_FILES));
  writeOutputs(selection);
}

// Reads the diff of each file from GitHub's `pulls/N/files` list; GitHub leaves it out of a large or binary file
export function loadPatches(path) {
  if (!path || !existsSync(path)) return undefined;
  const text = readFileSync(path, 'utf8').trim();
  if (!text) return new Map();
  const entries = text.startsWith('[') ? JSON.parse(text) : text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  // A renamed file's diff shows only its content changes, not that its path is new
  return new Map(entries.map((entry) => [
    entry.filename, isWholePatch(entry) && !entry.previous_filename ? entry.patch : undefined,
  ]));
}

// GitHub cuts the diff of a large file short without saying so, and only its `changes` count shows that
function isWholePatch({ patch, changes }) {
  return typeof patch === 'string' && patch.split('\n').filter((line) => /^[+-]/.test(line)).length === changes;
}

export function selectCases(changed, areas, repoDir, patches = new Map()) {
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
    patches,
    texts: new Map(),
  };
  validateRuns(areas, context);

  const selection = {
    runsByPath: new Map(),
    unmapped: [],
    gaps: new Map(),
    cases: [],
    testIdPaths: new Map(),
    stringKeys: new Map(),
    commentPaths: [],
    helperNames: new Map(),
  };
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
  selection.total = specs.length;
  selection.scope = !selection.cases.length ? 'none' : selection.cases.length === specs.length ? 'all' : 'some';
  selection.isTestnet = selection.cases.some((spec) => readSpec(repoDir, spec).includes(TESTNET_FIXTURE));
  return selection;
}

function writeOutputs(selection) {
  const outputs = {
    scope: selection.scope,
    cases: selection.scope === 'some' ? selection.cases.map((spec) => `${spec}${SPEC_SUFFIX}`).join(' ') : '',
    total: String(selection.total),
    testnet: String(selection.isTestnet),
    // The paths that run smoke, as they may reach any case, see `tests/scripts/e2eSkip.mjs`
    broad_paths: JSON.stringify(listBroadPaths(selection)),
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

export function listBroadPaths(selection) {
  return [...selection.runsByPath].filter(([, runs]) => runs.includes(SMOKE)).map(([path]) => path);
}

export function formatSummary(selection) {
  const title = `### Affected web cases: ${selection.cases.length}\n\n`;
  if (!selection.runsByPath.size) return `${title}No watched paths changed.\n\n`;

  const rows = [...selection.runsByPath].map(([path, runs]) => `| \`${path}\` | ${describeRuns(runs)} |`);
  const lines = ['| Changed path | Runs |', '| --- | --- |', ...rows.slice(0, SUMMARY_ROWS_LIMIT)];
  if (rows.length > SUMMARY_ROWS_LIMIT) lines.push(`| … and ${rows.length - SUMMARY_ROWS_LIMIT} more | |`);
  let text = `${title}${lines.join('\n')}\n\n`;
  for (const [path, names] of selection.testIdPaths) {
    text += `Only test ids changed in \`${path}\`, so it runs the cases that name ${names.map((name) => `\`${name}\``).join(', ')}.\n\n`;
  }
  for (const [path, names] of selection.helperNames) {
    text += `\`${path}\` changes ${names.map((name) => `\`${name}\``).slice(0, SUMMARY_ROWS_LIMIT).join(', ')}, `
      + 'so it runs the cases that use them.\n\n';
  }
  for (const path of selection.commentPaths) {
    text += `Only comments changed in \`${path}\`, so it runs no cases.\n\n`;
  }
  for (const [path, { keys, runs }] of selection.stringKeys) {
    text += `\`${path}\` changes the strings of ${keys.map((key) => `\`${key}\``).slice(0, SUMMARY_ROWS_LIMIT).join(', ')}, `
      + `so it runs the ${runs.length} cases that look for their old or new text or name the keys.\n\n`;
  }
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
  if (isCommentOnlyCaseFile(path, context.patches.get(path))) {
    selection.commentPaths.push(path);
    return [];
  }
  const caseId = getCaseId(path);
  if (caseId && context.specs.includes(caseId)) return [caseId];

  if (PACKAGE_FILES.includes(path) && isVersionBump(context.patches.get(path))) return [];
  const testIds = findTestIdChange(path, context);
  const testIdUsers = testIds && findTestIdUsers(testIds, context);
  // No case that names them may mean a selector this cannot read, so the file's own rule runs
  if (testIdUsers?.length) {
    selection.testIdPaths.set(path, testIds);
    return testIdUsers;
  }
  if (path === EN_STRINGS_PATH) {
    const strings = findChangedStrings(context.patches.get(path));
    if (strings) return findStringUsers(path, strings, context, selection);
  }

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
    return findHelperUserRuns(path, context, selection) ?? findDependentRuns(path, context);
  }
  return undefined;
}

function isVersionBump(patch) {
  const changed = (patch ?? '').split('\n')
    .filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---)/.test(line))
    .map((line) => line.slice(1));
  return changed.length > 0 && changed.every((line) => VERSION_LINE_PATTERN.test(line));
}

function isCommentOnlyCaseFile(path, patch) {
  if (!path.startsWith(`${CASES_DIR}/`) || !SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))) return false;
  if (!patch) return false;

  let isInComment;
  let changedCount = 0;
  // Code that a comment opens or closes on one side only is commented out or back in
  const isSameOnBothSides = () => !isInComment || isInComment['+'] === isInComment['-'];
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) {
      if (!isSameOnBothSides()) return false;
      isInComment = { '+': false, '-': false };
      continue;
    }
    if (line.startsWith('\\') || !isInComment) continue;
    const body = line.slice(1);
    if (!/^[+-]/.test(line)) {
      if (!isSameOnBothSides()) return false;
      isBlockCommentLine(body, isInComment, '+');
      isBlockCommentLine(body, isInComment, '-');
      continue;
    }
    changedCount++;
    const text = body.trim();
    if (!isBlockCommentLine(body, isInComment, line[0]) && text && !text.startsWith('//')) return false;
  }
  return changedCount > 0 && isSameOnBothSides();
}

// Names the test ids of a source file whose diff only sets test ids, or returns undefined for any other diff
function findTestIdChange(path, context) {
  if (!path.startsWith('src/') || !SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))) return undefined;
  const patch = context.patches.get(path);
  if (!patch) return undefined;

  const names = new Set();
  // What is left of the changed lines without their ids must be the same, line by line, in each hunk
  const hunks = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@') || !hunks.length) {
      hunks.push({ '+': [], '-': [], isInComment: { '+': false, '-': false } });
    }
    if (line.startsWith('@@') || line.startsWith('\\')) continue;
    const hunk = hunks.at(-1);
    const body = line.slice(1);
    const isComment = (/^[+-]/.test(line) ? [line[0]] : ['+', '-'])
      .map((side) => isBlockCommentLine(body, hunk.isInComment, side))
      .every(Boolean);
    if (!/^[+-]/.test(line)) continue;
    if (TEST_ID_LINE_PATTERN.test(body)) {
      for (const match of body.matchAll(TEST_ID_NAME_PATTERN)) {
        const name = match[2] ?? match[4];
        const isPrefix = body.startsWith('${', match.index + match[0].length);
        if (name.length >= MIN_TEST_ID_LENGTH) names.add(isPrefix ? `${name}*` : name);
      }
    }
    const left = body.replace(TEST_ID_ATTRIBUTE_PATTERN, '').replace(/\s+/g, ' ').trim();
    if (!isComment && !NEUTRAL_LINE_PATTERN.test(left)) hunk[line[0]].push(left);
  }
  if (hunks.some((hunk) => hunk['+'].join('\n') !== hunk['-'].join('\n'))) return undefined;
  return names.size ? [...names].sort() : undefined;
}

// Tells a line inside a block comment from code that starts with `*`, following each side of the hunk; a hunk that
// starts inside a comment shows no opening, so its lines count as code
function isBlockCommentLine(body, isInComment, side) {
  const text = body.trim();
  const isOpening = !isInComment[side] && text.startsWith('/*');
  if (!isInComment[side] && !isOpening) return false;
  const end = text.indexOf('*/', isOpening ? 2 : 0);
  isInComment[side] = end < 0;
  return end < 0 || end + 2 === text.length;
}

// Collects the specs that name one of the ids, themselves or through a helper they import
function findTestIdUsers(names, context) {
  const patterns = names.map((name) => {
    // A case pattern writes the dots of an id escaped, as `token\\.row\\.` in a string or `token\.row\.` in a
    // regex
    const id = escapeRegExp(name.replace(/\*$/, '')).replaceAll('\\.', '\\\\*\\.');
    // An id that ends where an interpolation starts matches the ids it begins
    return new RegExp(`(?<![\\w-])${id}${name.endsWith('*') ? '' : '(?![\\w-])'}`);
  });
  return findCaseTextUsers((text) => patterns.some((pattern) => pattern.test(text)), context);
}

function findCaseTextUsers(isUser, context) {
  context.caseTexts ??= new Map(listFiles(context.repoDir, CASES_DIR)
    .filter((path) => SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)))
    .map((path) => [path, readFileSync(join(context.repoDir, path), 'utf8')]));
  const runs = new Set();
  for (const [path, text] of context.caseTexts) {
    if (!isUser(text, path)) continue;
    const caseId = getCaseId(path);
    if (caseId && context.specs.includes(caseId)) {
      runs.add(caseId);
    } else {
      findDependentRuns(path, context).forEach((run) => runs.add(run));
    }
  }
  return [...runs].sort();
}

// Names the keys whose strings a diff of `src/i18n/en.yaml` changes and the old and new texts, or returns undefined
// when a changed line has no key of its own and its hunk shows none above it
export function findChangedStrings(patch) {
  if (!patch) return undefined;
  const keys = new Set();
  const texts = new Set();
  const labels = new Set();
  const starts = new Set();
  const ends = new Set();
  const values = new Set();
  let key;
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) {
      key = undefined;
      continue;
    }
    if (line.startsWith('\\')) continue;
    const body = line.slice(1);
    const match = /^[\s#]/.test(body) || !body ? undefined : body.match(STRING_KEY_PATTERN);
    if (match) key = match[2];
    if (!line.startsWith('+') && !line.startsWith('-')) continue;
    if (!body.trim()) continue;
    if (!key) return undefined;
    keys.add(key);
    const field = body.match(PLURAL_FIELD_PATTERN)?.[0];
    const value = (match ? body.slice(match[0].length) : body.slice(field?.length ?? 0)).trim().replace(/^[|>][-+]?$/, '').replace(/^(['"])(.*)\1$/, '$2');
    if (value) values.add(value);
    // The parts between placeholders and markup, as a case looks for the text the app shows
    const pieces = value.split(/%[\w-]+%|\*\*|\\n|<[^>]*>/).map((part) => part.trim());
    const parts = pieces.filter(Boolean);
    parts.filter((part) => part.length >= MIN_STRING_LENGTH).forEach((part) => texts.add(part));
    // A short label, such as `Send`, is found only as a whole quoted string or at an end of a regex, and a short piece
    // at an end of a longer text, such as `Fee` in `Fee %fee%`, only at that end of a regex
    // A line inside a multi-line value has no end of the text
    if (!match && !field) continue;
    if (pieces.length === 1) {
      if (value.length < MIN_STRING_LENGTH) labels.add(value);
    } else {
      const shownPieces = value.replace(/\*\*|<[^>]*>/g, '').split(PLACEHOLDER_PATTERN).map((piece) => piece.trim());
      const isShortWord = (piece) => piece.length < MIN_STRING_LENGTH && /\w/.test(piece);
      if (isShortWord(shownPieces[0])) starts.add(shownPieces[0]);
      if (isShortWord(shownPieces.at(-1))) ends.add(shownPieces.at(-1));
    }
  }
  return {
    keys: [...keys].sort(),
    texts: [...texts].sort(),
    labels: [...labels].sort(),
    starts: [...starts].sort(),
    ends: [...ends].sort(),
    values: [...values].sort(),
  };
}

// A string change shows only as other text, so it reaches the cases that look for the old or new text or name the key
function findStringUsers(path, { keys, texts, labels, starts, ends, values }, context, selection) {
  // A case looks for a text as a whole string, inside a regular expression, or by a part of it that Playwright finds
  // inside the text; a common word inside some longer string of a case is no sign it reads this one. Source writes an
  // apostrophe in single quotes as `\'`
  const patterns = [...keys, ...texts].map((text) => {
    const quoted = escapeRegExp(text).replaceAll("'", "\\\\?'");
    // `\b` needs a word character beside it
    const inRegExp = escapeInRegExp(text);
    const start = /^\w/.test(text) ? '\\b' : '';
    const end = /\w$/.test(text) ? '\\b' : '';
    return new RegExp(`['"\`]${quoted}['"\`]|/[^/\\n]*${start}${inRegExp}${end}[^/\\n]*/[dgimsuy]*`);
  });
  // A regex that starts or ends with a short text, as `/^Send /` does, may also match a longer string, which only
  // runs more
  for (const label of labels) {
    patterns.push(new RegExp(`['"\`]${escapeRegExp(label).replaceAll("'", "\\\\?'")}['"\`]`));
  }
  for (const start of [...labels, ...starts]) {
    patterns.push(new RegExp(`/\\^${escapeInRegExp(start)}${/\w$/.test(start) ? '\\b' : ''}[^/\\n]*/[dgimsuy]*`));
  }
  for (const end of [...labels, ...ends]) {
    patterns.push(new RegExp(`/[^/\\n]*${/^\w/.test(end) ? '\\b' : ''}${escapeInRegExp(end)}\\$/[dgimsuy]*`));
  }
  // A case regex can match a part of the text, as `/Words don.t match/` does, or the shown text with its placeholders
  // filled in, by `1` or by a value the regex names itself, as `/must contain 4 digits/` does
  const shown = values.map((value) => normalizeWhitespace(value.replace(/\*\*|<[^>]*>/g, '').replaceAll('\\n', ' ')));
  const filled = shown.filter((value) => value.match(PLACEHOLDER_PATTERN));
  const samples = [...texts, ...shown.map((value) => value.replace(PLACEHOLDER_PATTERN, '1'))];
  const lowerSamples = samples.map((sample) => normalizeWhitespace(sample).toLowerCase());
  const shownPatterns = filled.flatMap((value) => buildShownPatterns(value.toLowerCase()));
  function isRegExpUser(text, casePath) {
    return readRegExps(text, casePath, context).some((regExp) => samples.some((sample) => regExp.test(sample))
      || [...new Set(regExp.source.match(/\w+/g))].some((word) => filled
        .some((value) => isFilledMatch(regExp, value, word))));
  }
  function isLiteralUser(text, casePath) {
    return readLiterals(text, casePath, context)
      .some((literal) => lowerSamples.some((sample) => sample.includes(literal))
        || shownPatterns.some((pattern) => isShownPart(literal, pattern)));
  }
  const runs = findCaseTextUsers(
    (text, casePath) => patterns.some((pattern) => pattern.test(text))
      || isRegExpUser(text, casePath)
      || isLiteralUser(text, casePath),
    context,
  );
  selection.stringKeys.set(path, { keys, runs });
  return runs;
}

// A regex may escape punctuation
function escapeInRegExp(text) {
  return [...text].map((char) => (/[\w\s]/.test(char) ? escapeRegExp(char) : `\\\\?${escapeRegExp(char)}`)).join('');
}

// Patterns of the parts of a shown text that span its placeholders, each filled by any short text: a part starts with
// the end of one fixed piece of the text and stops with the start of a later one, as a part that starts or stops inside
// a placeholder could be any text around a fixed piece
function buildShownPatterns(value) {
  const pieces = value.split(PLACEHOLDER_PATTERN);
  const patterns = [];
  for (let first = 0; first < pieces.length - 1; first++) {
    for (let last = first + 1; last < pieces.length; last++) {
      const end = [...pieces[first]]
        .reduce((pattern, char) => `(?:${pattern}${escapeRegExp(char)})?`, '').slice(0, -1);
      const start = [...pieces[last]]
        .reduceRight((pattern, char) => `(?:${escapeRegExp(char)}${pattern})?`, '').slice(0, -1);
      const middle = pieces.slice(first + 1, last).map((piece) => `${PLACEHOLDER_FILL}${escapeRegExp(piece)}`).join('');
      patterns.push(new RegExp(`^${end}${middle}${PLACEHOLDER_FILL}${start}$`));
    }
  }
  return patterns;
}

// A part that is mostly placeholder text, such as any short literal for `%amount%`, is no sign a case reads this string
function isShownPart(literal, pattern) {
  const match = literal.match(pattern);
  if (!match) return false;
  const fillLength = match.slice(1).reduce((length, fill) => length + (fill?.length ?? 0), 0);
  return literal.length - fillLength >= MIN_STRING_LENGTH;
}

// A regex that matches little more than the word it fills in, as `/Continue/` does, is no sign a case reads this string
function isFilledMatch(regExp, value, word) {
  const fills = [];
  let shift = 0;
  const sample = value.replace(PLACEHOLDER_PATTERN, (placeholder, index) => {
    fills.push([index + shift, index + shift + word.length]);
    shift += word.length - placeholder.length;
    return word;
  });
  const match = regExp.exec(sample);
  if (!match) return false;
  const end = match.index + match[0].length;
  const fillLength = fills
    .reduce((length, [start, stop]) => length + Math.max(0, Math.min(end, stop) - Math.max(match.index, start)), 0);
  return match[0].length - fillLength >= MIN_STRING_LENGTH;
}

function readRegExps(text, path, context) {
  context.caseRegExps ??= new Map();
  if (!context.caseRegExps.has(path)) {
    const regExps = [];
    for (const [, source, flags] of text.matchAll(REGEXP_LITERAL_PATTERN)) {
      if (!REGEXP_WORD_PATTERN.test(source)) continue;
      try {
        regExps.push(new RegExp(source, flags.replace(/[gy]/g, '')));
      } catch {
        // Not a regex, such as a path between two divisions
      }
    }
    context.caseRegExps.set(path, regExps);
  }
  return context.caseRegExps.get(path);
}

function readLiterals(text, path, context) {
  context.caseLiterals ??= new Map();
  if (!context.caseLiterals.has(path)) {
    const literals = [...text.matchAll(SUBSTRING_LITERAL_PATTERN)]
      .map(([, , body, , textBody]) => normalizeWhitespace((body ?? textBody).replace(/\\(.)/g, '$1')).toLowerCase())
      .filter((literal) => MULTI_WORD_PATTERN.test(literal) && REGEXP_WORD_PATTERN.test(literal));
    context.caseLiterals.set(path, literals);
  }
  return context.caseLiterals.get(path);
}

function normalizeWhitespace(text) {
  return text.replace(WHITESPACE_PATTERN, ' ').trim();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

// Follows the top-level names a helper's diff changes to the cases that use them, or returns undefined when the diff
// or a file on the way cannot be read that closely
function findHelperUserRuns(path, context, selection) {
  const patch = context.patches.get(path);
  if (!patch || !HELPER_EXTENSIONS.some((extension) => path.endsWith(extension))) return undefined;
  if (!isFile(join(context.repoDir, path))) return undefined;

  const text = readText(path, context);
  // The Plan job checks out the merge commit, whose file may differ from the diff's new side
  const oldText = rebuildOldText(text, patch.replaceAll('\r', ''));
  const statements = oldText === undefined ? undefined : readStatements(text);
  const oldStatements = statements && readStatements(oldText);
  if (!oldStatements) return undefined;
  const changes = findChangedNames(oldStatements, statements);
  if (!changes || !spreadChanges(statements, changes.locals)) return undefined;

  // A name the diff deletes or stops exporting still reaches the importers that bind it
  const exported = new Set([...listChangedExports(statements, changes), ...listChangedExports(oldStatements, changes)]);
  const runs = new Set();
  const doneNames = new Map();
  const queue = [[path, exported]];
  while (queue.length) {
    const [file, names] = queue.pop();
    if (!doneNames.has(file)) doneNames.set(file, new Set());
    const done = doneNames.get(file);
    const fresh = new Set([...names].filter((name) => !done.has(name)));
    if (!fresh.size) continue;
    fresh.forEach((name) => done.add(name));

    for (const importer of context.caseImporters.get(file) ?? []) {
      const importerText = readText(importer, context);
      const importerStatements = readStatements(importerText);
      const bound = importerStatements && bindNames(importerText, importerStatements, importer, file, fresh, context);
      if (!bound) return undefined;
      if (!bound.locals.size && !bound.exports.size) continue;

      const caseId = getCaseId(importer);
      const isCase = caseId && context.specs.includes(caseId);
      const rule = !isCase && matchRule(importer, context.rules);
      if (isCase) {
        runs.add(caseId);
      } else if (rule) {
        rule.runs.forEach((run) => runs.add(run));
      }
      // A case runs whole and a file with a rule runs its rule, but any of their exports may pass the change on
      const isTraced = spreadChanges(importerStatements, bound.locals);
      if (!isTraced && !isCase && !rule) return undefined;
      const next = isTraced ? listChangedExports(importerStatements, bound) : listExports(importerStatements);
      if (next.size) queue.push([importer, next]);
    }
  }
  selection.helperNames.set(path, [...exported].sort());
  return [...runs].sort();
}

function readText(path, context) {
  if (!context.texts.has(path)) {
    context.texts.set(path, readFileSync(join(context.repoDir, path), 'utf8').replaceAll('\r\n', '\n'));
  }
  return context.texts.get(path);
}

// Undoes a whole diff on the file's text, or returns undefined when its new side is not the file
function rebuildOldText(text, patch) {
  const lines = text.split('\n');
  const oldLines = [];
  let next = 0;
  for (const line of patch.split('\n')) {
    const header = line.match(HUNK_HEADER_PATTERN);
    if (header) {
      // A hunk that only deletes names the line before it
      const start = header[2] === '0' ? Number(header[1]) : Number(header[1]) - 1;
      if (start < next) return undefined;
      oldLines.push(...lines.slice(next, start));
      next = start;
      continue;
    }
    if (!line || line.startsWith('\\')) continue;
    const body = line.slice(1);
    if (line[0] === '-') {
      oldLines.push(body);
      continue;
    }
    if (lines[next] !== body) return undefined;
    if (line[0] === ' ') oldLines.push(body);
    next++;
  }
  return [...oldLines, ...lines.slice(next)].join('\n');
}

// Names the top-level locals and exports whose statements differ between the two sides, or returns undefined when a
// statement without a name differs
function findChangedNames(oldStatements, statements) {
  const locals = new Set();
  const exports = new Set();
  // A package the helper starts or stops loading may fail to load or change every case that loads the helper
  const packageSources = [oldStatements, statements].map(listPackageSources);
  if (packageSources[0] !== packageSources[1]) return undefined;
  const codesByName = [oldStatements, statements].map(groupNamedCodes);
  for (const name of new Set([...codesByName[0].keys(), ...codesByName[1].keys()])) {
    if (codesByName[0].get(name) !== codesByName[1].get(name)) locals.add(name);
  }
  for (const kind of ['exportList', 'reexport', 'bareImport', 'other']) {
    const sides = [oldStatements, statements].map((list) => list.filter((statement) => statement.kind === kind));
    if (sides[0].map(({ code }) => code).sort().join('\0') === sides[1].map(({ code }) => code).sort().join('\0')) continue;
    if (kind === 'bareImport' || kind === 'other') return undefined;
    for (const statement of sides.flat()) {
      if (statement.entries.some(({ imported }) => imported === '*') && kind === 'reexport') return undefined;
      statement.entries.forEach(({ local, exported }) => {
        if (kind === 'exportList') locals.add(local);
        exports.add(exported);
      });
    }
  }
  return { locals, exports };
}

function listPackageSources(statements) {
  const sources = statements.map(({ source }) => source).filter((source) => source && !source.startsWith('.'));
  return [...new Set(sources)].sort().join('\0');
}

function groupNamedCodes(statements) {
  const codesByName = new Map();
  for (const statement of statements) {
    if (statement.kind !== 'declaration' && statement.kind !== 'import') continue;
    for (const name of statement.names) codesByName.set(name, `${codesByName.get(name) ?? ''}\0${statement.code}`);
  }
  return codesByName;
}

// Marks the declarations that use a changed local, and the module state a changed declaration reaches, as changed;
// returns false when a statement without a name uses one, or code that runs as the module loads calls one
function spreadChanges(statements, locals) {
  const declarations = statements.filter(({ kind }) => kind === 'declaration');
  const states = statements.filter(({ isModuleState }) => isModuleState);
  let isGrowing = locals.size > 0;
  while (isGrowing) {
    isGrowing = false;
    const pattern = buildNamesPattern(locals);
    for (const declaration of declarations) {
      if (declaration.names.some((name) => locals.has(name)) || !pattern.test(declaration.code)) continue;
      declaration.names.forEach((name) => locals.add(name));
      isGrowing = true;
    }
    // A changed declaration may write the state through the unchanged local functions it calls
    const reached = findReachedStatements([...declarations, ...states], locals);
    for (const state of states) {
      const [name] = state.names;
      if (locals.has(name)) continue;
      // A state with methods may change itself when any of them is called
      const usePattern = state.code.includes('this.') ? buildNamesPattern(state.names) : undefined;
      const writePatterns = state.names.map(buildWritePattern);
      const isWritten = reached.some((statement) => statement !== state
        && (usePattern?.test(statement.code) || writePatterns.some((pattern) => pattern.test(statement.code))));
      if (!isWritten) continue;
      if (state.kind === 'other') return false;
      locals.add(name);
      isGrowing = true;
    }
  }
  const pattern = buildNamesPattern(locals);
  if (!pattern) return true;
  const doesCallChange = (declaration) => declaration.isEvaluated
    && buildCallsPattern([...locals].filter((name) => !declaration.names.includes(name)))?.test(declaration.code);
  return !statements.some(({ kind, code }) => kind === 'other' && pattern.test(code))
    && !declarations.some(doesCallChange);
}

// Lists the changed declarations and those they use, directly or through the declarations they use in turn
function findReachedStatements(statements, locals) {
  const reached = statements.filter(({ names }) => names.some((name) => locals.has(name)));
  const queue = [...reached];
  while (queue.length) {
    const { code } = queue.pop();
    for (const statement of statements) {
      if (reached.includes(statement) || !buildNamesPattern(statement.names)?.test(code)) continue;
      reached.push(statement);
      queue.push(statement);
    }
  }
  return reached;
}

// Matches an assignment to the name, a member or an element of it, a call of a method that changes it in place, or a
// place where it escapes to code that may change it: an argument, an alias or a destructuring target
function buildWritePattern(name) {
  const word = `(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])`;
  const target = `${word}(?:\\s*(?:\\[[^\\]]*\\]|\\??\\.[\\w$]+|!|\\([^()]*\\)))*`;
  return new RegExp(`${target}\\s*(?:[-+*/%&|^]|\\?\\?|\\|\\||&&)?=(?![=>])|${target}\\s*(?:\\+\\+|--)`
    + `|${target}\\??\\.(?:${COLLECTION_WRITE_METHODS.join('|')})\\(|\\bdelete\\s+${target}`
    + `|[(,]\\s*${word}\\s*[,)]|=\\s*${word}\\s*[;,)\\n]|\\bfor\\s*\\(\\s*${word}\\s+(?:of|in)\\b`
    + `|[[{,]\\s*${word}\\s*[,\\]}][^;]*?[\\]}]\\s*=(?![=>])`);
}

function listExports(statements) {
  return new Set(statements
    .filter(({ kind }) => kind === 'declaration' || kind === 'exportList')
    .flatMap(({ entries }) => entries.map(({ exported }) => exported)));
}

function listChangedExports(statements, changes) {
  const exported = new Set(changes.exports);
  for (const statement of statements) {
    if (statement.kind === 'declaration' || statement.kind === 'exportList') {
      statement.entries.forEach(({ local, exported: name }) => {
        if (changes.locals.has(local)) exported.add(name);
      });
    }
  }
  return exported;
}

// Finds the importer's locals bound to the changed exports of a file, and the names it passes them on as, or returns
// undefined when it reaches the file other than through a static import or re-export
function bindNames(text, statements, importer, file, names, context) {
  const resolve = (source) => resolveImport(context.repoDir, normalize(join(dirname(importer), source)));
  if ([...text.matchAll(IMPORT_PATTERN)].some((match) => match[2] && resolve(match[2]) === file)) return undefined;

  const locals = new Set();
  const exports = new Set();
  let isLinked = false;
  for (const statement of statements) {
    if (!['import', 'bareImport', 'reexport'].includes(statement.kind)) continue;
    if (resolve(statement.source) !== file) continue;
    isLinked = true;
    for (const { imported, local, exported } of statement.entries) {
      if (imported !== '*' && !names.has(imported)) continue;
      if (statement.kind === 'import') {
        locals.add(local);
      } else if (imported === '*' && exported === '*') {
        names.forEach((name) => exports.add(name));
      } else {
        exports.add(exported);
      }
    }
  }
  return isLinked ? { locals, exports } : undefined;
}

function buildCallsPattern(names) {
  const words = [...names].filter((name) => IDENTIFIER_PATTERN.test(name) && name !== 'default').map(escapeRegExp);
  if (!words.length) return undefined;
  const alternatives = words.join('|');
  return new RegExp(`(?<![\\w$])(?:${alternatives})\\s*[(.\`]|\\bnew\\s+(?:${alternatives})(?![\\w$])`);
}

function buildNamesPattern(names) {
  const words = [...names].filter((name) => IDENTIFIER_PATTERN.test(name) && name !== 'default');
  if (!words.length) return undefined;
  return new RegExp(`(?<![\\w$])(?:${words.map(escapeRegExp).join('|')})(?![\\w$])`);
}

// Splits a module into its top-level statements, without comments, or returns undefined when its brackets, strings or
// comments do not close
function readStatements(text) {
  const chunks = readCodeChunks(text);
  return chunks?.map(({ code, isCompound }) => describeStatement(code.trim(), isCompound));
}

function describeStatement(code, isCompound) {
  const bareImport = code.match(BARE_IMPORT_PATTERN);
  if (bareImport) return { kind: 'bareImport', code, entries: [], source: bareImport[2] };
  if (code.startsWith('import')) {
    const match = code.match(IMPORT_STATEMENT_PATTERN);
    const entries = match && readImportClause(match[1]);
    return entries ? { kind: 'import', code, names: entries.map(({ local }) => local), entries, source: match[3] } : { kind: 'other', code };
  }
  const reexport = code.match(REEXPORT_PATTERN);
  if (reexport) {
    const entries = reexport[2] === undefined
      ? [{ imported: '*', exported: reexport[1] ?? '*' }]
      : readNameList(reexport[2]).map(([imported, exported]) => ({ imported, exported }));
    return { kind: 'reexport', code, entries, source: reexport[4] };
  }
  const exportList = code.match(EXPORT_LIST_PATTERN);
  if (exportList) {
    const entries = readNameList(exportList[1]).map(([local, exported]) => ({ local, exported }));
    return { kind: 'exportList', code, entries };
  }
  const defaultDeclaration = code.match(DEFAULT_DECLARATION_PATTERN);
  if (defaultDeclaration) {
    const name = defaultDeclaration[1];
    const isClass = /\bclass\s/.test(code.slice(0, defaultDeclaration.index + defaultDeclaration[0].length));
    return {
      kind: 'declaration',
      code,
      names: [name],
      entries: [{ local: name, exported: 'default' }],
      isModuleState: isClass,
      isEvaluated: isClass,
    };
  }
  if (/^export\s+default\b/.test(code)) {
    return {
      kind: 'declaration', code, names: ['default'], entries: [{ local: 'default', exported: 'default' }], isEvaluated: true,
    };
  }
  const declaration = code.match(DECLARATION_PATTERN);
  if (!declaration || isCompound) {
    // Several declarators or a destructuring may still hold state that a changed declaration writes, so every word of
    // it counts as a name it binds
    if (!VARIABLE_PATTERN.test(code)) return { kind: 'other', code };
    const names = [...new Set(code.match(/[A-Za-z_$][\w$]*/g))].filter((word) => !NOT_BINDING_WORDS.has(word));
    return { kind: 'other', code, names, isModuleState: true };
  }
  const [, isExported, keyword, name] = declaration;
  return {
    kind: 'declaration',
    code,
    names: [name],
    entries: isExported ? [{ local: name, exported: name }] : [],
    isModuleState: keyword === 'class' || keyword === 'let' || keyword === 'var'
      || (keyword === 'const' && !FUNCTION_INITIALIZER_PATTERN.test(code) && !PRIMITIVE_INITIALIZER_PATTERN.test(code)),
    // Classes run their static fields and blocks, and variables their initializers, as the module loads
    isEvaluated: !UNEVALUATED_KEYWORDS.includes(keyword) && !FUNCTION_INITIALIZER_PATTERN.test(code),
  };
}

function readImportClause(clause) {
  const braces = clause.match(/\{([^}]*)\}/);
  const entries = braces ? readNameList(braces[1]).map(([imported, local]) => ({ imported, local })) : [];
  for (const part of clause.replace(/\{[^}]*\}/, '').split(',').map((item) => item.trim()).filter(Boolean)) {
    const namespace = part.match(/^\*\s+as\s+([\w$]+)$/);
    if (namespace) {
      entries.push({ imported: '*', local: namespace[1] });
    } else if (IDENTIFIER_PATTERN.test(part)) {
      entries.push({ imported: 'default', local: part });
    } else {
      return undefined;
    }
  }
  return entries;
}

function readNameList(list) {
  return list.split(',').map((item) => item.trim().replace(/^type\s+/, '')).filter(Boolean).map((item) => {
    const [name, alias] = item.split(/\s+as\s+/);
    return [name, alias ?? name];
  });
}

// A statement starts at a line that begins with code outside any bracket, string or comment; `isCompound` marks one
// that goes on after a top-level `,` or `;`, such as two declarators
function readCodeChunks(text) {
  const chunks = [];
  let chunk;
  let depth = 0;
  const templateDepths = [];
  let isLineStart = true;
  let isInTemplate = false;
  let hasSeparator = false;
  let index = 0;
  const append = (part) => {
    if (!chunk) return /^\s*$/.test(part);
    if (hasSeparator && /\S/.test(part)) chunk.isCompound = true;
    chunk.code += part;
    return true;
  };
  while (index < text.length) {
    const char = text[index];
    if (isInTemplate) {
      if (char === '\\') {
        chunk.code += text.slice(index, index + 2);
        index += 2;
      } else if (char === '`') {
        isInTemplate = false;
        chunk.code += char;
        index++;
      } else if (text.startsWith('${', index)) {
        isInTemplate = false;
        templateDepths.push(depth);
        depth++;
        chunk.code += '${';
        index += 2;
      } else {
        chunk.code += char;
        index++;
      }
      continue;
    }
    if (isLineStart && char !== '\n') {
      isLineStart = false;
      if (depth === 0 && /[^\s)\]}]/.test(char)) {
        chunk = { code: '', isCompound: false, commaIndexes: [] };
        chunks.push(chunk);
        hasSeparator = false;
      }
    }
    if (char === '\n') {
      isLineStart = true;
      if (chunk) chunk.code += char;
      index++;
      continue;
    }
    if (text.startsWith('//', index)) {
      const end = text.indexOf('\n', index);
      index = end < 0 ? text.length : end;
      continue;
    }
    if (text.startsWith('/*', index)) {
      const end = text.indexOf('*/', index + 2);
      if (end < 0) return undefined;
      index = end + 2;
      if (!append(' ')) return undefined;
      continue;
    }
    if (char === '\'' || char === '"' || (char === '/' && REGEXP_PRECEDING_PATTERN.test(chunk?.code ?? ''))) {
      const end = findLiteralEnd(text, index);
      if (end === undefined || !append(text.slice(index, end))) return undefined;
      index = end;
      continue;
    }
    if (char === '`') {
      if (!append(char)) return undefined;
      isInTemplate = true;
      index++;
      continue;
    }
    if ('([{'.includes(char)) {
      depth++;
    } else if (')]}'.includes(char)) {
      depth--;
      if (depth < 0) return undefined;
      if (char === '}' && templateDepths.at(-1) === depth) {
        templateDepths.pop();
        isInTemplate = true;
      }
    }
    if (!append(char)) return undefined;
    if (depth === 0 && char === ';') hasSeparator = true;
    if (depth === 0 && char === ',') chunk.commaIndexes.push(chunk.code.length);
    index++;
  }
  if (depth || isInTemplate || templateDepths.length) return undefined;
  // A comma between type arguments, as in `Map<K, V>`, does not start another declarator
  chunks.forEach((item) => {
    item.isCompound ||= item.commaIndexes.some((index) => DECLARATOR_START_PATTERN.test(item.code.slice(index)));
  });
  return chunks.filter(({ code }) => code.trim());
}

// Finds the end of a string or regex literal that starts at `start`, which may not span lines
function findLiteralEnd(text, start) {
  const quote = text[start];
  let isInClass = false;
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index];
    if (char === '\n') return undefined;
    if (char === '\\') {
      index++;
    } else if (quote === '/' && char === '[') {
      isInClass = true;
    } else if (quote === '/' && char === ']') {
      isInClass = false;
    } else if (char === quote && !isInClass) {
      if (quote !== '/') return index + 1;
      const flags = text.slice(index + 1).match(/^[a-z]*/)[0];
      return index + 1 + flags.length;
    }
  }
  return undefined;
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
