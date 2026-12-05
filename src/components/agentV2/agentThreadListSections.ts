import type { AgentThreadListItemV2 } from '../../api/agentV2/protocol/types';
import type { LangFn } from '../../hooks/useLang';

import { formatFullDay, getDayStartAt } from '../../util/dateFormat';
import { formatAgentDigestDiscussionTitle, getAgentDaysAgo } from '../agent/helpers/agentDateFormat';

export interface AgentThreadListSection {
  key: string;
  title: string;
  items: AgentThreadListItemV2[];
}

// The server's page limit, by which the list reads its pages. The SDK stores the first page as the list it shows at
// once, so a first page read outside the list takes the same limit and stores the same chats.
export const AGENT_THREAD_LIST_PAGE_SIZE = 50;
const WEEK_DAYS = 7;

/** Pinned chats first, then the rest grouped by the day of their last activity, newest first, as on mobile */
export function buildAgentThreadListSections(
  items: AgentThreadListItemV2[],
  lang: LangFn,
  now = Date.now(),
): AgentThreadListSection[] {
  const sections: AgentThreadListSection[] = [];
  [...items].sort(compareAgentThreadListItems).forEach((item) => {
    const { isPinned, lastActivityAt } = item.thread;
    const key = isPinned ? 'pinned' : `day-${getDayStartAt(Date.parse(lastActivityAt))}`;
    let section = sections[sections.length - 1];
    if (section?.key !== key) {
      section = {
        key,
        title: isPinned ? lang('Pinned') : formatAgentThreadDay(lang, lastActivityAt, now),
        items: [],
      };
      sections.push(section);
    }
    section.items.push(item);
  });

  return sections;
}

/**
 * A live refresh reads only the first page. Chats that later pages brought in stay after it, so the list
 * neither shrinks under the reader nor loses its place.
 */
export function mergeAgentThreadListRefresh(current: AgentThreadListItemV2[], firstPage: AgentThreadListItemV2[]) {
  const firstPageIds = new Set(firstPage.map(({ thread }) => thread.id));
  return [...firstPage, ...current.filter(({ thread }) => !firstPageIds.has(thread.id))]
    .sort(compareAgentThreadListItems);
}

export function compareAgentThreadListItems(first: AgentThreadListItemV2, second: AgentThreadListItemV2) {
  if (Boolean(first.thread.isPinned) !== Boolean(second.thread.isPinned)) {
    return first.thread.isPinned ? -1 : 1;
  }

  return Date.parse(second.thread.lastActivityAt) - Date.parse(first.thread.lastActivityAt);
}

/** A digest's discussion goes by the digest's day until the user names it */
export function getAgentThreadOwnTitle(lang: LangFn, { thread }: AgentThreadListItemV2) {
  return thread.title || (thread.digest && formatAgentDigestDiscussionTitle(lang, thread.digest.windowEnd));
}

/** A chat without a title is named by its preview */
export function getAgentThreadTitle(lang: LangFn, item: AgentThreadListItemV2) {
  return getAgentThreadOwnTitle(lang, item) || item.preview || lang('New Chat');
}

/** Today and yesterday by name, the rest of the week by weekday, older days by date */
export function formatAgentThreadDay(lang: LangFn, timestamp: string, now = Date.now()) {
  const daysAgo = getAgentDaysAgo(timestamp, now);
  if (daysAgo <= 0) return lang('Today');
  if (daysAgo === 1) return lang('Yesterday');

  const langCode = lang.code ?? 'en';
  if (daysAgo < WEEK_DAYS) {
    const weekday = new Date(timestamp).toLocaleDateString(langCode, { weekday: 'long' });
    return weekday.charAt(0).toLocaleUpperCase(langCode) + weekday.slice(1);
  }

  return formatFullDay(langCode, timestamp);
}
