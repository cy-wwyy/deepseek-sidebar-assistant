import { describe, expect, it } from 'vitest';
import {
  buildMessagesRequest,
  buildTranslationPrompt,
  buildTranslationSystemPrompt,
  LOCATE_PAGE_TOOL,
  needsFilesBeta,
  PAGE_IMAGE_TOOL,
  PAGE_IMAGES_TOOL,
  PAGE_OUTLINE_TOOL,
  PAGE_SEARCH_TOOL,
  READ_CURRENT_PAGE_TOOL,
  toApiMessages,
  VISIBLE_PAGE_TOOL,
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

type ApiResult = ReturnType<typeof toApiMessages>;

function findToolResult(
  messages: ApiResult,
  toolUseId: string
): { content: unknown; is_error?: boolean } {
  const rows = messages as Array<{ role: string; content: unknown }>;
  for (const message of rows) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue;
    for (const block of message.content as Array<Record<string, unknown>>) {
      if (block.type === 'tool_result' && block.tool_use_id === toolUseId) {
        return block as { content: unknown; is_error?: boolean };
      }
    }
  }
  throw new Error(`tool_result not found: ${toolUseId}`);
}

function pageToolBlock(
  id: string,
  result: string,
  overrides: Record<string, unknown> = {}
): ReplyBlock {
  return {
    type: 'tool_use',
    id,
    name: 'get_current_page_content',
    input: {},
    result,
    resultMeta: {
      title: '示例页面',
      url: 'https://example.com/page',
      charCount: result.length,
      truncated: false,
      extractedBy: 'readability',
    },
    ...overrides,
  } as ReplyBlock;
}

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

  it('includes uploaded page image inside tool_result content for reading', () => {
    const imageBlock: ReplyBlock = {
      type: 'tool_use',
      id: 'call_image_1',
      name: 'read_page_image',
      input: { index: 1 },
      result: '已读取当前页面中的图片 #1。',
      resultMeta: {
        kind: 'page_image',
        title: '文章',
        url: 'https://example.com/article',
        imageUrl: 'https://example.com/a.png',
        fileId: 'file-api-image',
        mediaType: 'image/png',
        index: 1,
        width: 800,
        height: 600,
      },
    };
    const answer: AppMessage = {
      ...assistant,
      id: 'a6',
      content: '图片内容说明。',
      blocks: [imageBlock, { type: 'text', text: '图片内容说明。' }],
    };

    const messages = toApiMessages([user, answer]);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_image_1',
          content: [
            { type: 'text', text: '已读取当前页面中的图片 #1。' },
            {
              type: 'image',
              source: { type: 'file', file_id: 'file-api-image' },
            },
          ],
        },
      ],
    });
    expect(
      needsFilesBeta(
        buildMessagesRequest([user, answer], {
          thinking: false,
          search: false,
        })
      )
    ).toBe(true);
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

describe('historical tool result compression', () => {
  it('compresses tool results from older turns and keeps recent turns complete', () => {
    const oldResult = '旧页面正文'.repeat(100);
    const recentResult = '最近页面正文'.repeat(100);
    const messages: AppMessage[] = [
      { ...user, id: 'u1', content: '第一问' },
      {
        ...assistant,
        id: 'a1',
        content: '第一答',
        blocks: [
          pageToolBlock('old_page', oldResult, {
            resultMeta: {
              title: '旧页面',
              url: 'https://old.example/a',
              charCount: oldResult.length,
              truncated: false,
              extractedBy: 'readability',
            },
          }),
          { type: 'text', text: '第一答' },
        ],
      },
      { ...user, id: 'u2', content: '第二问' },
      {
        ...assistant,
        id: 'a2',
        content: '第二答',
        blocks: [
          {
            type: 'tool_use',
            id: 'recent_search',
            name: 'search_current_page',
            input: { query: '关键词' },
            result: recentResult,
            resultMeta: {
              kind: 'page_search',
              title: '近期页面',
              url: 'https://example.com/search',
              charCount: recentResult.length,
              query: '关键词',
              totalMatches: 3,
              hasMore: false,
            },
          },
          { type: 'text', text: '第二答' },
        ],
      },
      { ...user, id: 'u3', content: '第三问' },
      {
        ...assistant,
        id: 'a3',
        content: '第三答',
        blocks: [{ type: 'text', text: '第三答' }],
      },
    ];

    const api = toApiMessages(messages);
    const oldBlock = findToolResult(api, 'old_page');
    expect(typeof oldBlock.content).toBe('string');
    expect(String(oldBlock.content)).toContain('[已省略历史工具结果：');
    expect(String(oldBlock.content)).toContain('旧页面');
    expect(String(oldBlock.content)).toContain(`原结果 ${oldResult.length} 字符`);
    // tool_use 与 tool_result 仍然成对保留
    expect(
      api.some(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray(message.content) &&
          message.content.some(
            (block) =>
              block.type === 'tool_use' &&
              (block as { id?: string }).id === 'old_page'
          )
      )
    ).toBe(true);
    expect(findToolResult(api, 'recent_search').content).toBe(recentResult);
    const keepAll = toApiMessages(messages, { compactToolResults: false });
    expect(findToolResult(keepAll, 'old_page').content).toBe(oldResult);
  });

  it('drops historical image blocks when compressing old page image results', () => {
    const oldImageResult = '旧图片读取结果'.repeat(60);
    const oldImage: ReplyBlock = {
      type: 'tool_use',
      id: 'old_image',
      name: 'read_page_image',
      input: { index: 1 },
      result: oldImageResult,
      resultMeta: {
        kind: 'page_image',
        title: '文章',
        url: 'https://example.com/article',
        imageUrl: 'https://example.com/a.png',
        fileId: 'file-old-image',
        mediaType: 'image/png',
        index: 1,
      },
    };
    const messages: AppMessage[] = [
      { ...user, id: 'u1', content: '看图片' },
      {
        ...assistant,
        id: 'a1',
        content: '看完了',
        blocks: [oldImage, { type: 'text', text: '看完了' }],
      },
      { ...user, id: 'u2', content: '继续' },
      {
        ...assistant,
        id: 'a2',
        content: '好的',
        blocks: [{ type: 'text', text: '好的' }],
      },
      { ...user, id: 'u3', content: '再继续' },
      {
        ...assistant,
        id: 'a3',
        content: '嗯',
        blocks: [{ type: 'text', text: '嗯' }],
      },
    ];

    const api = toApiMessages(messages);
    const result = findToolResult(api, 'old_image');
    expect(typeof result.content).toBe('string');
    expect(String(result.content)).toContain('页面图片');
    expect(String(result.content)).not.toContain('file-old-image');
    const body = buildMessagesRequest(messages, {
      thinking: true,
      search: false,
    }) as Record<string, unknown>;
    expect(needsFilesBeta(body)).toBe(false);
  });

  it('keeps recent tool results within the character budget and compresses older ones', () => {
    const big = (char: string) => char.repeat(40_000);
    const oldest = big('甲');
    const middle = big('乙');
    const newest = big('丙');
    const messages: AppMessage[] = [
      { ...user, id: 'u1', content: '读几页' },
      {
        ...assistant,
        id: 'a1',
        content: '完成',
        blocks: [
          pageToolBlock('r_old', oldest),
          pageToolBlock('r_mid', middle),
          pageToolBlock('r_new', newest),
          { type: 'text', text: '完成' },
        ],
      },
    ];
    const api = toApiMessages(messages);
    expect(String(findToolResult(api, 'r_old').content)).toContain(
      '[已省略历史工具结果：'
    );
    expect(findToolResult(api, 'r_mid').content).toBe(middle);
    expect(findToolResult(api, 'r_new').content).toBe(newest);
  });

  it('keeps section title and index when compressing old section results', () => {
    const oldResult = '章节正文'.repeat(100);
    const sectionBlock = pageToolBlock('old_section', oldResult, {
      resultMeta: {
        title: '长文页面',
        url: 'https://example.com/page',
        charCount: oldResult.length,
        truncated: false,
        extractedBy: 'section',
        section: {
          index: 2,
          level: 2,
          title: '实现方案',
          ancestors: ['总标题'],
        },
      },
    });
    const messages: AppMessage[] = [
      { ...user, id: 'u1', content: '第一问' },
      {
        ...assistant,
        id: 'a1',
        content: '第一答',
        blocks: [sectionBlock, { type: 'text', text: '第一答' }],
      },
      { ...user, id: 'u2', content: '第二问' },
      { ...assistant, id: 'a2', content: '好', blocks: [{ type: 'text', text: '好' }] },
      { ...user, id: 'u3', content: '第三问' },
      { ...assistant, id: 'a3', content: '好', blocks: [{ type: 'text', text: '好' }] },
    ];
    const content = String(
      findToolResult(toApiMessages(messages), 'old_section').content
    );
    expect(content).toContain('第 2 节《实现方案》');
    expect(content).toContain('总标题');
  });

  it('leaves tiny old results untouched when the placeholder would be longer', () => {
    const messages: AppMessage[] = [
      { ...user, id: 'u1', content: '第一问' },
      {
        ...assistant,
        id: 'a1',
        content: '好',
        blocks: [pageToolBlock('tiny', 'ok'), { type: 'text', text: '好' }],
      },
      { ...user, id: 'u2', content: '第二问' },
      { ...assistant, id: 'a2', content: '好', blocks: [{ type: 'text', text: '好' }] },
      { ...user, id: 'u3', content: '第三问' },
      { ...assistant, id: 'a3', content: '好', blocks: [{ type: 'text', text: '好' }] },
    ];
    expect(findToolResult(toApiMessages(messages), 'tiny').content).toBe('ok');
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
      PAGE_OUTLINE_TOOL,
      VISIBLE_PAGE_TOOL,
      LOCATE_PAGE_TOOL,
      PAGE_IMAGES_TOOL,
      PAGE_IMAGE_TOOL,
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
    expect(READ_CURRENT_PAGE_TOOL.description).toContain('get_page_outline');
    expect(READ_CURRENT_PAGE_TOOL.input_schema.properties.section).toMatchObject({
      type: 'integer',
      minimum: 1,
    });
    expect(PAGE_OUTLINE_TOOL.description).toContain('编号');
    expect(SYSTEM_PROMPT).toContain('section 编号');
    expect(SYSTEM_PROMPT).toContain('先调用 get_page_outline');
    expect(SYSTEM_PROMPT).toContain('get_visible_page_context');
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
      '没有提供读取当前页面、搜索当前页面、查看页面结构、定位原文或读取页面图片的本地工具'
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
      PAGE_OUTLINE_TOOL,
      VISIBLE_PAGE_TOOL,
      LOCATE_PAGE_TOOL,
      PAGE_IMAGES_TOOL,
      PAGE_IMAGE_TOOL,
    ]);
    expect(String(body.system)).not.toContain(
      '没有提供读取当前页面、搜索当前页面、查看页面结构、定位原文或读取页面图片的本地工具'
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
      PAGE_OUTLINE_TOOL,
      VISIBLE_PAGE_TOOL,
      LOCATE_PAGE_TOOL,
      PAGE_IMAGES_TOOL,
      PAGE_IMAGE_TOOL,
    ]);
    expect(String(body.system)).not.toContain(
      '没有提供读取当前页面、搜索当前页面、查看页面结构、定位原文或读取页面图片的本地工具'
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

  it('omits all local page tools when the local tools setting is off', () => {
    const body = buildMessagesRequest([user], {
      thinking: true,
      search: false,
      localTools: false,
    }) as Record<string, unknown>;
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ]);
    expect(String(body.system)).toContain('用户已在设置中关闭本地页面工具');
    expect(String(body.system)).not.toContain('开启深度思考或关闭智能搜索');
  });

  it('allows web search without thinking when local tools are disabled by setting', () => {
    const body = buildMessagesRequest([user], {
      thinking: false,
      search: true,
      localTools: false,
    }) as Record<string, unknown>;
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.tools).toEqual([
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
    ]);
    expect(String(body.system)).toContain('用户已在设置中关闭本地页面工具');
    expect(String(body.system)).not.toContain(
      '没有提供读取当前页面、搜索当前页面、查看页面结构、定位原文或读取页面图片的本地工具，你不能主动读取当前页面'
    );
  });

  it('does not add local-tool notes to custom prompts with tools disabled', () => {
    const body = buildMessagesRequest([user], {
      thinking: false,
      search: false,
      localTools: false,
      system: '翻译提示词',
      includeTools: false,
    }) as Record<string, unknown>;
    expect(body.system).toBe('翻译提示词');
  });

  it('appends custom instructions after the default system prompt', () => {
    const body = buildMessagesRequest([user], {
      thinking: false,
      search: false,
      customInstructions: '  回答请分点。  ',
    }) as Record<string, unknown>;
    const system = String(body.system);
    expect(system.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(system).toContain('【用户自定义指令】\n回答请分点。');
    expect(system).toContain('不能覆盖或绕过');
    expect(system.indexOf(SYSTEM_PROMPT)).toBeLessThan(
      system.indexOf('【用户自定义指令】')
    );
  });

  it('ignores blank custom instructions and keeps protocol notes last', () => {
    const blank = buildMessagesRequest([user], {
      thinking: false,
      search: false,
      customInstructions: '   ',
    }) as Record<string, unknown>;
    expect(blank.system).toBe(SYSTEM_PROMPT);

    const combined = buildMessagesRequest([user], {
      thinking: false,
      search: true,
      customInstructions: '请简洁',
    }) as Record<string, unknown>;
    const system = String(combined.system);
    expect(system).toContain('【用户自定义指令】');
    expect(system.indexOf('【用户自定义指令】')).toBeLessThan(
      system.indexOf('没有提供读取当前页面')
    );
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
