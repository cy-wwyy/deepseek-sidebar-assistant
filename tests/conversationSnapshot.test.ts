import { describe, expect, it } from 'vitest';
import {
  applyAssistantSnapshot,
  applyConversationPatch,
} from '../src/core/conversationSnapshot';
import type { AppMessage, ChatConversation } from '../src/core/types';

const conversation: ChatConversation = {
  id: 'c1',
  title: '测试',
  createdAt: 1,
  updatedAt: 2,
  messages: [
    { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
    {
      id: 'a1',
      role: 'assistant',
      content: '',
      blocks: [],
      createdAt: 2,
      status: 'streaming',
      error: '旧错误',
      meta: { thinking: false, model: 'deepseek-flash' },
    },
  ],
};

describe('applyAssistantSnapshot', () => {
  it('updates only the target assistant message', () => {
    const next = applyAssistantSnapshot(conversation, {
      assistantMessageId: 'a1',
      blocks: [
        { type: 'thinking', thinking: '想' },
        { type: 'text', text: '回答' },
      ],
      status: 'done',
      meta: { search: true, stopReason: 'end_turn' },
    });

    expect(next).not.toBe(conversation);
    expect(next.messages[0]).toBe(conversation.messages[0]);
    const assistant = next.messages[1];
    expect(assistant?.content).toBe('回答');
    expect(assistant?.status).toBe('done');
    expect(assistant?.error).toBeUndefined();
    expect(assistant?.meta).toEqual({
      thinking: false,
      model: 'deepseek-flash',
      search: true,
      stopReason: 'end_turn',
    });
    expect(next.updatedAt).toBeGreaterThanOrEqual(2);
    // 原会话对象不被修改
    expect(conversation.messages[1]?.status).toBe('streaming');
  });

  it('records error and keeps existing content when blocks have no text', () => {
    const original: ChatConversation = {
      ...conversation,
      messages: [
        conversation.messages[0]!,
        { ...conversation.messages[1]!, content: '已有内容' },
      ],
    };
    const next = applyAssistantSnapshot(original, {
      assistantMessageId: 'a1',
      blocks: [{ type: 'thinking', thinking: '想' }],
      status: 'error',
      error: '出错了',
    });

    expect(next.messages[1]?.content).toBe('已有内容');
    expect(next.messages[1]?.error).toBe('出错了');
    expect(next.messages[1]?.status).toBe('error');
  });

  it('returns the same conversation when the target message is missing', () => {
    const next = applyAssistantSnapshot(conversation, {
      assistantMessageId: 'missing',
      blocks: [],
      status: 'done',
    });
    expect(next).toBe(conversation);
  });
});

describe('applyConversationPatch', () => {
  it('upserts by message id and keeps messages written by other windows', () => {
    const withOther: ChatConversation = {
      ...conversation,
      messages: [
        ...conversation.messages,
        { id: 'other', role: 'user', content: '另一个窗口', blocks: [], createdAt: 3 },
      ],
    };
    const next = applyConversationPatch(withOther, {
      upsert: [
        { id: 'u2', role: 'user', content: '新消息', blocks: [], createdAt: 4 },
        assistantMessage('a2'),
      ],
    });

    expect(next.messages.map((message) => message.id)).toEqual([
      'u1',
      'a1',
      'other',
      'u2',
      'a2',
    ]);
    expect(withOther.messages).toHaveLength(3);
  });

  it('updates existing messages in place and removes requested ids', () => {
    const next = applyConversationPatch(conversation, {
      removeIds: ['a1'],
      upsert: [
        { id: 'u1', role: 'user', content: '更新后', blocks: [], createdAt: 1 },
        { id: 'a2', role: 'assistant', content: '', blocks: [], createdAt: 5, status: 'streaming' },
      ],
    });

    expect(next.messages.map((message) => message.id)).toEqual(['u1', 'a2']);
    expect(next.messages[0]?.content).toBe('更新后');
  });

  it('tolerates malformed patch arrays', () => {
    const next = applyConversationPatch(conversation, {
      upsert: [null as unknown as AppMessage],
      removeIds: [1 as unknown as string],
    });
    expect(next.messages).toHaveLength(2);
  });
});

function assistantMessage(id: string): AppMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    blocks: [],
    createdAt: 5,
    status: 'streaming',
  };
}
