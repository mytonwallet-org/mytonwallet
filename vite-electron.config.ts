import './dev/loadEnv';

import fs from 'fs';
import path from 'path';
import type { Plugin, UserConfig } from 'vite';
import { build, defineConfig } from 'vite';

import { defineEnv } from './plugins/env';
import { ROOT_DIR } from './plugins/viteBase';
import { APP_ENV, BASE_URL } from './src/config';

const OUT_DIR = path.resolve(ROOT_DIR, 'dist');
const MAIN_ENTRY = path.resolve(ROOT_DIR, 'src/electron/main.ts');
const PRELOAD_ENTRY = path.resolve(ROOT_DIR, 'src/electron/preload.ts');
const CONFIG_PATH = path.resolve(ROOT_DIR, 'src/config.ts');

// Test and debugging knobs of bundled packages, and the token of a private update feed. The packaged shell
// needs none of them, and `TEST_UPDATER_ARCH` alone points the Linux updater at another manifest.
const UNUSED_DEPENDENCY_ENV = [
  'DIFFERENTIAL_DOWNLOAD_PLAN_BUILDER_VALIDATE_RANGES',
  'ELECTRON_BUILDER_LINUX_PACKAGE_MANAGER',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GRACEFUL_FS_PLATFORM',
  'NODE_DEBUG',
  'TEST_GRACEFUL_FS_GLOBAL_PATCH',
  'TEST_UPDATER_ARCH',
];

/**
 * The Electron main process and its preload script, as CommonJS for Node. They are written into the
 * renderer's `dist`, which electron-builder packages without `node_modules`, so every dependency except
 * `electron` is bundled.
 *
 * The preload script is a separate build: a sandboxed preload can require only `electron`, so it must not
 * share a chunk with the main process.
 */
export default defineConfig(() => ({
  ...createNodeConfig('electron', MAIN_ENTRY),
  plugins: [buildPreload()],
}));

function createNodeConfig(name: string, entry: string, outDir = OUT_DIR): UserConfig {
  return {
    root: ROOT_DIR,
    publicDir: false,
    mode: 'production',
    define: {
      ...defineUnset(UNUSED_DEPENDENCY_ENV),
      ...defineConfigEnvUnset(),
      ...defineEnv({
        APP_ENV,
        APP_NAME: '',
        BASE_URL,
        IS_GRAM_WALLET: 'false',
        IS_PREVIEW: 'false',
        IS_HEADLESS: '',
      }),
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    ssr: {
      noExternal: true,
      external: ['electron'],
    },
    build: {
      ssr: entry,
      outDir,
      // The renderer build owns `dist`
      emptyOutDir: false,
      target: 'node22',
      minify: true,
      sourcemap: false,
      reportCompressedSize: false,
      rolldownOptions: {
        output: {
          format: 'cjs',
          entryFileNames: `${name}.js`,
          codeSplitting: false,
          // The minifier drops license notices of bundled libraries unless told to keep them
          comments: { legal: true },
          minify: { compress: true, mangle: true, codegen: { legalComments: 'eof' } },
        },
      },
    },
  };
}

// `src/config.ts` configures the web bundle at build time. A name it reads that is not baked above resolves
// to `undefined`, as in a launch with none of them set, so the packaged shell never asks its environment.
function defineConfigEnvUnset() {
  const names = new Set(Array.from(
    fs.readFileSync(CONFIG_PATH, 'utf8').matchAll(/process\.env\.(\w+)/g),
    ([, name]) => name,
  ));

  return defineUnset(Array.from(names));
}

function defineUnset(names: string[]) {
  return Object.fromEntries(names.map((name) => [`process.env.${name}`, 'undefined']));
}

// In watch mode the preload build starts once and keeps watching on its own
function buildPreload(): Plugin {
  let isStarted = false;

  return {
    name: 'mtw:electron-preload',
    apply: 'build',

    async closeBundle() {
      if (isStarted) return;
      isStarted = true;

      const config = createNodeConfig('preload', PRELOAD_ENTRY, this.environment.config.build.outDir);
      await build({
        ...config,
        configFile: false,
        logLevel: 'warn',
        build: { ...config.build, ...(this.meta.watchMode && { watch: {} }) },
      });
    },
  };
}
