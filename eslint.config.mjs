import mwConfig from '@mytonwallet/eslint-config';
import { globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

import fileNamingConfig from './dev/fileNamingConfig.mjs';

export default tseslint.config(
  mwConfig.configs.frontendRecommended.map((config) => ({
    ...config,
    ignores: [...(config.ignores || []), '**/*.module.scss'],
  })),
  ...fileNamingConfig,
  globalIgnores([
    'dev',
    'autopilot',
    'public',
    'mobile',
    'tests/maestro',
    'tests/scripts',
    'src/lib/big.js/',
    'src/lib/aes-js/index.js',
    'src/lib/noble-ed25519/index.js',
    'src/lib/quantize.js',
    'src/lib/tonConnectFriendlyPatch.js',
    'src/lib/dexie/',
    'src/lib/LovelyChart/',
    'src/push/lib/zk-email-helpers/',
    '.github/',
    '.claude/',
    'babel.config.js',
    'jest.config.js',
    'postcss.config.js',
    'coverage',
    'trash',
    'deploy',
    'dist',
    'dist-electron',
    'dist-air',
    'dist-push',
    'dist-mfa',
    'dist-multisend',
    'dist-portfolio',
    'dist-headless',
    'dist-agents',
  ]),
);
