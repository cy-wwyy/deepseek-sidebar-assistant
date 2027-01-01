import { describe, expect, it } from 'vitest';
import { buildDshExport } from '../src/core/dshExport';
import type { AppMessage, ChatConversation } from '../src/core/types';
import { readJsonEntry, readStoredZip } from './zipReader';

type DshFile = {
  id: string;
  file_name: string;
  file_size: number;
  is_image: boolean;
  export_path: string | null;
};

type DshFragment = {
  type: string;
  content?: string;
  results?: Array<{ url?: string; title?: string }>;
  files?: DshFile[];
};

type DshMessage = {
  id: number;
  parent_id: number | null;
  role: string;
  status: string;
  inserted_at: string;
  fragments: DshFragment[];
};

type DshSession = {
  id: string;
  title: string | null;
  current_message_id: number;
  inserted_at: string;
  messages: DshMessage[];
};

type DshIndexRow = { id: string; inserted_at: string; updated_at: string };

const NOW = new Date('2027-01-01T12:00:00.000Z');

function userMessage(
  id: string,
  content: string,
  overrides: Partial<AppMessage> = {}
): AppMessage {
  return {
    id,
    role: 'user',
    content,
    blocks: [],
    createdAt: 1000,
    ...overrides,
  };
}

function assistantMessage(
  id: string,
  overrides: Partial<AppMessage> = {}
): AppMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    blocks: [],
    createdAt: 2000,
    status: 'done',
    ...overrides,
  };
}

function conversation(
  id: string,
  messages: AppMessage[],
  overrides: Partial<ChatConversation> = {}
): ChatConversation {
  return {
    id,
    title: '测试对话',
    createdAt: 1000,
    updatedAt: 2000,
    messages,
    ...overrides,
  };
}

function parseSession(
  entries: Map<string, Uint8Array>,
  id: string
): DshSession {
  return readJsonEntry(entries, `chat_sessions/${id}.json`) as DshSession;
}

describe('buildDshExport', () => {
  it('writes manifest, index, and conversation files in DSH export format v3', () => {
    const { zip, filename, conversationCount, skippedConversations } =
      buildDshExport(
        [
          conversation('chat/one 1', [
            userMessage('u1', '请解释', {
              apiContent: '【当前网页】\n标题：示例\nURL：https://example.com\n\n用户问题：请解释',
              createdAt: 1000,
            }),
            assistantMessage('a1', {
              content: '结论',
              createdAt: 2000,
              blocks: [
                { type: 'thinking', thinking: '先看页面' },
                {
                  type: 'tool_use',
                  id: 'tool-1',
                  name: 'get_current_page_content',
                  input: {},
                  result: '页面正文',
                },
                {
                  type: 'text',
                  text: '结论正文',
                  citations: [
                    {
                      type: 'web_search_result_location',
                      url: 'https://example.com/source',
                      title: '来源 A',
                      cited_text: '引用',
                    },
                    {
                      type: 'web_search_result_location',
                      url: 'https://example.com/source',
                      title: '重复',
                      cited_text: '重复',
                    },
                    {
                      type: 'web_search_result_location',
                      url: 'javascript:alert(1)',
                      title: '不安全',
                      cited_text: 'x',
                    },
                  ],
                },
              ],
            }),
          ]),
        ],
        NOW
      );

    expect(filename).toBe('deepseek_data-2027-01-01.zip');
    expect(conversationCount).toBe(1);
    expect(skippedConversations).toBe(0);

    const entries = readStoredZip(zip);
    expect([...entries.keys()]).toEqual([
      'manifest.json',
      'chat_session_index.json',
      'chat_sessions/chat_one_1.json',
    ]);
    expect(readJsonEntry(entries, 'manifest.json')).toEqual({
      export_format_version: 3,
    });
    const index = readJsonEntry(
      entries,
      'chat_session_index.json'
    ) as DshIndexRow[];
    expect(index).toEqual([
      {
        id: 'chat_one_1',
        inserted_at: '1970-01-01T00:00:01.000Z',
        updated_at: '1970-01-01T00:00:02.000Z',
      },
    ]);

    const session = parseSession(entries, 'chat_one_1');
    expect(session.id).toBe('chat_one_1');
    expect(session.title).toBe('测试对话');
    expect(session.current_message_id).toBe(1);
    expect(session.inserted_at).toBe('1970-01-01T00:00:01.000Z');
    expect(session.messages).toHaveLength(2);
    expect(session.messages[0]).toMatchObject({
      id: 0,
      parent_id: null,
      role: 'USER',
      status: 'FINISHED',
      inserted_at: '1970-01-01T00:00:01.000Z',
    });
    expect(session.messages[0]?.fragments).toEqual([
      {
        type: 'REQUEST',
        content:
          '【当前网页】\n标题：示例\nURL：https://example.com\n\n用户问题：请解释',
      },
    ]);
    expect(session.messages[1]).toMatchObject({
      id: 1,
      parent_id: 0,
      role: 'ASSISTANT',
      status: 'FINISHED',
      inserted_at: '1970-01-01T00:00:02.000Z',
    });
    expect(session.messages[1]?.fragments).toEqual([
      { type: 'THINK', content: '先看页面' },
      { type: 'RESPONSE', content: '结论正文' },
      {
        type: 'READ_LINK',
        results: [
          { url: 'https://example.com/source', title: '来源 A' },
        ],
      },
    ]);
  });

  it('maps user screenshots to FILE fragments and image entries', () => {
    const imageBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const base64 = btoa(String.fromCharCode(...imageBytes));
    const conversationWithImages = conversation('conv-images', [
      userMessage('u1', '看截图', {
        createdAt: 1000,
        images: [
          {
            id: 'shot-1',
            fileId: 'remote-1',
            dataUrl: `data:image/png;base64,${base64}`,
            mediaType: 'image/png',
            name: '页面截图.png',
            createdAt: 999,
          },
          {
            id: 'shot-2',
            fileId: 'remote-2',
            dataUrl: 'not-a-valid-data-url',
            mediaType: 'image/png',
            name: '损坏.png',
            createdAt: 999,
          },
        ],
      }),
      assistantMessage('a1', {
        status: 'done',
        blocks: [{ type: 'text', text: '截图里是图表' }],
        createdAt: 2000,
      }),
    ]);

    const result = buildDshExport([conversationWithImages], NOW);
    expect(result.imageCount).toBe(1);
    expect(result.syntheticImageCount).toBe(1);
    const entries = readStoredZip(result.zip);
    const session = parseSession(entries, 'conv-images');
    const fileFragment = session.messages[0]?.fragments.find(
      (fragment) => fragment.type === 'FILE'
    );
    const files = fileFragment?.files ?? [];
    expect(files).toHaveLength(2);

    const stored = files[0]!;
    expect(stored).toMatchObject({
      file_name: '页面截图.png',
      file_size: imageBytes.length,
      is_image: true,
    });
    expect(stored.export_path).toMatch(
      /^chat_sessions\/conv-images_files\/[0-9a-f-]{36}_页面截图\.png$/
    );
    expect(stored.export_path?.startsWith(
      `chat_sessions/conv-images_files/${stored.id}_`
    )).toBe(true);
    expect(entries.get(stored.export_path!)).toEqual(imageBytes);

    const synthetic = files[1]!;
    expect(synthetic).toMatchObject({
      file_name: '损坏.png',
      is_image: true,
      export_path: null,
    });
    expect(
      [...entries.keys()].some(
        (name) => name.startsWith('chat_sessions/conv-images_files/') &&
          name !== stored.export_path
      )
    ).toBe(false);
  });

  it('falls back to formatted quote content and plain assistant content', () => {
    const { zip } = buildDshExport(
      [
        conversation('conv-quote', [
          userMessage('u1', '这句话什么意思？', {
            quote: {
              text: '原文片段',
              page: { title: '页面', url: 'https://example.com/page' },
            },
          }),
          assistantMessage('a1', {
            content: '旧版回答',
            blocks: [],
          }),
        ]),
      ],
      NOW
    );
    const entries = readStoredZip(zip);
    const session = parseSession(entries, 'conv-quote');
    const request = session.messages[0]?.fragments[0] as DshFragment;
    expect(request.type).toBe('REQUEST');
    expect(request.content).toContain('【当前网页】');
    expect(request.content).toContain('https://example.com/page');
    expect(request.content).toContain('原文片段');
    expect(request.content).toContain('这句话什么意思？');
    expect(session.messages[1]?.fragments).toEqual([
      { type: 'RESPONSE', content: '旧版回答' },
    ]);
  });

  it('maps incomplete and failed replies to DSH unfinished statuses', () => {
    const { zip } = buildDshExport(
      [
        conversation('conv-status', [
          userMessage('u1', '问题一', { createdAt: 1 }),
          assistantMessage('a1', {
            status: 'stopped',
            blocks: [{ type: 'text', text: '半截' }],
            createdAt: 2,
          }),
          userMessage('u2', '问题二', { createdAt: 3 }),
          assistantMessage('a2', {
            status: 'error',
            error: '网络错误',
            blocks: [],
            createdAt: 4,
          }),
          userMessage('u3', '问题三', { createdAt: 5 }),
          assistantMessage('a3', {
            status: 'streaming',
            blocks: [],
            createdAt: 6,
          }),
        ]),
      ],
      NOW
    );
    const entries = readStoredZip(zip);
    const session = parseSession(entries, 'conv-status');
    expect(
      session.messages
        .filter((message) => message.role === 'ASSISTANT')
        .map((message) => message.status)
    ).toEqual(['INCOMPLETE', 'FAILED', 'INCOMPLETE']);
    expect(session.messages[1]?.parent_id).toBe(0);
    expect(session.messages[2]?.parent_id).toBe(1);
    expect(session.current_message_id).toBe(5);
  });

  it('skips conversations without any user message and deduplicates safe ids', () => {
    const result = buildDshExport(
      [
        conversation('only-assistant', [
          assistantMessage('a1', { blocks: [{ type: 'text', text: '孤立' }] }),
        ]),
        conversation('', [userMessage('u1', '第一')]),
        conversation('', [userMessage('u2', '第二')]),
        conversation('a/b', [userMessage('u3', '斜杠')]),
        conversation('a b', [userMessage('u4', '空格')]),
      ],
      NOW
    );
    expect(result.conversationCount).toBe(4);
    expect(result.skippedConversations).toBe(1);
    const entries = readStoredZip(result.zip);
    const index = readJsonEntry(
      entries,
      'chat_session_index.json'
    ) as DshIndexRow[];
    const ids = index.map((row) => row.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toContain('a_b');
    expect(ids).toContain('a_b-2');
    for (const id of ids) {
      expect(entries.has(`chat_sessions/${id}.json`)).toBe(true);
    }
  });

  it('produces an importable empty archive when there are no conversations', () => {
    const result = buildDshExport([], NOW);
    expect(result.conversationCount).toBe(0);
    expect(result.zip.length).toBeGreaterThan(22);
    const entries = readStoredZip(result.zip);
    expect(result.filename).toBe('deepseek_data-2027-01-01.zip');
    expect(readJsonEntry(entries, 'manifest.json')).toEqual({
      export_format_version: 3,
    });
    expect(readJsonEntry(entries, 'chat_session_index.json')).toEqual([]);
  });
});
