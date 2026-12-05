import type { UiAddon } from '../../src/addons';

import { loadAddonModules } from './load';

export default loadAddonModules<UiAddon>('components');
