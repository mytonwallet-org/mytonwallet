import type { ApiAddon } from '../../src/api/addons';

import { loadAddonModules } from './load';

export default loadAddonModules<ApiAddon>('api');
