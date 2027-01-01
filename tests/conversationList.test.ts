import { describe, expect, it } from 'vitest';
import {
  collectConversationPages,
  searchConversations,
  sortConversationSummaries,
  toConversationSummary,
} from '../src/core/conversationList';
import type { ChatConversation } from '../src/core/types';

function makeConversation(
  id: string,
  overrides: Partial<ChatConversation> = {}
): ChatConversation {
  return {
    id,
    title: '对话',
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    ...overrides,
  };
}

describe('collectConversationPages', () => {
  it('collects quote pages and local tool page metadata, deduping by url without hash', () => {
    const conversation = makeConversation('c1', {
      messages: [
        {
          id: 'u1',
          role: 'user',
          content: '问题',
          blocks: [],
          createdAt: 1,
          quote: {
            text: '引用',
            page: { title: '文章 A', url: 'https://example.com/a#section' },
          },
        },
        {
          id: 'a1',
          role: 'assistant',
          content: '',
          createdAt: 2,
          blocks: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'get_current_page_content',
              input: {},
              resultMeta: {
                title: '文章 A（更新标题）',
                url: 'https://example.com/a',
              },
            },
            {
              type: 'tool_use',
              id: 't2',
              name: 'get_visible_page_context',
              input: {},
              resultMeta: {
                kind: 'page_visible',
                title: '文档 B',
                url: 'https://docs.example.com/b',
                progress: 10,
              },
            },
            {
              type: 'tool_use',
              id: 't3',
              name: 'bad',
              input: {},
              resultMeta: { title: '非网页', url: 'chrome://extensions' },
            },
          ],
        },
      ],
    });

    expect(collectConversationPages(conversation)).toEqual([
      { url: 'https://example.com/a', title: '文章 A（更新标题）' },
      { url: 'https://docs.example.com/b', title: '文档 B' },
    ]);
  });

  it('omits pages when a conversation has none', () => {
    const summary = toConversationSummary(makeConversation('c2'));
    expect(summary.pages).toBeUndefined();
    expect('pinned' in summary).toBe(false);
  });

  it('keeps pinned flag and pages in summaries', () => {
    const summary = toConversationSummary(
      makeConversation('c3', {
        pinned: true,
        messages: [
          {
            id: 'u1',
            role: 'user',
            content: '问题',
            blocks: [],
            createdAt: 1,
            quote: {
              text: '引用',
              page: { title: '页面', url: 'https://example.com' },
            },
          },
        ],
      })
    );
    expect(summary.pinned).toBe(true);
    expect(summary.pages).toEqual([
      { url: 'https://example.com/', title: '页面' },
    ]);
  });
});

describe('sortConversationSummaries', () => {
  it('puts pinned conversations first, then sorts by updatedAt descending', () => {
    const sorted = sortConversationSummaries([
      { id: 'old', title: 'old', createdAt: 1, updatedAt: 10 },
      { id: 'pinned-old', title: 'p', createdAt: 1, updatedAt: 5, pinned: true },
      { id: 'new', title: 'new', createdAt: 1, updatedAt: 20 },
      { id: 'pinned-new', title: 'p2', createdAt: 1, updatedAt: 8, pinned: true },
    ]);
    expect(sorted.map((item) => item.id)).toEqual([
      'pinned-new',
      'pinned-old',
      'new',
      'old',
    ]);
  });
});

describe('searchConversations', () => {
  it('matches title and message content with snippets', () => {
    const conversations = [
      makeConversation('title-match', {
        title: 'LangGraph 控制流教程',
        updatedAt: 3,
      }),
      makeConversation('content-match', {
        title: '普通标题',
        updatedAt: 2,
        messages: [
          {
            id: 'u1',
            role: 'user',
            content: '请解释一下 LangGraph 的控制流是怎么工作的',
            blocks: [],
            createdAt: 1,
          },
        ],
      }),
      makeConversation('unrelated', {
        title: '其他',
        updatedAt: 1,
        messages: [
          { id: 'u2', role: 'user', content: '你好', blocks: [], createdAt: 1 },
        ],
      }),
    ];

    const results = searchConversations(conversations, 'langgraph');
    expect(results.map((item) => item.id)).toEqual(['title-match', 'content-match']);
    expect(results[0]?.matchField).toBe('title');
    expect(results[1]?.matchField).toBe('message');
    expect(results[1]?.snippet).toContain('LangGraph');
  });

  it('matches quoted selection text and returns empty for blank queries', () => {
    const conversation = makeConversation('quote', {
      messages: [
        {
          id: 'u1',
          role: 'user',
          content: '解读以下内容：',
          blocks: [],
          createdAt: 1,
          quote: {
            text: '状态机与节点编排',
            page: { title: '页面', url: 'https://example.com' },
          },
        },
      ],
    });
    const results = searchConversations([conversation], '节点编排');
    expect(results).toHaveLength(1);
    expect(results[0]?.pages).toEqual([
      { url: 'https://example.com/', title: '页面' },
    ]);
    expect(searchConversations([conversation], '   ')).toEqual([]);
  });
});
