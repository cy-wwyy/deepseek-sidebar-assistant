import type { AppMessage } from './types';

export type MessageSearchMatch = {
  messageId: string;
  /** 消息在会话中的下标。 */
  index: number;
  /** 该消息内命中的次数。 */
  count: number;
};

/** 提取一条消息中可供本会话搜索的可见文本。 */
export function getMessageSearchText(message: AppMessage): string {
  const parts: string[] = [];
  if (message.role === 'user') {
    parts.push(message.content);
    if (message.quote?.text) parts.push(message.quote.text);
    if (message.quote?.page?.title) parts.push(message.quote.page.title);
  } else {
    let hasTextBlock = false;
    for (const block of message.blocks ?? []) {
      if (block.type === 'text' && block.text) {
        parts.push(block.text);
        hasTextBlock = true;
      } else if (block.type === 'thinking' && block.thinking) {
        parts.push(block.thinking);
      }
    }
    if (!hasTextBlock && message.content) {
      parts.push(message.content);
    }
    if (message.error) parts.push(message.error);
  }
  return parts.filter(Boolean).join('\n');
}

function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  while (from <= text.length - needle.length) {
    const position = text.indexOf(needle, from);
    if (position < 0) break;
    count += 1;
    from = position + needle.length;
  }
  return count;
}

/** 在当前会话消息中查找包含关键词的消息（忽略大小写），按消息顺序返回。 */
export function searchMessages(
  messages: AppMessage[],
  query: string
): MessageSearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: MessageSearchMatch[] = [];
  messages.forEach((message, index) => {
    const count = countOccurrences(
      getMessageSearchText(message).toLowerCase(),
      needle
    );
    if (count > 0) {
      matches.push({ messageId: message.id, index, count });
    }
  });
  return matches;
}
