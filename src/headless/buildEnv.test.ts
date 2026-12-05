import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { defineHeadlessEnv, HEADLESS_UNSET_ENV_KEYS, SDK_ENV_DEFAULTS } from '../../plugins/sdkEnv';

const SRC_DIR = resolve(__dirname, '..');
// The code the headless bundle can reach: the SDK and what it imports
const SDK_SOURCE_DIRS = ['api', 'util', 'enclave', 'lib', 'config.ts'];
// Read by the headless runtime itself, at run time, on purpose
const RUNTIME_ENV_KEYS = new Set([
  'MYWALLET_HOME',
  'MYWALLET_PROFILE',
  'MYWALLET_SECRET_BACKEND',
  'MYWALLET_PASSCODE',
  'MYWALLET_DEBUG',
  'NODE_ENV',
  'HOME',
  'PATH',
]);

describe('headless build environment', () => {
  it('should bake in every `process.env` key the SDK reads', () => {
    const bakedKeys = new Set([...Object.keys(SDK_ENV_DEFAULTS), ...HEADLESS_UNSET_ENV_KEYS]);
    const readKeys = new Set<string>();

    for (const filePath of SDK_SOURCE_DIRS.flatMap((entry) => listSourceFiles(join(SRC_DIR, entry)))) {
      for (const [, key] of readFileSync(filePath, 'utf8').matchAll(/process\.env\.([A-Z][A-Z0-9_]*)(?![\w*])/g)) {
        readKeys.add(key);
      }
    }

    const unbakedKeys = [...readKeys].filter((key) => !bakedKeys.has(key) && !RUNTIME_ENV_KEYS.has(key));

    // A key missing here would be read from the environment of whoever runs the runtime
    expect(unbakedKeys).toEqual([]);
  });

  it('should bake in only defaults for a release, whatever the build shell exports', () => {
    const { env } = process;
    process.env = { ...env, TONCENTER_MAINNET_KEY: 'leaked-key', APP_ENV: 'staging', APP_VERSION: '0.0.1' };

    try {
      const define = defineHeadlessEnv({ isRelease: true, appEnv: 'staging' });

      expect(define['process.env.TONCENTER_MAINNET_KEY']).toBe('""');
      expect(define['process.env.APP_ENV']).toBe('"production"');
      expect(define['process.env.NO_EXTRA_FEATURES']).toBe('"1"');
      expect(define['process.env.NO_LEDGER']).toBe('"1"');
      expect(define['process.env.APP_VERSION']).toBe(JSON.stringify(SDK_ENV_DEFAULTS.APP_VERSION));
      expect(defineHeadlessEnv({ isRelease: false, appEnv: 'staging' })['process.env.TONCENTER_MAINNET_KEY'])
        .toBe('"leaked-key"');
    } finally {
      process.env = env;
    }
  });
});

function listSourceFiles(path: string): string[] {
  if (statSync(path).isFile()) {
    return /\.(ts|tsx|js)$/.test(path) && !/\.test\./.test(path) ? [path] : [];
  }

  return readdirSync(path).flatMap((name) => listSourceFiles(join(path, name)));
}
