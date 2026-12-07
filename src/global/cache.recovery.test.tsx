import '../util/bigintPatch';
import './actions/apiUpdates/initial';

import React from '../lib/teact/teact';
import TeactDOM from '../lib/teact/teact-dom';

import { pause } from '../util/schedulers';
import { loadCache, persistCache } from './cache';
import { getPromiseActions, setGlobal } from './index';
import { INITIAL_STATE } from './initialState';

import TopActions from '../components/main/sections/Actions/TopActions';
import MfaRecoveryWarning from '../components/main/sections/Warnings/MfaRecoveryWarning';

const ACCOUNT_ID = '0-mainnet';

it.each(['inProgress', 'readyToFinish'] as const)(
  'restores %s before the SDK responds and persists a later cancellation', async (phase) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      setGlobal({
        ...INITIAL_STATE,
        currentAccountId: ACCOUNT_ID,
        settings: { ...INITIAL_STATE.settings, animationLevel: 0 },
        accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'EQwallet' } } } } },
        byAccountId: { [ACCOUNT_ID]: {} },
      });
      const recovery = { phase, blockedUntil: 4_000_000_000, isGasSufficient: true };
      await getPromiseActions().apiUpdate({
        type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton', mfaRecovery: recovery,
      });
      persistCache();

      setGlobal(loadCache(INITIAL_STATE));
      TeactDOM.render(<><TopActions isActive /><MfaRecoveryWarning /></>, root);
      await pause(50);
      expect(root.textContent).toContain('Someone started removing your 2FA');
      expect(Array.from(root.querySelectorAll('button'), (button) => button.textContent)).not.toContain('Send');

      await getPromiseActions().apiUpdate({
        type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton',
        mfaRecovery: { ...recovery, phase: 'cooldown' },
      });
      await pause(50);
      expect(root.textContent).not.toContain('Someone started removing your 2FA');
      expect(Array.from(root.querySelectorAll('button'), (button) => button.textContent)).toContain('Send');
      persistCache();

      const restarted = loadCache(INITIAL_STATE);
      expect(restarted.byAccountId[ACCOUNT_ID].mfaRecovery?.phase).toBe('cooldown');
      setGlobal(restarted);
      await pause(50);
      expect(root.textContent).not.toContain('Someone started removing your 2FA');
      expect(Array.from(root.querySelectorAll('button'), (button) => button.textContent)).toContain('Send');
    } finally {
      TeactDOM.render(undefined, root);
      root.remove();
      localStorage.clear();
    }
  },
);
