import type {
  ChatConversation,
  ConversationPage,
  ConversationSearchResult,
  ConversationSummary,
} from './types';

function normalizePageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 从会话消息中收集关联页面：
 * 用户消息的划词引用来源 + 本地页面工具结果里记录的页面 url/title。
 */
export function collectConversationPages(
  conversation: ChatConversation
): ConversationPage[] {
  const pages: ConversationPage[] = [];
  const byUrl = new Map<string, ConversationPage>();
  const add = (url: unknown, title: unknown) => {
    const normalized = normalizePageUrl(url);
    if (!normalized) return;
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const existing = byUrl.get(normalized);
    if (existing) {
      if (cleanTitle) existing.title = cleanTitle;
      return;
    }
    const page: ConversationPage = {
      url: normalized,
      ...(cleanTitle ? { title: cleanTitle } : {}),
    };
    byUrl.set(normalized, page);
    pages.push(page);
  };

  for (const message of conversation.messages) {
    if (message.role === 'user' && message.quote?.page) {
      add(message.quote.page.url, message.quote.page.title);
    }
    if (message.role !== 'assistant') continue;
    for (const block of message.blocks ?? []) {
      if (block.type !== 'tool_use') continue;
      const meta = block.resultMeta;
      if (!meta || !('url' in meta)) continue;
      add(meta.url, 'title' in meta ? meta.title : undefined);
    }
  }
  return pages;
}

export function toConversationSummary(
  conversation: ChatConversation
): ConversationSummary {
  const pages = collectConversationPages(conversation);
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    ...(conversation.pinned ? { pinned: true } : {}),
    ...(pages.length > 0 ? { pages } : {}),
  };
}

/** 置顶优先，其余按最后更新时间倒序。 */
export function sortConversationSummaries<T extends ConversationSummary>(
  list: T[]
): T[] {
  return list.slice().sort((a, b) => {
    const pinnedA = a.pinned ? 1 : 0;
    const pinnedB = b.pinned ? 1 : 0;
    if (pinnedA !== pinnedB) return pinnedB - pinnedA;
    return b.updatedAt - a.updatedAt;
  });
}

export function upsertConversationSummary(
  list: ConversationSummary[],
  conversation: ChatConversation
): ConversationSummary[] {
  const summary = toConversationSummary(conversation);
  return sortConversationSummaries([
    summary,
    ...list.filter((item) => item.id !== conversation.id),
  ]);
}

function makeSnippet(text: string, index: number, matchLength: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + matchLength + 60);
  const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${snippet}${end < text.length ? '…' : ''}`;
}

/** 按标题与消息正文搜索会话，返回带命中片段的摘要（置顶优先、按更新时间倒序）。 */
export function searchConversations(
  conversations: ChatConversation[],
  query: string
): ConversationSearchResult[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const results: ConversationSearchResult[] = [];
  for (const conversation of conversations) {
    let matchField: 'title' | 'message' | null = conversation.title
      .toLowerCase()
      .includes(needle)
      ? 'title'
      : null;
    let snippet: string | undefined;
    if (!matchField) {
      outer: for (const message of conversation.messages) {
        const candidates = [
          message.content,
          message.quote?.text ?? '',
          message.quote?.page?.title ?? '',
        ];
        for (const text of candidates) {
          if (!text) continue;
          const index = text.toLowerCase().indexOf(needle);
          if (index >= 0) {
            matchField = 'message';
            snippet = makeSnippet(text, index, needle.length);
            break outer;
          }
        }
      }
    }
    if (!matchField) continue;
    results.push({
      ...toConversationSummary(conversation),
      matchField,
      ...(snippet ? { snippet } : {}),
    });
  }
  return sortConversationSummaries(results);
}
