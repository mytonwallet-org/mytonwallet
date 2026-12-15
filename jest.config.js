const babelConfig = require('./babel.config');

module.exports = {
  setupFilesAfterEnv: ['./tests/init.ts'],
  moduleNameMapper: {
    // Match the production build alias: TL-B preview bundles @ton-community/tlb-runtime
    // against the app's top-level @ton/core instead of its nested copy.
    '^@ton/core(.*)$': '<rootDir>/node_modules/@ton/core$1',
    '\\.(css|scss|jpg|jpeg|png|gif|eot|otf|webp|svg|ttf|woff|woff2|mp4|webm|wav|mp3|m4a|aac|oga|tgs)$':
      '<rootDir>/tests/staticFileMock.js',
    // Vite import suffixes for bundled workers, asset URLs and raw file contents
    '\\?(worker|url|raw)$': '<rootDir>/tests/staticFileMock.js',
    // `import.meta.glob` has no Jest counterpart
    '/apiAddonModules$': '<rootDir>/tests/addonModules/api.ts',
    '/uiAddonModules$': '<rootDir>/tests/addonModules/ui.ts',
  },
  testPathIgnorePatterns: [
    '<rootDir>/tests/playwright/',
    '<rootDir>/tests/maestro/',
    '<rootDir>/tests/scripts/',
    '<rootDir>/node_modules/',
    '<rootDir>/client/src/stylesheets/',
    // Local-only artifacts: agent worktrees (full repo copies), headless build output,
    // SwiftPM checkouts under mobile carry their own test.js files
    '<rootDir>/.claude/',
    '<rootDir>/worktrees/',
    '<rootDir>/dist-headless/',
    '<rootDir>/dist-agents/',
    '<rootDir>/mobile/',
  ],
  // Repo copies in local worktree directories duplicate workspace packages (e.g. @mytonwallet/air-app-launcher)
  // and break jest-haste-map module resolution
  modulePathIgnorePatterns: [
    '<rootDir>/.claude/',
    '<rootDir>/tests/maestro/',
    '<rootDir>/worktrees/',
    '<rootDir>/dist-agents/',
  ],
  testEnvironment: 'jest-environment-jsdom',
  // TeactN starts an action dispatched outside an action with `queueMicrotask`, which fake timers would hold until
  // a test advances them. A `jest.useFakeTimers` call with its own `doNotFake` replaces this list, so it lists
  // `queueMicrotask` too.
  fakeTimers: { doNotFake: ['queueMicrotask'] },
  transform: {
    '\\.(mjs|jsx?|tsx?)$': ['babel-jest', {
      ...babelConfig,
      plugins: [...babelConfig.plugins, 'babel-plugin-transform-import-meta'],
    }],
  },
  // WalletConnect and the reserve-key algorithms have ESM-only dependencies.
  transformIgnorePatterns: [
    '/node_modules/(?!@ton/crypto/post-quantum\\.mjs$|'
      + '(?:axios|uint8arrays|multiformats|@noble/(?:post-quantum|hashes|curves|ciphers))/)',
  ],
};
