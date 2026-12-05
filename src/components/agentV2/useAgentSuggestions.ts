import { useEffect, useMemo, useRef, useState } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import type { AgentThreadListItemV2 } from '../../api/agentV2/protocol/types';
import type { AgentV2HintWalletState, AgentV2StarterHints, AgentV2SupportHandoffStatus } from '../../api/agentV2/types';
import type { AgentHint, GlobalState } from '../../global/types';
import type { ChatSelection } from '../../util/agent/agentV2LocalState';
import type { LangFn } from '../../util/langProvider';
import type { AgentV2ChatTarget } from '../agent/hooks/useAgentV2Messages';

import { buildAgentV2HostAuthority } from '../../global/agentV2/buildHostContext';
import { getIsAgentV2SupportEntryVisible } from '../../global/agentV2/uiCapabilities';
import {
  selectAccountStakingStates,
  selectCurrentAccountId,
  selectCurrentAccountTokens,
} from '../../global/selectors';
import { getLatestAgentV2RuntimeGeneration, subscribeToAgentV2RuntimeReady } from '../../util/agentV2Updates';
import { calculateFullBalance } from '../../util/calculateFullBalance';
import { callApi } from '../../api';
import { mapAgentV2StarterHints } from './agentV2Copy';
import { findAgentV2SupportThread } from './useAgentV2ThreadList';

import useSyncEffect from '../../hooks/useSyncEffect';

export interface AgentV2StarterHintsView {
  /** None when they failed to load */
  starterHints?: AgentV2StarterHints;
  hints: AgentHint[];
}

/**
 * The questions suggested while the user composes a chat under the list. The SDK picks eligible hints anew on each
 * showing, starting with one per group, and the pick stays as they leave. `shouldListAll` keeps the entire eligible
 * list for search suggestions.
 */
export default function useAgentSuggestions(lang: LangFn, isShown: boolean, shouldListAll = false) {
  const [pick, setPick] = useState<{ showingId: number; starterHints?: AgentV2StarterHints }>();
  const showingIdRef = useRef(0);
  // A new showing drops the previous pick at once, before its own comes
  useSyncEffect(() => {
    if (isShown) showingIdRef.current += 1;
  }, [isShown]);

  useEffect(() => {
    if (!isShown) return undefined;

    const showingId = showingIdRef.current;
    let isCurrent = true;
    void loadAgentV2StarterHints(shouldListAll).then((starterHints) => {
      // A failed load leaves the starter hints empty so Contact Support can still appear
      if (isCurrent) setPick({ showingId, starterHints });
    });

    return () => {
      isCurrent = false;
    };
  }, [isShown, shouldListAll]);

  const currentPick = pick?.showingId === showingIdRef.current ? pick : undefined;
  return useMemo<AgentV2StarterHintsView | undefined>(() => currentPick && {
    starterHints: currentPick.starterHints,
    hints: currentPick.starterHints ? mapAgentV2StarterHints(currentPick.starterHints.items, lang) : [],
  }, [lang, currentPick]);
}

export function useAgentSupportHandoff(isEnabled: boolean) {
  const [supportHandoff, setSupportHandoff] = useState<{
    status?: AgentV2SupportHandoffStatus | null;
    requestState: 'pending' | 'resolved' | 'failed';
  }>();
  useEffect(() => {
    if (!isEnabled) {
      setSupportHandoff(undefined);
      return undefined;
    }

    let latestRequestId = 0;
    const readSupportAvailability = () => {
      const requestId = ++latestRequestId;
      setSupportHandoff((previous) => previous && { ...previous, requestState: 'pending' });
      void callApi('getAgentV2SupportHandoffStatus').then((status) => {
        if (requestId !== latestRequestId) return;
        if (status !== undefined) {
          setSupportHandoff({ status, requestState: 'resolved' });
        } else if (getLatestAgentV2RuntimeGeneration() !== undefined) {
          setSupportHandoff((previous) => ({ ...previous, requestState: 'failed' }));
        }
      });
    };
    const unsubscribe = subscribeToAgentV2RuntimeReady(readSupportAvailability);
    readSupportAvailability();
    return () => {
      latestRequestId += 1;
      unsubscribe();
    };
  }, [isEnabled]);
  return isEnabled ? supportHandoff : undefined;
}

/** Picks the starter hints for the active account, by its balance once the balance is known */
export function loadAgentV2StarterHints(shouldListAll = false) {
  const global = getGlobal();
  return callApi(
    'getAgentV2StarterHints', selectAgentV2HintWalletState(global), buildAgentV2HostAuthority(global, true),
    shouldListAll,
  );
}

function selectAgentV2HintWalletState(global: GlobalState): AgentV2HintWalletState | undefined {
  const accountId = selectCurrentAccountId(global);
  const tokens = selectCurrentAccountTokens(global);
  if (!accountId || !tokens) return undefined;

  const { primaryValue } = calculateFullBalance(
    tokens, selectAccountStakingStates(global, accountId), global.currencyRates[global.settings.baseCurrency],
  );
  return primaryValue === '0' ? 'empty' : 'funded';
}

/**
 * Opens the chat where support is active, or opens a new chat that calls support. Calls `onNewChat` before a new chat
 * opens.
 */
export function requestAgentV2Support(
  items: readonly AgentThreadListItemV2[],
  openChat: (target: AgentV2ChatTarget, options?: Pick<ChatSelection, 'shouldRequestSupport'>) => void,
  onNewChat?: NoneToVoidFunction,
) {
  if (!getCanRequestAgentV2SupportFromList(items)) return false;
  const thread = findAgentV2SupportThread(items);
  if (thread) {
    openChat({ kind: 'thread', threadId: thread.id });
    return true;
  }
  onNewChat?.();
  openChat({ kind: 'new' }, { shouldRequestSupport: true });
  return true;
}

export function getCanRequestAgentV2SupportFromList(items?: readonly AgentThreadListItemV2[]) {
  return items !== undefined && getIsAgentV2SupportEntryVisible();
}
