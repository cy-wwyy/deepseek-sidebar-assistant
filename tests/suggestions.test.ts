import { describe, expect, it } from 'vitest';
import {
  buildFollowUpConversationText,
  FOLLOW_UP_SYSTEM_PROMPT,
  parseFollowUpQuestions,
} from '../src/core/suggestions';
import type { AppMessage, ChatConversation } from '../src/core/types';

function user(id: string, content: string, extra: Partial<AppMessage> = {}): AppMessage {
  return { id, role: 'user', content, blocks: [], createdAt: 1, ...extra };
}

function assistant(id: string, text: string): AppMessage {
  return {
    id,
    role: 'assistant',
    content: text,
    blocks: [{ type: 'text', text }],
    createdAt: 2,
    status: 'done',
  };
}

describe('buildFollowUpConversationText', () => {
  it('includes recent context, quote context, and truncates long replies', () => {
    const longText = `长回答${'内容'.repeat(2500)}`;
    const conversation: ChatConversation = {
      id: 'c1',
      title: '测试',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        user('u1', '旧问题'),
        assistant('a1', '旧回答'),
        user('u2', '新问题', {
          quote: {
            text: '引用原文',
            page: { title: '文章标题', url: 'https://example.com' },
          },
        }),
        assistant('a2', longText),
        assistant('a3', '目标回复'),
      ],
    };
    const context = buildFollowUpConversationText(conversation, 'a2');
    expect(context).toContain('用户：新问题');
    expect(context).toContain('用户引用了页面「文章标题」的内容：引用原文');
    expect(context).toContain('助手：长回答');
    expect(context).toContain('…');
    expect(context).not.toContain('目标回复');
    expect(context.length).toBeLessThanOrEqual(6000);

    const fallback = buildFollowUpConversationText(conversation);
    expect(fallback).toContain('目标回复');
  });

  it('returns empty text when there is no usable assistant reply', () => {
    const empty: ChatConversation = {
      id: 'c2',
      title: '空',
      createdAt: 1,
      updatedAt: 2,
      messages: [user('u1', '只有问题')],
    };
    expect(buildFollowUpConversationText(empty)).toBe('');
    const emptyReply: ChatConversation = {
      ...empty,
      messages: [user('u1', '问题'), assistant('a1', '   ')],
    };
    expect(buildFollowUpConversationText(emptyReply)).toBe('');
    // 显式指定目标消息但找不到时不能退回到最后一条助手消息
    expect(
      buildFollowUpConversationText(
        { ...empty, messages: [user('u1', '问题'), assistant('a1', '回答')] },
        'missing-assistant-id'
      )
    ).toBe('');
  });
});

describe('parseFollowUpQuestions', () => {
  it('parses JSON arrays, code fences, and object questions', () => {
    expect(
      parseFollowUpQuestions('["问题一","问题二","问题三","问题四"]')
    ).toEqual(['问题一', '问题二', '问题三']);
    expect(
      parseFollowUpQuestions('```json\n["问题A","问题B","问题C"]\n```')
    ).toEqual(['问题A', '问题B', '问题C']);
    expect(
      parseFollowUpQuestions('{"questions":["甲","乙"]}')
    ).toEqual(['甲', '乙']);
  });

  it('falls back to numbered or bulleted lines and cleans results', () => {
    const raw = [
      '1. "第一条追问？"',
      '2、第二条追问？',
      '- 第三条追问？',
      '第三条追问？',
      '问题1',
    ].join('\n');
    expect(parseFollowUpQuestions(raw)).toEqual([
      '第一条追问？',
      '第二条追问？',
      '第三条追问？',
    ]);
    expect(parseFollowUpQuestions(`["${'长'.repeat(150)}"]`)[0]).toHaveLength(
      120
    );
    expect(parseFollowUpQuestions('')).toEqual([]);
    expect(parseFollowUpQuestions('不是数组也不是列表')).toEqual([
      '不是数组也不是列表',
    ]);
  });

  it('skips heading and lead-in lines in plain-text fallback', () => {
    const raw = [
      '推荐追问：',
      '以下是基于回答的追问：',
      'Follow-up questions:',
      '问题一？',
      '1. 问题二？',
      '- 问题三？',
    ].join('\n');
    expect(parseFollowUpQuestions(raw)).toEqual([
      '问题一？',
      '问题二？',
      '问题三？',
    ]);
  });

  it('prompts for three JSON questions and treats context as data', () => {
    expect(FOLLOW_UP_SYSTEM_PROMPT).toContain('3 个');
    expect(FOLLOW_UP_SYSTEM_PROMPT).toContain('JSON 字符串数组');
    expect(FOLLOW_UP_SYSTEM_PROMPT).toContain('仅作为资料');
  });
});
