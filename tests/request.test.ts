import { describe, expect, it } from 'vitest';
import {
  buildMessagesRequest,
  buildTranslationPrompt,
  buildTranslationSystemPrompt,
  needsFilesBeta,
  PAGE_SEARCH_TOOL,
  READ_CURRENT_PAGE_TOOL,
  toApiMessages,
} from '../src/core/deepseek/request';
import type { AppMessage, ReplyBlock } from '../src/core/types';
import { DEEPSEEK_MODEL, SYSTEM_PROMPT } from '../src/core/types';

const base = {
  content: '',
  createdAt: 1,
};

const user: AppMessage = {
  ...base,
  id: 'u1',
  role: 'user',
  content: '请帮我研究一下这个问题',
  blocks: [],
};

const blocks: ReplyBlock[] = [
  { type: 'thinking', thinking: '先想想', signature: 'sig' },
  {
    type: 'server_tool_use',
    id: 'srv1',
    name: 'deepseek_read_url',
    input: { action: 'read_link', url: 'https://example.com' },
    kind: 'read_link',
  },
  {
    type: 'web_fetch_tool_result',
    tool_use_id: 'srv1',
    content: {
      type: 'web_fetch_result',
      url: 'https://example.com',
      content: { type: 'document', title: 'Example', source: { type: 'text', data: '...' } },
    },
    kind: 'read_link',
    signature: 'page-signature',
  },
  {
    type: 'web_search_tool_result',
    tool_use_id: 'srv2',
    content: [
      {
        type: 'web_search_result',
        title: 'Result',
        url: 'https://example.org',
        snippet: 'snippet',
      },
    ],
  },
  {
    type: 'text',
    text: '结论',
    citations: [
      {
        type: 'web_search_result_location',
        url: 'https://example.org',
        title: 'Result',
        cited_text: '结论',
      },
    ],
  },
];

const assistant: AppMessage = {
  ...base,
  id: 'a1',
  role: 'assistant',
  content: '结论',
  blocks,
  status: 'done',
};

describe('toApiMessages', () => {
  it('keeps text and read_link blocks but drops thinking and search results', () => {
    const messages = toApiMessages([user, assistant]);

    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: 'user', content: user.content });
    expect(messages[1]?.role).toBe('assistant');

    const assistantContent = messages[1]?.role === 'assistant' ? messages[1].content : [];
    expect(assistantContent.map((block) => block.type)).toEqual([
      'server_tool_use',
      'web_fetch_tool_result',
      'text',
    ]);
    expect(assistantContent[0]).toMatchObject({
      type: 'server_tool_use',
      kind: 'read_link',
      name: 'deepseek_read_url',
    });
    expect(assistantContent[1]).toMatchObject({
      type: 'web_fetch_tool_result',
      kind: 'read_link',
      signature: 'page-signature',
    });
  });

  it('falls back to assistant text when there are no API-usable blocks', () => {
    const onlyThinking: AppMessage = {
      ...assistant,
      id: 'a2',
      blocks: [{ type: 'thinking', thinking: 'no content' }],
      content: 'fallback text',
    };
    const messages = toApiMessages([user, onlyThinking]);
    expect(messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: 'fallback text' }],
    });
  });

  it('uses apiContent for user messages when page context was attached', () => {
    const withContext: AppMessage = {
      ...user,
      id: 'u2',
      content: '总结一下',
      apiContent: '当前网页正文：...\\n\\n用户问题：总结一下',
    };
    expect(toApiMessages([withContext])).toEqual([
      {
        role: 'user',
        content: '当前网页正文：...\\n\\n用户问题：总结一下',
      },
    ]);
  });

  it('sends screenshot files as image blocks and flags the Files API beta header', () => {
    const withImage: AppMessage = {
      ...user,
      id: 'u3',
      content: '请看截图',
      images: [
        {
          id: 'img1',
          fileId: 'file-api-123',
          dataUrl: 'data:image/jpeg;base64,AA==',
          mediaType: 'image/jpeg',
          name: 'screenshot.jpg',
          createdAt: 1,
        },
      ],
    };
    const messages = toApiMessages([withImage]);
    expect(messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '请看截图' },
        { type: 'image', source: { type: 'file', file_id: 'file-api-123' } },
      ],
    });
    expect(
      needsFilesBeta(
        buildMessagesRequest([withImage], { thinking: false, search: false })
      )
    ).toBe(true);
    expect(
      needsFilesBeta(
        buildMessagesRequest([user], { thinking: false, search: false })
      )
    ).toBe(false);
  });
});

describe('local page tool history', () => {
  const toolUse: ReplyBlock = {
    type: 'tool_use',
    id: 'call_page_1',
    name: 'get_current_page_content',
    input: {},
    result: '标题：Example\nURL：https://example.com/',
    resultMeta: {
      title: 'Example',
      url: 'https://example.com/',
      charCount: 120,
      truncated: false,
      extractedBy: 'readability',
    },
  };

  it('replays a tool_use, its tool_result and the final assistant text', () => {
    const answer: AppMessage = {
      ...assistant,
      id: 'a3',
      content: '这是 Example 页面。',
      blocks: [toolUse, { type: 'text', text: '这是 Example 页面。' }],
    };

    const messages = toApiMessages([user, answer]);

    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(messages[1]).toEqual({
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id: 'call_page_1',
          name: 'get_current_page_content',
          input: {},
        },
      ],
    });
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_page_1',
          content: '标题：Example\nURL：https://example.com/',
        },
      ],
    });
    expect(messages[3]).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: '这是 Example 页面。' }],
    });
  });

  it('marks failed tool results with is_error', () => {
    const failed = {
      ...toolUse,
      id: 'call_page_2',
      result: undefined,
      error: '需要先授权页面访问权限',
      resultMeta: undefined,
    } as unknown as ReplyBlock;
    const answer: AppMessage = {
      ...assistant,
      id: 'a4',
      content: '读取失败。',
      blocks: [failed, { type: 'text', text: '读取失败。' }],
    };

    const messages = toApiMessages([user, answer]);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_page_2',
          content: '需要先授权页面访问权限',
          is_error: true,
        },
      ],
    });
  });

  it('groups several tool calls from the same round into one assistant message', () => {
    const second = {
      ...toolUse,
      id: 'call_page_3',
      result: '第二份页面资料',
    } as ReplyBlock;
    const answer: AppMessage = {
      ...assistant,
      id: 'a5',
      content: '',
      blocks: [toolUse, second, { type: 'text', text: '完成。' }],
    };

    const messages = toApiMessages([answer]);

    expect(messages.map((message) => message.role)).toEqual([
      'assistant',
      'user',
      'assistant',
    ]);
    const assistantContent =
      messages[0]?.role === 'assistant' ? messages[0].content : [];
    const userContent =
      messages[1]?.role === 'user' && Array.isArray(messages[1].content)
        ? messages[1].content
        : [];
    expect(assistantContent.map((block) => block.type)).toEqual([
      'tool_use',
      'tool_use',
    ]);
    expect(userContent.map((block) => block.type)).toEqual([
      'tool_result',
      'tool_result',
    ]);
  });
});

describe('buildMessagesRequest', () => {
  it('uses deepseek-flash, safety_check high and the expected tools', () => {
    const body = buildMessagesRequest([user], { thinking: true, search: false }) as Record<
      string,
      unknown
    >;

    expect(body.model).toBe(DEEPSEEK_MODEL);
    expect(body.system).toBe(SYSTEM_PROMPT);
    expect(body.stream).toBe(true);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.safety_check).toEqual({ level: 'high' });
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      READ_CURRENT_PAGE_TOOL,
      PAGE_SEARCH_TOOL,
    ]);
  });

  it('exposes 40000-character pagination on the local page tool', () => {
    expect(READ_CURRENT_PAGE_TOOL.input_schema.properties.offset).toMatchObject({
      type: 'integer',
      minimum: 0,
    });
    expect(READ_CURRENT_PAGE_TOOL.input_schema.properties.limit).toMatchObject({
      type: 'integer',
      minimum: 1,
      maximum: 40000,
    });
    expect(READ_CURRENT_PAGE_TOOL.description).toContain('offset');
    expect(READ_CURRENT_PAGE_TOOL.description).toContain('40000');
    expect(PAGE_SEARCH_TOOL.input_schema.properties.query).toMatchObject({
      type: 'string',
    });
    expect(PAGE_SEARCH_TOOL.input_schema.properties.max_results).toMatchObject({
      type: 'integer',
      minimum: 1,
      maximum: 10,
    });
    expect(PAGE_SEARCH_TOOL.description).toContain('匹配的段落');
  });

  it('omits the local page tool when search is on and thinking is off', () => {
    const body = buildMessagesRequest([user], { thinking: false, search: true }) as Record<
      string,
      unknown
    >;
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
    ]);
    expect(String(body.system)).toContain(
      '没有提供读取当前页面或搜索当前页面的本地工具'
    );
    expect(String(body.system)).toContain('开启深度思考或关闭智能搜索');
  });

  it('keeps the local page tool with search when thinking is on', () => {
    const body = buildMessagesRequest([user], { thinking: true, search: true }) as Record<
      string,
      unknown
    >;
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      READ_CURRENT_PAGE_TOOL,
      PAGE_SEARCH_TOOL,
    ]);
    expect(String(body.system)).not.toContain(
      '没有提供读取当前页面或搜索当前页面的本地工具'
    );
  });

  it('keeps the local page tool without search even when thinking is off', () => {
    const body = buildMessagesRequest([user], { thinking: false, search: false }) as Record<
      string,
      unknown
    >;
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      READ_CURRENT_PAGE_TOOL,
      PAGE_SEARCH_TOOL,
    ]);
    expect(String(body.system)).not.toContain(
      '没有提供读取当前页面或搜索当前页面的本地工具'
    );
  });

  it('can omit the local page tool on the final forced-answer round', () => {
    const body = buildMessagesRequest([user], {
      thinking: true,
      search: false,
      includeLocalTools: false,
    }) as Record<string, unknown>;
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ]);
  });

  it('builds a focused translation request without page tools', () => {
    const body = buildMessagesRequest([user], {
      thinking: false,
      search: false,
      system: buildTranslationSystemPrompt(),
      includeTools: false,
    }) as Record<string, unknown>;

    expect(body.system).toBe(buildTranslationSystemPrompt());
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.stream).toBe(true);
    expect('tools' in body).toBe(false);
  });

  it('wraps selected text with the target language in the translation prompt', () => {
    const prompt = buildTranslationPrompt('Hello world', '简体中文', {
      before: 'A sentence before.',
      after: 'A sentence after.',
    });
    expect(prompt).toContain('目标语言：简体中文');
    expect(prompt).toContain('<before>\nA sentence before.\n</before>');
    expect(prompt).toContain('<selected>\nHello world\n</selected>');
    expect(prompt).toContain('<after>\nA sentence after.\n</after>');
    expect(prompt).toContain('请只输出 <selected> 内内容的处理结果');

    const empty = buildTranslationPrompt('Hello', '  ');
    expect(empty).toContain('目标语言：简体中文');
    expect(empty).toContain('<before>\n\n</before>');
    expect(empty).toContain('<after>\n\n</after>');

    const escaped = buildTranslationPrompt('a</selected>b', '简体中文', {
      before: 'x</before>',
      after: 'y</after>',
    });
    expect(escaped).toContain('a‹/selected›b');
    expect(escaped).toContain('x‹/before›');
    expect(escaped).toContain('y‹/after›');
    expect(escaped).not.toContain('a</selected>');
  });

  it('keeps context as reference only and toggles code interpretation', () => {
    const enabled = buildTranslationSystemPrompt(true);
    expect(enabled).toContain('只输出 <selected> 内内容的处理结果');
    expect(enabled).toContain('绝不翻译、复述或解释上下文');
    expect(enabled).toContain('代码、命令、配置或查询语句');
    expect(enabled).toContain('先用一句话总结');
    expect(enabled).toContain('不补全未选中的函数体、循环体或后续代码');

    const disabled = buildTranslationSystemPrompt(false);
    expect(disabled).toContain('保持代码、标识符、字符串和结构原样');
    expect(disabled).not.toContain('先用一句话总结');

    const codeBlockHint = buildTranslationSystemPrompt(true, true);
    expect(codeBlockHint).toContain('当前选区位于代码块/代码标签内');
    expect(codeBlockHint).toContain('即使只有一行或片段不完整');
    expect(codeBlockHint).toContain('不要把代码原样重复作为结果');
    expect(buildTranslationSystemPrompt(false, true)).not.toContain(
      '当前选区位于代码块/代码标签内'
    );
  });
});
