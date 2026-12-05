import { chmod } from 'fs/promises';
import path from 'path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

import { DISABLED_IMPORT_FLAGS, disabledImports } from './plugins/disabledImports';
import { excludeModules } from './plugins/excludeModules';
import { defineHeadlessEnv, SDK_ENV_DEFAULTS } from './plugins/sdkEnv';
import { thirdPartyNotices } from './plugins/thirdPartyNotices';
import { vendoredModules } from './plugins/vendoredModules';
import { EXCLUDED_MODULES, getModuleSideEffects, LIB_DIR, ROOT_DIR } from './plugins/viteBase';
import { APP_ENV } from './src/config';

/** A build for publishing: only default env values, and source maps kept out of the code */
const IS_RELEASE = process.env.MYWALLET_RELEASE === '1';

// A release carries every chain, whatever the build shell exports
if (IS_RELEASE) {
  DISABLED_IMPORT_FLAGS.forEach((flag) => {
    delete process.env[flag];
  });
}

// Swaps, staking, MFA, WalletConnect, the in-app Agent and Ledger stay out until the runtime offers them.
// `disabledImports` reads the flags from the environment; `defineHeadlessEnv` bakes the same values into the bundle.
process.env.NO_EXTRA_FEATURES = '1';
process.env.NO_LEDGER = '1';

const OUT_DIR = path.resolve(ROOT_DIR, 'dist-headless');
const ENTRY_NAME = 'mywallet';
const ENTRY = path.resolve(ROOT_DIR, 'src/headless/main.ts');

/**
 * The headless runtime: the wallet SDK plus the CLI and MCP front ends, as an ES module bundle for Node. It is
 * published without `node_modules`, so every dependency is bundled; Node built-ins stay external.
 *
 * It does not use the browser base config, whose `process/browser` shim would hide Node's `process`. It does not read
 * `.env` either, and a release build ignores the build environment altogether.
 */
export default defineConfig(({ mode }) => ({
  root: ROOT_DIR,
  publicDir: false,
  mode,
  define: {
    ...defineHeadlessEnv({ isRelease: IS_RELEASE, appEnv: APP_ENV }),
    'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
    global: 'globalThis',
  },
  resolve: {
    alias: {
      // Removes duplicate copies
      'bn.js': path.join(ROOT_DIR, 'node_modules/bn.js/lib/bn.js'),
      // Keeps the TL-B preview runtime on the app's TON core copy
      '@ton/core': path.join(ROOT_DIR, 'node_modules/@ton/core'),
    },
  },
  ssr: {
    noExternal: true,
  },
  plugins: [
    { ...excludeModules(EXCLUDED_MODULES), enforce: 'pre' },
    disabledImports(ROOT_DIR),
    vendoredModules(LIB_DIR),
    thirdPartyNotices({
      rootDir: ROOT_DIR,
      libDir: LIB_DIR,
      overridesPath: path.resolve(ROOT_DIR, 'src/headless/distribution/thirdPartyOverrides.json'),
      fileName: 'THIRD_PARTY_NOTICES.txt',
      title: `My Wallet for agents ${SDK_ENV_DEFAULTS.APP_VERSION}: third-party software notices`,
    }),
    makeEntryExecutable(),
  ],
  build: {
    ssr: true,
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: 'node22',
    minify: mode !== 'development',
    sourcemap: IS_RELEASE ? 'hidden' : true,
    reportCompressedSize: false,
    chunkSizeWarningLimit: Infinity,
    rolldownOptions: {
      input: { [ENTRY_NAME]: ENTRY },
      platform: 'node',
      treeshake: { moduleSideEffects: getModuleSideEffects },
      output: {
        format: 'es',
        entryFileNames: '[name].mjs',
        chunkFileNames: 'chunks/[name]-[hash].mjs',
        banner: (chunk) => (chunk.isEntry ? '#!/usr/bin/env node' : ''),
        comments: { legal: true },
      },
    },
  },
}));

function makeEntryExecutable(): Plugin {
  return {
    name: 'mtw:headless-executable',
    apply: 'build',
    async writeBundle(options) {
      await chmod(path.join(options.dir ?? OUT_DIR, `${ENTRY_NAME}.mjs`), 0o755);
    },
  };
}
