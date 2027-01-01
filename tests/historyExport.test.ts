import { describe, expect, it } from 'vitest';
import {
  conversationToMarkdown,
  conversationsToJson,
  safeFilename,
} from '../src/core/historyExport';
import type { ChatConversation } from '../src/core/types';

const conversation: ChatConversation = {
  id: 'c1',
  title: '测试/对话',
  createdAt: 1,
  updatedAt: 2,
  messages: [
    {
      id: 'u1',
      role: 'user',
      content: '请总结',
      blocks: [],
      createdAt: 1,
    },
    {
      id: 'a1',
      role: 'assistant',
      content: '结论',
      blocks: [
        {
          type: 'text',
          text: '这是结论。',
          citations: [
            {
              type: 'web_search_result_location',
              url: 'https://example.com',
              title: 'Example',
              cited_text: '结论',
            },
          ],
        },
      ],
      createdAt: 2,
      status: 'done',
    },
  ],
};

describe('history export', () => {
  it('exports a readable Markdown conversation with sources', () => {
    const markdown = conversationToMarkdown(conversation);
    expect(markdown).toContain('# 测试/对话');
    expect(markdown).toContain('## 用户');
    expect(markdown).toContain('这是结论。');
    expect(markdown).toContain('[Example](https://example.com)');
  });

  it('exports valid JSON', () => {
    const parsed = JSON.parse(conversationsToJson([conversation])) as {
      conversations: ChatConversation[];
    };
    expect(parsed.conversations).toHaveLength(1);
    expect(parsed.conversations[0]?.title).toBe('测试/对话');
  });

  it('creates safe file names', () => {
    expect(safeFilename('a/b:c*?')).toBe('a_b_c__');
    expect(safeFilename('   ')).toBe('deepseek-chat');
  });
});
