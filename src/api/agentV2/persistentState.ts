import type { Storage } from '../storages/types';

import { AGENT_V2_DEVICE_IDENTITY_STORAGE_KEY } from './identity';
import { AGENT_V2_CONSENT_STORAGE_KEY } from './runtime';
import { CONFIRMED_PUSH_TOKEN_STORAGE_KEY } from './supportPush';
import { clearThreadCache } from './threadCache';
import { clearPersistedAgentV2WalletSession } from './walletSession';

/**
 * The registered support push token stays: it is there only while no removal reached the server, and the next identity
 * then registers the device's token, which the server takes from the identity this clears
 */
export async function clearAgentV2PersistentState(storage: Storage) {
  await Promise.all([
    clearThreadCache(),
    clearPersistedAgentV2WalletSession(),
    storage.removeItem(AGENT_V2_DEVICE_IDENTITY_STORAGE_KEY),
    storage.removeItem(AGENT_V2_CONSENT_STORAGE_KEY),
    storage.removeItem(CONFIRMED_PUSH_TOKEN_STORAGE_KEY),
  ]);
}
