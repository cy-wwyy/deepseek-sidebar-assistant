import type { ChatConversation, Citation, TextBlock } from './types';

function citationsOf(conversation: ChatConversation): Citation[] {
  const seen = new Set<string>();
  const result: Citation[] = [];
  for (const message of conversation.messages) {
    if (message.role !== 'assistant') continue;
    for (const block of message.blocks ?? []) {
      if (block.type !== 'text') continue;
      for (const citation of (block as TextBlock).citations ?? []) {
        if (citation.url && !seen.has(citation.url)) {
          seen.add(citation.url);
          result.push(citation);
        }
      }
    }
  }
  return result;
}

function assistantText(conversation: ChatConversation): string {
  return conversation.messages
    .map((message) => {
      if (message.role === 'user') {
        const images = message.images?.length
          ? `\n\n[附带截图 ${message.images.length} 张]`
          : '';
        const quote = message.quote?.text.trim()
          ? `\n\n引用内容：\n\n${message.quote.text
              .trim()
              .split(/\r?\n/)
              .map((line) => `> ${line}`)
              .join('\n')}`
          : '';
        return `## 用户\n\n${message.content}${quote}${images}`;
      }
      const text = (message.blocks ?? [])
        .filter((block): block is TextBlock => block.type === 'text')
        .map((block) => block.text)
        .join('');
      return `## 助手\n\n${text || message.content}${message.error ? `\n\n> 错误：${message.error}` : ''}`;
    })
    .join('\n\n');
}

export function conversationToMarkdown(conversation: ChatConversation): string {
  const citations = citationsOf(conversation);
  const sources = citations.length
    ? `\n\n## 来源\n\n${citations
        .map(
          (citation, index) =>
            `${index + 1}. [${citation.title || citation.url}](${citation.url})`
        )
        .join('\n')}`
    : '';
  return `# ${conversation.title || '新对话'}\n\n导出时间：${new Date().toISOString()}\n\n${assistantText(conversation)}${sources}\n`;
}

export function conversationsToJson(conversations: ChatConversation[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'DeepSeek 侧边栏助手',
      conversations,
    },
    null,
    2
  );
}

export function safeFilename(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || 'deepseek-chat';
}
