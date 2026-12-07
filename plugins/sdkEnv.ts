import fs from 'fs';
import path from 'path';

import { getAddonEnvDefaults } from './addonBuild';
import { defineEnv } from './env';

const ROOT_DIR = path.resolve(__dirname, '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');

/**
 * `process.env` defaults shared by the builds that ship the wallet SDK (`src/api`) on its own: the Air SDK
 * and the headless Node runtime. Each build spreads them into `defineEnv` and sets its own platform flag.
 */
export const SDK_ENV_DEFAULTS: Record<string, string> = {
  ...getAddonEnvDefaults(ROOT_DIR),
  APP_ENV: 'production',
  IS_GRAM_WALLET: '0',
  IS_HEADLESS: '',
  APP_VERSION: JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8')).version,
  PLATFORM_ENV: '',
  IS_AIR_APP: '0',
  IS_ANDROID_DIRECT: '0',
  // The Air SDK stamps its bundle with the commit and time; a release of the headless package stays reproducible
  SDK_BUILD_STAMP: '',
  AGENT_OVERRIDE: 'no_override',
  AGENT_API_URL: '',
  TONCENTER_MAINNET_URL: '',
  TONCENTER_MAINNET_KEY: '',
  TONCENTER_TESTNET_URL: '',
  TONCENTER_TESTNET_KEY: '',
  TONAPIIO_MAINNET_URL: '',
  TONAPIIO_TESTNET_URL: '',
  BRILLIANT_API_BASE_URL: '',
  HYPERLIQUID_INFO_URL: '',
  TRON_MAINNET_API_URL: '',
  SOLANA_MAINNET_API_URL: '',
  SOLANA_MAINNET_API_KEY: '',
  SOLANA_TESTNET_API_URL: '',
  SOLANA_TESTNET_API_KEY: '',
  TRON_TESTNET_API_URL: '',
  SOLANA_MAINNET_RPC_URL: '',
  SOLANA_TESTNET_RPC_URL: '',
  EVM_MAINNET_RPC_URL: '',
  EVM_TESTNET_RPC_URL: '',
  UTXO_MAINNET_RPC_URL: '',
  UTXO_TESTNET_RPC_URL: '',
  PROXY_HOSTS: '',
  STAKING_POOLS: '',
  BOT_USERNAME: '',
  SWAP_FEE_ADDRESS: '',
  DIESEL_ADDRESS: '',
  PROXY_API_BASE_URL: '',
  WALLET_CONNECT_PROJECT_ID: '',
  WALLET_CONNECT_PAY_APP_ID: '',
  MFA_API_BASE_URL: '',
  NO_TON: '0',
  NO_TRON: '0',
  NO_SOLANA: '0',
  NO_EVM: '0',
  NO_UTXO: '0',
  NO_EXTRA_FEATURES: '0',
  NO_LEDGER: '0',
};

/**
 * `process.env` keys the SDK reads that the SDK bundles leave unset. A browser bundle resolves them against the
 * empty `process/browser` shim. Node has a real `process.env`, so the headless build bakes them in as `undefined` to
 * keep the runtime from picking them up from the user's environment.
 */
export const HEADLESS_UNSET_ENV_KEYS = [
  'AGENT_V2_LOCAL_BASE_URL_A',
  'AGENT_V2_LOCAL_BASE_URL_B',
  'AGENT_V2_LOCAL_SMOKE_NONCE',
  'APP_COMMIT_HASH',
  'APP_NAME',
  'BASE_URL',
  'ELECTRON_TONCENTER_MAINNET_KEY',
  'ELECTRON_TONCENTER_TESTNET_KEY',
  'IS_EXPLORER',
  'IS_EXTENSION',
  'IS_FIREFOX_EXTENSION',
  'IS_OPERA_EXTENSION',
  'IS_PACKAGED_ELECTRON',
  'IS_TELEGRAM_APP',
  'LIQUID_JETTON',
  'LIQUID_POOL',
  'MFA_BOT_URL',
  'MULTISEND_DAPP_URL',
  'PORTFOLIO_API_URL',
  'PORTFOLIO_DAPP_URL',
  'SOLANA_GASLESS_PAYER_ADDRESS',
  'TEST_MNEMONIC',
  'TEST_PASSWORD',
  'WITH_TEST_IDS',
];

/**
 * The `process.env` values of the headless bundle. A release bakes in only the defaults, so nothing the build shell
 * happens to export, such as CI variables or API keys, reaches the published package. Swaps, staking, MFA, WalletConnect,
 * the in-app Agent and Ledger stay out until the runtime offers them.
 */
export function defineHeadlessEnv({ isRelease, appEnv }: { isRelease: boolean; appEnv: string }) {
  return {
    ...defineEnv(
      {
        ...SDK_ENV_DEFAULTS,
        APP_ENV: isRelease ? 'production' : appEnv,
        IS_HEADLESS: '1',
        NO_EXTRA_FEATURES: '1',
        NO_LEDGER: '1',
      },
      isRelease ? {} : process.env,
    ),
    ...Object.fromEntries(HEADLESS_UNSET_ENV_KEYS.map((key) => [`process.env.${key}`, 'undefined'])),
  };
}
