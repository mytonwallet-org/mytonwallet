import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  pickMinimumMacos, readMinimumMacos, setFeedMinimumSystemVersion, toDarwinVersion,
} from './gateMacFeed.mjs';

const SCRIPT = fileURLToPath(new URL('./gateMacFeed.mjs', import.meta.url));
const WORKFLOW = fs.readFileSync(new URL('../.github/workflows/package-and-publish.yml', import.meta.url), 'utf8');
const REMOVE_STEP = 'Take the ungated mac feed out of the draft release';
const GATE_STEP = "Keep Macs below the bundle's minimum macOS off this build";
const CHECK_STEP = 'Check that the mac feed is gated';
const GATED_FEED_CHECK = "grep -Eq '^minimumSystemVersion: [0-9]+\\.0\\.0$'";

const FEED = [
  'version: 26.11.12',
  'files:',
  '  - url: MyWallet-x64.zip',
  '    sha512: abc==',
  '    size: 1',
  'path: MyWallet-x64.zip',
  'sha512: abc==',
  "releaseDate: '2026-11-26T00:00:00.000Z'",
  '',
].join('\n');

function buildPlist(minimumMacos) {
  return [
    '<plist version="1.0">',
    '  <dict>',
    '    <key>LSEnvironment</key>',
    '    <dict/>',
    '    <key>LSMinimumSystemVersion</key>',
    `    <string>${minimumMacos}</string>`,
    '  </dict>',
    '</plist>',
    '',
  ].join('\n');
}

function runGate(minimums, scriptPath = () => SCRIPT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-mac-feed-'));
  const feedPath = path.join(dir, 'latest-mac.yml');
  const plistPaths = minimums.map((minimum, index) => {
    const plistPath = path.join(dir, `Info ${index}.plist`);
    fs.writeFileSync(plistPath, buildPlist(minimum));
    return plistPath;
  });
  fs.writeFileSync(feedPath, FEED);

  const { status } = spawnSync(process.execPath, [scriptPath(dir), feedPath, ...plistPaths], { encoding: 'utf8' });
  const feed = fs.readFileSync(feedPath, 'utf8');
  fs.rmSync(dir, { recursive: true });

  return { status, feed };
}

test('a macOS minimum becomes the Darwin version electron-updater compares with', () => {
  const darwinByMacos = {
    11: '20.0.0', 12: '21.0.0', 13: '22.0.0', 14: '23.0.0', 15: '24.0.0', 26: '25.0.0',
  };

  for (const [macos, darwin] of Object.entries(darwinByMacos)) {
    assert.equal(toDarwinVersion(`${macos}.0`), darwin);
  }

  assert.equal(toDarwinVersion('14'), '23.0.0');
  assert.equal(toDarwinVersion('15.0.0'), '24.0.0');
});

test('a minimum this table cannot name stops the build', () => {
  for (const version of ['13.3', '10.15', '99.0', '', 'latest']) {
    assert.throws(() => toDarwinVersion(version), /No Darwin version is known/);
  }
});

test('bundles that disagree on the minimum stop the build', () => {
  assert.equal(pickMinimumMacos(['13.0', '13.0']), '13.0');
  assert.throws(() => pickMinimumMacos(['13.0', '12.0']), /agree on one minimum/);
  assert.throws(() => pickMinimumMacos([]), /agree on one minimum/);
});

test('the minimum is read from the key of the bundle and nothing near it', () => {
  assert.equal(readMinimumMacos(buildPlist('13.0')), '13.0');
  assert.throws(() => readMinimumMacos(buildPlist('13.0').replace('LSMinimumSystemVersion', 'LSMinimum')), /states no/);
  assert.throws(() => readMinimumMacos('bplist00'), /states no/);
});

test('the gate is a top-level key and the rest of the feed stays byte for byte', () => {
  const gated = setFeedMinimumSystemVersion(FEED, '22.0.0');

  assert.equal(gated, `${FEED}minimumSystemVersion: 22.0.0\n`);
});

test('gating a gated feed replaces the value', () => {
  const gated = setFeedMinimumSystemVersion(setFeedMinimumSystemVersion(FEED, '21.0.0'), '22.0.0');

  assert.equal(gated, `${FEED}minimumSystemVersion: 22.0.0\n`);
});

test('the script gates the feed file from the bundles it is given', () => {
  assert.deepEqual(runGate(['13.0', '13.0']), { status: 0, feed: `${FEED}minimumSystemVersion: 22.0.0\n` });
});

test('the script gates the feed when it is started through a symlink', () => {
  const result = runGate(['13.0'], (dir) => {
    const link = path.join(dir, 'gate.mjs');
    fs.symlinkSync(SCRIPT, link);
    return link;
  });

  assert.deepEqual(result, { status: 0, feed: `${FEED}minimumSystemVersion: 22.0.0\n` });
});

test('the script fails and leaves the feed alone when the bundles give no usable minimum', () => {
  for (const minimums of [['13.0', '12.0'], ['13.3'], []]) {
    const { status, feed } = runGate(minimums);

    assert.notEqual(status, 0);
    assert.equal(feed, FEED);
  }
});

function findStep(job, name) {
  const jobStart = WORKFLOW.indexOf(`\n  ${job}:\n`);
  const jobLength = WORKFLOW.slice(jobStart + 1).search(/\n {2}[\w-]+:\n/);
  const jobText = WORKFLOW.slice(jobStart, jobLength === -1 ? undefined : jobStart + 1 + jobLength);
  const start = jobText.indexOf(`\n      - name: ${name}\n`);
  const end = jobText.indexOf('\n      - ', start + 1);

  assert.ok(jobStart !== -1 && start !== -1, `the job ${job} has the step "${name}"`);

  return { text: jobText.slice(start, end === -1 ? undefined : end), position: jobStart + start };
}

function readStepScript(job, name) {
  const lines = findStep(job, name).text.split('\n');
  const body = [];

  for (const line of lines.slice(lines.indexOf('        run: |') + 1)) {
    if (line.trim() && !line.startsWith('          ')) break;
    body.push(line.slice(10));
  }

  assert.ok(body.some((line) => line.trim()), `the step "${name}" has a script`);

  return body.join('\n');
}

// Runs a step's script the way Actions does, with `curl` and `gh` replaced by stand-ins that log each
// call and answer from files, so the draft release is whatever the test says it is
function runStep(job, name, {
  draftAssets = [], failing = [], minimums = ['13.0', '13.0'], publishedFeed, publishRepo = 'acme/wallet',
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-step-'));
  const bin = path.join(dir, 'bin');
  const log = path.join(dir, 'calls.log');
  const localFeed = path.join(dir, 'dist-electron', 'latest-mac.yml');

  fs.mkdirSync(bin);
  fs.symlinkSync(path.dirname(SCRIPT), path.join(dir, 'dev'));
  minimums.forEach((minimum, index) => {
    const contents = path.join(dir, 'dist-electron', index ? `mac-${index}` : 'mac', 'My Wallet.app', 'Contents');
    fs.mkdirSync(contents, { recursive: true });
    fs.writeFileSync(path.join(contents, 'Info.plist'), buildPlist(minimum));
  });
  fs.mkdirSync(path.dirname(localFeed), { recursive: true });
  fs.writeFileSync(localFeed, FEED);
  fs.writeFileSync(log, '');
  fs.writeFileSync(path.join(dir, 'assets.json'), JSON.stringify(draftAssets));
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify({ assets: draftAssets }));
  if (publishedFeed !== undefined) fs.writeFileSync(path.join(dir, 'published.yml'), publishedFeed);

  fs.writeFileSync(path.join(bin, 'curl'), [
    '#!/bin/bash',
    'fails() { [[ ",$STUB_FAILING," == *",$1,"* ]]; }',
    'out=""; data=""; prev=""',
    'for arg in "$@"; do [[ $prev == -o ]] && out=$arg; [[ $arg == @* ]] && data=${arg#@}; prev=$arg; done',
    'case "$*" in',
    '  *"-X DELETE"*) echo "DELETE ${!#}" >> "$STUB_DIR/calls.log"; fails delete && exit 22 ;;',
    '  *"-X POST"*) echo "POST ${!#}" >> "$STUB_DIR/calls.log"; fails post && exit 22; cp "$data" "$STUB_DIR/uploaded.yml" ;;',
    '  *"/assets?per_page=100"*) echo "LIST" >> "$STUB_DIR/calls.log"; fails list && exit 22; cat "$STUB_DIR/assets.json" ;;',
    '  *"application/octet-stream"*) echo "GET ${@: -3:1}" >> "$STUB_DIR/calls.log"; cp "$STUB_DIR/published.yml" "$out" ;;',
    'esac',
    'exit 0',
    '',
  ].join('\n'), { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh'), [
    '#!/bin/bash',
    'jq -r "${!#}" < "$STUB_DIR/release.json"',
    '',
  ].join('\n'), { mode: 0o755 });

  const { status, stdout, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', readStepScript(job, name)], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${path.dirname(process.execPath)}:${process.env.PATH}`,
      PUBLISH_REPO: publishRepo,
      GH_TOKEN: 'token',
      RELEASE_ID: '1',
      STUB_DIR: dir,
      STUB_FAILING: failing.join(','),
    },
  });
  const uploadedPath = path.join(dir, 'uploaded.yml');
  const result = {
    status,
    output: stdout + stderr,
    calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((call) => call.replace(/https:\/\/\S+\/releases\//, '')),
    uploaded: fs.existsSync(uploadedPath) ? fs.readFileSync(uploadedPath, 'utf8') : undefined,
    localFeed: fs.readFileSync(localFeed, 'utf8'),
  };
  fs.rmSync(dir, { recursive: true });

  return result;
}

const MAC_FEED_ASSET = { id: 7, name: 'latest-mac.yml' };
const OTHER_ASSETS = [{ id: 8, name: 'MyWallet-x64.exe' }, { id: 9, name: 'latest.yml' }];
const GATED_FEED = `${FEED}minimumSystemVersion: 22.0.0\n`;

test('the ungated mac feed leaves the draft before a later step can fail', () => {
  const { text, position } = findStep('electron-release', REMOVE_STEP);

  assert.ok(position > findStep('electron-release', 'Package and publish').position, 'it runs after the build');
  assert.ok(position < findStep('electron-release', GATE_STEP).position, 'the gate, which can fail, comes later');
  assert.match(
    text,
    /\n {8}if: always\(\) && env\.PUBLISH_REPO != '' && steps\.draft\.outputs\.release-id != ''\n/,
    'a build that failed after uploading the feed loses it too, and only an existing draft has one',
  );

  const removed = runStep('electron-release', REMOVE_STEP, { draftAssets: [...OTHER_ASSETS, MAC_FEED_ASSET] });
  assert.equal(removed.status, 0, removed.output);
  assert.deepEqual(removed.calls, ['LIST', 'DELETE assets/7']);
});

test('removing the ungated feed only warns when it fails', () => {
  const cases = [
    { draftAssets: [MAC_FEED_ASSET], failing: ['list'], calls: ['LIST'], isWarned: true },
    { draftAssets: [MAC_FEED_ASSET], failing: ['delete'], calls: ['LIST', 'DELETE assets/7'], isWarned: true },
    { draftAssets: OTHER_ASSETS, failing: [], calls: ['LIST'], isWarned: false },
  ];

  for (const { calls, isWarned, ...draft } of cases) {
    const result = runStep('electron-release', REMOVE_STEP, draft);

    assert.equal(result.status, 0, result.output);
    assert.deepEqual(result.calls, calls);
    assert.equal(result.output.includes('::warning::'), isWarned, result.output);
  }
});

test('the gate uploads the gated feed into a draft that has no mac feed', () => {
  const result = runStep('electron-release', GATE_STEP, { draftAssets: OTHER_ASSETS });

  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ['LIST', 'POST 1/assets?name=latest-mac.yml']);
  assert.equal(result.uploaded, GATED_FEED);
});

test('the gate replaces a mac feed that is still in the draft', () => {
  const result = runStep('electron-release', GATE_STEP, { draftAssets: [MAC_FEED_ASSET, ...OTHER_ASSETS] });

  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ['LIST', 'DELETE assets/7', 'POST 1/assets?name=latest-mac.yml']);
  assert.equal(result.uploaded, GATED_FEED);
});

test('a gate that fails leaves the draft without a mac feed', () => {
  const cases = [
    { minimums: ['13.0', '12.0'], calls: ['LIST', 'DELETE assets/7'] },
    { minimums: ['13.3'], calls: ['LIST', 'DELETE assets/7'] },
    { failing: ['list'], calls: ['LIST'] },
    { failing: ['delete'], calls: ['LIST', 'DELETE assets/7'] },
  ];

  for (const { calls, ...broken } of cases) {
    const result = runStep('electron-release', GATE_STEP, { draftAssets: [MAC_FEED_ASSET], ...broken });

    assert.notEqual(result.status, 0);
    assert.deepEqual(result.calls, calls);
    assert.equal(result.uploaded, undefined);
  }
});

test('the staging build gates the feed file and calls no release API', () => {
  const result = runStep('electron-release', GATE_STEP, { publishRepo: '' });

  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, []);
  assert.equal(result.localFeed, GATED_FEED);
});

test('the gate runs on every channel, checks its own output and feeds the beta publish', () => {
  const { text, position } = findStep('electron-release', GATE_STEP);

  assert.ok(!/\n {8}if:/.test(text), 'no channel skips the step');
  assert.ok(text.indexOf('node dev/gateMacFeed.mjs') < text.indexOf(`${GATED_FEED_CHECK} dist-electron/latest-mac.yml`));
  assert.ok(text.indexOf(GATED_FEED_CHECK) < text.indexOf('--data-binary "@dist-electron/latest-mac.yml"'));
  assert.ok(position > findStep('electron-release', REMOVE_STEP).position, 'the gated feed replaces the ungated one');
  assert.ok(position < findStep('electron-release', 'Upload mac feed for beta publish').position, 'the beta feed is the gated one');
});

test('a release is published and verified only with a gated mac feed', () => {
  const published = [
    { publishedFeed: GATED_FEED, isAccepted: true },
    { publishedFeed: FEED, isAccepted: false },
    { publishedFeed: `${FEED}minimumSystemVersion: 13.0\n`, isAccepted: false },
    { publishedFeed: `${FEED}minimumSystemVersion: 22\n`, isAccepted: false },
    { publishedFeed: GATED_FEED, draftAssets: OTHER_ASSETS, isAccepted: false },
  ];

  for (const job of ['publish-release', 'verify-release']) {
    for (const { isAccepted, ...release } of published) {
      const result = runStep(job, CHECK_STEP, { draftAssets: [MAC_FEED_ASSET, ...OTHER_ASSETS], ...release });

      assert.equal(result.status === 0, isAccepted, `${job}: ${JSON.stringify(release)} ${result.output}`);
    }
  }

  assert.ok(
    findStep('publish-release', CHECK_STEP).position < findStep('publish-release', 'Publish release').position,
    'the check stands before the release leaves draft',
  );
});
