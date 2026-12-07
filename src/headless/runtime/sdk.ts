import type { Methods } from '../../api/methods/types';
import type { OnApiUpdate } from '../../api/types';
import type { ProfilePaths } from './paths';

import { createDirectApiConnector } from '../../api/providers/direct/connector';
import { registerNodeFileStorageFactory } from '../../api/storages';
import { createNodeFileStorage } from '../../api/storages/nodeFile';
import { sendOriginToSolanaProxy } from './solanaOrigin';

export interface Sdk {
  call<T extends keyof Methods>(name: T, ...args: Parameters<Methods[T]>): Promise<Awaited<ReturnType<Methods[T]>>>;
  stop(): Promise<void>;
}

/**
 * Starts the wallet SDK in this process, backed by the profile's storage file. The in-app Agent stays off: it talks
 * to its own backend on behalf of a person using the app.
 */
export function startSdk(paths: ProfilePaths, onUpdate: OnApiUpdate): Sdk {
  registerNodeFileStorageFactory(createNodeFileStorage);
  sendOriginToSolanaProxy();

  const connector = createDirectApiConnector();
  connector.initApi(onUpdate, {
    storage: { type: 'nodeFile', path: paths.storageFile },
    agentOverride: 'v1',
  });

  return {
    call(name, ...args) {
      return (connector.callApi as AnyFunction)(name, ...args);
    },

    async stop() {
      await connector.callApi('destroy');
    },
  };
}

/** The SDK storage, for reading what the SDK stored without starting it */
export function openSdkStorage(paths: ProfilePaths) {
  return createNodeFileStorage({ type: 'nodeFile', path: paths.storageFile });
}
