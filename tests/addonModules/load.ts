import fs from 'fs';
import path from 'path';

// Jest has no `import.meta.glob`, so the addon lists of `src/api/apiAddonModules.ts` and
// `src/addons/uiAddonModules.ts` are read from the same paths here
export function loadAddonModules<T>(dir: string) {
  const root = path.resolve(__dirname, '../../src', dir);

  return fs.readdirSync(root)
    .map((name) => path.join(root, name, 'addon.ts'))
    .filter((file) => fs.existsSync(file))
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    .map((file) => (require(file) as { default: T }).default);
}
