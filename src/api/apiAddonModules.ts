import type { ApiAddon } from './addons';

const modules = import.meta.glob<{ default: ApiAddon }>('./*/addon.ts', { eager: true });

export default Object.values(modules).map((module) => module.default);
