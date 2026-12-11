import type { StorageKey } from './storages/types';
import type {
  ApiAccountAny, ApiAddonConfigFields, ApiBackendConfig, ApiNetwork, ApiOperation, OnApiUpdate,
} from './types';

/**
 * Code that some trees leave out, which the shared API reaches only through this interface. An addon module is
 * `src/api/<name>/addon.ts` with an `ApiAddon` as its default export; its types join the shared ones through
 * `types/addons.ts`.
 */
export interface ApiAddon {
  /** Joins the dispatch table of `methods/registry.ts` */
  methods: AnyLiteral;
  isEnabled: (config: ApiBackendConfig) => boolean;
  init?: (onUpdate: OnApiUpdate) => void;
  /** Called before another account becomes active and when every account is deactivated */
  onAccountSwitch?: NoneToVoidFunction;
  onAccountRemoved?: (account: ApiAccountAny, remainingAccounts: ApiAccountAny[]) => Promise<void>;
  /** Removed with the accounts of `storageNetwork`, or with every account when it is absent */
  storageKeys?: StorageKey[];
  storageNetwork?: ApiNetwork;
  /** Polls the active account while the addon is enabled */
  setupAccountPolling?: (
    accountId: string, account: ApiAccountAny, onUpdate: OnApiUpdate,
  ) => { stop: NoneToVoidFunction } | undefined;
  /** The fields the addon adds to `updateConfig`, given whether the config turns it on */
  getConfigFields?: (isEnabled: boolean) => ApiAddonConfigFields;
  /** Handlers of the operation kinds the addon adds */
  operations?: Record<string, ApiAddonOperationHandler>;
}

export interface ApiAddonOperationHandler {
  resume: (operation: ApiOperation, enclaveToken?: string) => Promise<ApiOperation>;
  isSigning: (operation: ApiOperation) => boolean;
  /** Upgrades an operation stored by an older version */
  migrate?: (operation: ApiOperation) => ApiOperation;
  /** Called after each write of an operation, with the record it replaced; it must return at once */
  onSave?: (previous: ApiOperation | undefined, operation: ApiOperation) => void;
}

let apiAddon: ApiAddon | undefined;

// `methods/registry.ts` sets the addon, so that a shared module importing this one never pulls its code in a cycle
export function setApiAddons(list: ApiAddon[]) {
  if (list.length > 1) throw new Error('The API has a slot for one addon');
  apiAddon = list[0];
}

export function getApiAddon() {
  return apiAddon;
}

export function getApiAddonOperationHandler(kind: string) {
  return apiAddon?.operations?.[kind];
}
