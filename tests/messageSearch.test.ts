import { describe, expect, it } from 'vitest';
import {
  getMessageSearchText,
  searchMessages,
} from '../src/core/messageSearch';
import type { AppMessage } from '../src/core/types';

function user(id: string, content: string, extra: Partial<AppMessage> = {}): AppMessage {
  return { id, role: 'user', content, blocks: [], createdAt: 1, ...extra };
}

function assistant(
  id: string,
  text: string,
  extra: Partial<AppMessage> = {}
): AppMessage {
  return {
    id,
    role: 'assistant',
    content: text,
    blocks: [{ type: 'text', text }],
    createdAt: 2,
    status: 'done',
    ...extra,
  };
}

describe('getMessageSearchText', () => {
  it('includes user content, quote text, and quoted page title', () => {
    const message = user('u1', '问题', {
      quote: {
        text: '引用的原文',
        page: { title: '引用页面', url: 'https://example.com' },
      },
    });
    const text = getMessageSearchText(message);
    expect(text).toContain('问题');
    expect(text).toContain('引用的原文');
    expect(text).toContain('引用页面');
  });

  it('includes assistant text, thinking, and error, with content fallback', () => {
    const message: AppMessage = {
      id: 'a1',
      role: 'assistant',
      content: '回退内容',
      blocks: [
        { type: 'thinking', thinking: '思考过程' },
        { type: 'text', text: '回答正文' },
      ],
      createdAt: 2,
      status: 'error',
      error: '生成失败',
    };
    const text = getMessageSearchText(message);
    expect(text).toContain('思考过程');
    expect(text).toContain('回答正文');
    expect(text).toContain('生成失败');
    expect(text).not.toContain('回退内容');

    const fallback = getMessageSearchText({
      id: 'a2',
      role: 'assistant',
      content: '仅内容',
      blocks: [{ type: 'thinking', thinking: '只有思考' }],
      createdAt: 2,
    });
    expect(fallback).toContain('仅内容');
    expect(fallback).toContain('只有思考');
  });
});

describe('searchMessages', () => {
  it('finds matching messages in order and counts occurrences case-insensitively', () => {
    const messages: AppMessage[] = [
      user('u1', 'Graph 和 graph 的区别'),
      assistant('a1', '这是回答', { blocks: [{ type: 'text', text: '没有关键词' }] }),
      user('u2', '继续问'),
      assistant('a2', '另一个 GRAPH 回答，还有一个 graph'),
    ];
    expect(searchMessages(messages, '')).toEqual([]);
    expect(searchMessages(messages, '   ')).toEqual([]);
    expect(searchMessages(messages, 'graph')).toEqual([
      { messageId: 'u1', index: 0, count: 2 },
      { messageId: 'a2', index: 3, count: 2 },
    ]);
    expect(searchMessages(messages, '不存在')).toEqual([]);
  });

  it('searches quoted text and note/thinking content', () => {
    const messages: AppMessage[] = [
      user('u1', '请解释', {
        quote: {
          text: '关键术语',
          page: { title: '页面', url: 'https://example.com' },
        },
      }),
      {
        ...assistant('a1', ''),
        blocks: [{ type: 'thinking', thinking: '内部推理关键词' }],
      },
    ];
    expect(searchMessages(messages, '关键术语').map((m) => m.messageId)).toEqual([
      'u1',
    ]);
    expect(searchMessages(messages, '内部推理').map((m) => m.messageId)).toEqual([
      'a1',
    ]);
  });
});
