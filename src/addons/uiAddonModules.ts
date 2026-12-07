import type { UiAddon } from '.';

const modules = import.meta.glob<{ default: UiAddon }>('../components/*/addon.ts', { eager: true });

export default Object.values(modules).map((module) => module.default);
