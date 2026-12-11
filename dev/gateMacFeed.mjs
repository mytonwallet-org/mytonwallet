import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// electron-updater compares the feed's `minimumSystemVersion` with `os.release()`, which on macOS is the
// Darwin kernel version, while the bundle states its minimum as a macOS version
const DARWIN_MAJOR_BY_MACOS_MAJOR = new Map([[11, 20], [12, 21], [13, 22], [14, 23], [15, 24], [26, 25]]);

const FEED_KEY = 'minimumSystemVersion';
const PLIST_KEY_REGEXP = /<key>LSMinimumSystemVersion<\/key>\s*<string>([^<]*)<\/string>/;

export function readMinimumMacos(plist) {
  const match = PLIST_KEY_REGEXP.exec(plist);

  if (!match) {
    throw new Error('The bundle states no LSMinimumSystemVersion');
  }

  return match[1].trim();
}

export function toDarwinVersion(macosVersion) {
  // A minimum inside a macOS major has no Darwin version this table can name without guessing
  const match = /^(\d+)(?:\.0){0,2}$/.exec(macosVersion);
  const darwinMajor = match && DARWIN_MAJOR_BY_MACOS_MAJOR.get(Number(match[1]));

  if (!darwinMajor) {
    throw new Error(`No Darwin version is known for the minimum macOS "${macosVersion}"`);
  }

  return `${darwinMajor}.0.0`;
}

export function pickMinimumMacos(versions) {
  const distinct = [...new Set(versions)];

  if (distinct.length !== 1) {
    throw new Error(`Expected the bundles to agree on one minimum macOS, got: ${distinct.join(', ') || 'none'}`);
  }

  return distinct[0];
}

export function setFeedMinimumSystemVersion(feed, version) {
  const lines = feed.split('\n').filter((line) => !line.startsWith(`${FEED_KEY}:`));

  while (lines.at(-1) === '') {
    lines.pop();
  }

  return `${[...lines, `${FEED_KEY}: ${version}`].join('\n')}\n`;
}

// A symlinked path reaches `process.argv` as typed while `import.meta.url` is resolved, and a mismatch
// here would skip the gate without failing
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [feedPath, ...plistPaths] = process.argv.slice(2);

  if (!feedPath || !plistPaths.length) {
    console.error('Usage: node dev/gateMacFeed.mjs <latest-mac.yml> <Info.plist>...');
    process.exit(1);
  }

  const macosVersion = pickMinimumMacos(
    plistPaths.map((plistPath) => readMinimumMacos(fs.readFileSync(plistPath, 'utf8'))),
  );
  const darwinVersion = toDarwinVersion(macosVersion);

  fs.writeFileSync(feedPath, setFeedMinimumSystemVersion(fs.readFileSync(feedPath, 'utf8'), darwinVersion));
  console.log(`${feedPath}: ${FEED_KEY} ${darwinVersion} (macOS ${macosVersion}, ${plistPaths.length} bundles)`);
}
