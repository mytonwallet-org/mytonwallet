import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const API_DIR = path.join(import.meta.dirname, '../../src/api');
const require = createRequire(import.meta.url);

/** The `addon.build.cjs` of each addon this tree has, as `plugins/addonBuild.ts` reads them for the Vite configs */
export function getAddonBuildConfigs() {
  return fs.readdirSync(API_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(API_DIR, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'addon.build.cjs')))
    .map((dir) => ({ dir, ...require(path.join(dir, 'addon.build.cjs')) }));
}
