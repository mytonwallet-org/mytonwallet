import './dev/loadEnv';

import path from 'path';
import { defineConfig, mergeConfig } from 'vite';

import { resolveBuildStamp } from './dev/buildStamp';
import { defineEnv } from './plugins/env';
import { SDK_ENV_DEFAULTS } from './plugins/sdkEnv';
import { createBaseConfig, ROOT_DIR } from './plugins/viteBase';
import { APP_ENV } from './src/config';

const sdkName = process.env.IS_GRAM_WALLET === '1' ? 'gramwallet' : 'mytonwallet';

/**
 * The SDK the native Air apps load into a web view from `file://` with a plain `<script>` tag. It is a
 * single classic script that sets `window.airBridge`, so dynamic imports are inlined and nothing else is
 * emitted.
 */
export default defineConfig(({ mode }) => mergeConfig(createBaseConfig({
  mode,
  isProduction: APP_ENV === 'production',
  shouldMinify: APP_ENV === 'production',
  sourcemap: APP_ENV === 'production' ? false : 'inline',
  outDir: path.resolve(ROOT_DIR, 'dist-air'),
  // The native apps route network requests through `fetch`
  banner: 'window.XMLHttpRequest = undefined;',
}), {
  root: ROOT_DIR,
  publicDir: false,
  define: defineEnv({
    ...SDK_ENV_DEFAULTS,
    IS_AIR_APP: '1',
    SDK_BUILD_STAMP: resolveBuildStamp(),
  }),
  build: {
    // `deploy/build_sdk.sh` builds both SDKs into the same directory
    emptyOutDir: process.env.SDK_OUTPUT_CLEAN !== '0',
    rolldownOptions: {
      input: path.resolve(ROOT_DIR, 'src/api/air/index.ts'),
      // Vite's dynamic import helper reads `import.meta` to locate chunks, and a single file has none
      checks: { emptyImportMeta: false },
      output: {
        format: 'iife',
        entryFileNames: `${sdkName}-sdk.js`,
        codeSplitting: false,
      },
    },
  },
}));
