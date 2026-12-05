import { useEffect, useMemo, useState } from '../../../lib/teact/teact';

import type { AgentThreadListItemV2 } from '../../../api/agentV2/protocol/types';

import { getHasSecretPart } from '../../../util/secretPhrase';
import { callApi } from '../../../api';
import { AGENT_THREAD_LIST_PAGE_SIZE, compareAgentThreadListItems } from '../../agentV2/agentThreadListSections';

const CHATS_REQUEST_DELAY_MS = 250;

/**
 * The Agent's chats for the search. With an empty query these are the recent chats, pinned first, then by their last
 * activity: the list the Agent stores comes at once, the fresh one replaces it. A typed query asks the Agent's own
 * search and keeps the server's order.
 *
 * The request waits until the query stays the same for 250 ms. A change of the query cancels it, or drops its answer
 * once it is sent. The found chats show only under the query they were found for, so a query whose request is pending
 * or has failed has none. A failed request of the empty query leaves the recent chats as they are. Without the consent
 * to the Agent a typed query fails, so it finds no chats, while the recent chats come as they do with it.
 *
 * A query with a private key or a part of a secret phrase is never sent, so it has no found chats. The request goes
 * out without the user's confirmation, so a phrase typed word by word or edited stays on the device too.
 *
 * `areFoundChatsLoading` lasts until the request of a typed query is answered or fails, while the best match may
 * still come from a chat.
 */
export default function useSearchChats(query: string) {
  const [recentChats, setRecentChats] = useState<AgentThreadListItemV2[]>();
  const trimmedQuery = query.trim();
  const request = useMemo(() => ({
    query: trimmedQuery,
    hasSecret: Boolean(trimmedQuery) && getHasSecretPart(trimmedQuery),
  }), [trimmedQuery]);
  const [answer, setAnswer] = useState<{ request: typeof request; chats?: AgentThreadListItemV2[] }>();

  useEffect(() => {
    if (request.hasSecret) return undefined;

    const { query: requestedQuery } = request;
    let isCurrent = true;

    if (!requestedQuery) {
      void callApi('getAgentV2CachedThreads').then((threads) => {
        // A fresh list that came first is newer than the stored one
        if (isCurrent && threads) setRecentChats((current) => current ?? sortChats(threads));
      });
    }

    const timeout = window.setTimeout(async () => {
      const result = await callApi(
        'listAgentV2Threads',
        requestedQuery ? { query: requestedQuery } : { limit: AGENT_THREAD_LIST_PAGE_SIZE },
      );
      if (!isCurrent) return;

      if (requestedQuery) {
        setAnswer({ request, chats: result?.ok ? result.value.threads : undefined });
      } else if (result?.ok) {
        setRecentChats(sortChats(result.value.threads));
      }
    }, CHATS_REQUEST_DELAY_MS);

    return () => {
      isCurrent = false;
      window.clearTimeout(timeout);
    };
  }, [request]);

  const currentAnswer = answer?.request === request ? answer : undefined;
  return {
    recentChats,
    foundChats: currentAnswer?.chats,
    areFoundChatsLoading: Boolean(trimmedQuery) && !request.hasSecret && !currentAnswer,
  };
}

function sortChats(items: AgentThreadListItemV2[]) {
  return [...items].sort(compareAgentThreadListItems);
}
