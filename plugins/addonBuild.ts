import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';

export interface AddonBuildConfig {
  /** The `process.env` keys the addon reads, with their defaults */
  envDefaults?: Record<string, string>;
  /** The hosts the addon's requests reach, for `connect-src` */
  getConnectSrc?: () => string[];
}

const ADDONS_DIR = 'src/api';
const BUILD_CONFIG_FILE = 'addon.build.cjs';

/**
 * The build settings of the addons this tree has (see `src/api/addons.ts`), each read from
 * `src/api/<name>/addon.build.cjs`, so the Vite configs never name an addon a tree may leave out
 */
export function loadAddonBuildConfigs(rootDir: string): AddonBuildConfig[] {
  const addonsDir = path.join(rootDir, ADDONS_DIR);
  const requireFromRoot = createRequire(path.join(rootDir, 'package.json'));

  return fs.readdirSync(addonsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(addonsDir, entry.name, BUILD_CONFIG_FILE))
    .filter((file) => fs.existsSync(file))
    .map((file) => requireFromRoot(file) as AddonBuildConfig);
}

export function getAddonEnvDefaults(rootDir: string) {
  return Object.assign({}, ...loadAddonBuildConfigs(rootDir).map(({ envDefaults }) => envDefaults)) as
    Record<string, string>;
}

export function getAddonConnectSrc(rootDir: string) {
  return loadAddonBuildConfigs(rootDir).flatMap(({ getConnectSrc }) => getConnectSrc?.() ?? []);
}
