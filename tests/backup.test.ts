import { describe, expect, it } from 'vitest';
import {
  BACKUP_APP_NAME,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  createBackup,
  parseBackupFile,
  planConversationImport,
  serializeBackup,
} from '../src/core/backup';
import type {
  ChatConversation,
  Excerpt,
  KnowledgeCard,
  ScreenshotAttachment,
  SettingsStatus,
} from '../src/core/types';

const card: KnowledgeCard = {
  id: 'card-1',
  title: '示例知识卡片',
  summary: '一句话概括核心结论。',
  points: ['要点一', '要点二'],
  question: '这个结论成立的前提是什么？',
  answer: '参考答案内容。',
  source: {
    kind: 'selection',
    text: '选中的原文片段',
    page: { title: '示例页面', url: 'https://example.com/a' },
    pageKey: 'https://example.com/a',
  },
  createdAt: 30,
  updatedAt: 31,
  review: {
    stage: 1,
    dueAt: 86400031,
    reviewCount: 1,
    rememberedCount: 1,
    lastReviewedAt: 31,
  },
};

const excerpt: Excerpt = {
  id: 'excerpt-1',
  text: '摘录原文第一行\n第二行',
  notes: [
    { id: 'note-1', text: '第一条笔记', createdAt: 16 },
    { id: 'note-2', text: '第二条笔记', createdAt: 17 },
  ],
  page: { title: '示例页面', url: 'https://example.com/a' },
  pageKey: 'https://example.com/a',
  createdAt: 15,
  updatedAt: 17,
};

const status: SettingsStatus = {
  configured: true,
  thinking: true,
  search: false,
  localTools: false,
  followUpSuggestions: false,
  customInstructions: '请先给出结论',
  promptTemplates: [
    { id: 'tpl-1', name: '总结', content: '总结要点' },
  ],
  translateTarget: '日本語',
  displayMode: 'floating',
  selectionToolbar: false,
  floatingIcon: true,
  translateCode: false,
  translateContext: true,
  translateContextChars: 1200,
  model: 'deepseek-flash',
};

const screenshot: ScreenshotAttachment = {
  id: 'img-1',
  fileId: 'file-1',
  dataUrl: 'data:image/png;base64,AQID',
  mediaType: 'image/png',
  name: '截图.png',
  createdAt: 3,
};

function conversation(
  id: string,
  overrides: Partial<ChatConversation> = {}
): ChatConversation {
  return {
    id,
    title: '测试对话',
    createdAt: 10,
    updatedAt: 20,
    messages: [
      {
        id: `${id}-u1`,
        role: 'user',
        content: '请解释',
        quote: {
          text: '选中的文字',
          page: { title: '页面标题', url: 'https://example.com/a' },
        },
        images: [screenshot],
        blocks: [],
        createdAt: 11,
      },
      {
        id: `${id}-a1`,
        role: 'assistant',
        content: '回答',
        blocks: [
          { type: 'thinking', thinking: '思考过程' },
          {
            type: 'text',
            text: '回答正文',
            citations: [
              {
                type: 'citation',
                url: 'https://example.com/source',
                title: '来源',
                cited_text: '引用',
              },
            ],
          },
          {
            type: 'tool_use',
            id: 'tool-1',
            name: 'search_current_page',
            input: { query: '关键词' },
            result: '结果',
            resultMeta: {
              kind: 'page_search',
              url: 'https://example.com/a',
              title: '页面标题',
              query: '关键词',
              totalMatches: 1,
              hasMore: false,
            },
          },
        ],
        createdAt: 12,
        status: 'done',
        meta: {
          model: 'deepseek-flash',
          thinking: true,
          search: false,
          usage: { inputTokens: 1200, outputTokens: 80 },
          toolRounds: 1,
          toolCalls: 2,
        },
      },
    ],
    ...overrides,
  };
}

describe('backup', () => {
  it('creates a complete backup of conversations and non-secret settings', () => {
    const backup = createBackup(
      [conversation('c1', { pinned: true })],
      status,
      {
        now: new Date('2027-01-01T00:00:00.000Z'),
        excerpts: [excerpt],
        cards: [card],
      }
    );
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.exportedAt).toBe('2027-01-01T00:00:00.000Z');
    expect(backup.settings).toEqual({
      thinking: true,
      search: false,
      localTools: false,
      followUpSuggestions: false,
      customInstructions: '请先给出结论',
      promptTemplates: [{ id: 'tpl-1', name: '总结', content: '总结要点' }],
      translateTarget: '日本語',
      ui: {
        displayMode: 'floating',
        selectionToolbar: false,
        floatingIcon: true,
        translateCode: false,
        translateContext: true,
        translateContextChars: 1200,
      },
    });
    expect(backup.conversations[0]?.pinned).toBe(true);
    expect(backup.excerpts).toEqual([excerpt]);
    expect(backup.cards).toEqual([card]);
    const serialized = serializeBackup(backup);
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('"configured"');
    expect(JSON.parse(serialized)).toMatchObject({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
    });
  });

  it('round-trips conversations, excerpts, and settings', () => {
    const original = conversation('c1', { pinned: true });
    const backup = createBackup([original], status, {
      excerpts: [excerpt],
      cards: [card],
    });
    const parsed = parseBackupFile(serializeBackup(backup));
    expect(parsed.legacy).toBe(false);
    expect(parsed.invalidConversations).toBe(0);
    expect(parsed.invalidExcerpts).toBe(0);
    expect(parsed.invalidCards).toBe(0);
    expect(parsed.conversations).toEqual([original]);
    expect(parsed.excerpts).toEqual([excerpt]);
    expect(parsed.cards).toEqual([card]);
    expect(parsed.settings).toEqual({
      thinking: true,
      search: false,
      localTools: false,
      followUpSuggestions: false,
      customInstructions: '请先给出结论',
      promptTemplates: [{ id: 'tpl-1', name: '总结', content: '总结要点' }],
      translateTarget: '日本語',
      displayMode: 'floating',
      selectionToolbar: false,
      floatingIcon: true,
      translateCode: false,
      translateContext: true,
      translateContextChars: 1200,
    });
  });

  it('keeps the source conversation unchanged and strips derived pages', () => {
    const original: ChatConversation = {
      ...conversation('c1'),
      pages: [{ url: 'https://derived.example', title: '派生页面' }],
    };
    const backup = createBackup([original], status);
    expect(backup.conversations[0]).not.toHaveProperty('pages');
    expect(original.pages).toHaveLength(1);
  });

  it('accepts legacy export-all JSON without settings', () => {
    const parsed = parseBackupFile(
      JSON.stringify({
        exportedAt: '2027-01-01T00:00:00.000Z',
        app: BACKUP_APP_NAME,
        conversations: [conversation('legacy')],
      })
    );
    expect(parsed.legacy).toBe(true);
    expect(parsed.settings).toBeNull();
    expect(parsed.invalidConversations).toBe(0);
    expect(parsed.invalidExcerpts).toBe(0);
    expect(parsed.excerpts).toEqual([]);
    expect(parsed.conversations[0]?.id).toBe('legacy');
  });

  it('rejects invalid top-level structures', () => {
    expect(() => parseBackupFile('')).toThrow(/为空/);
    expect(() => parseBackupFile('{')).toThrow(/JSON/);
    expect(() => parseBackupFile('[]')).toThrow(/格式无效/);
    expect(() => parseBackupFile('{"format":"other"}')).toThrow(/不是本扩展/);
    expect(() =>
      parseBackupFile(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 99,
          conversations: [],
        })
      )
    ).toThrow(/版本/);
    expect(() =>
      parseBackupFile(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION,
          settings: { thinking: true },
        })
      )
    ).toThrow(/缺少对话列表/);
    expect(() =>
      parseBackupFile(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION,
          conversations: [],
        })
      )
    ).toThrow(/没有可导入/);
    expect(() =>
      parseBackupFile(
        JSON.stringify({ app: '其他应用', conversations: [] })
      )
    ).toThrow(/不是本扩展/);
  });

  it('skips invalid and duplicate excerpts and counts them', () => {
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        settings: { search: true },
        conversations: [],
        excerpts: [
          excerpt,
          { ...excerpt, text: '   ' },
          { ...excerpt, page: { title: '坏页面', url: 'javascript:alert(1)' } },
          { ...excerpt },
          {
            ...excerpt,
            id: 'excerpt-2',
            notes: [
              { id: 'n1', text: '  有效笔记  ', createdAt: 20 },
              { id: 'n2', text: '   ', createdAt: 21 },
            ],
          },
        ],
      })
    );
    expect(parsed.excerpts.map((item) => item.id)).toEqual([
      'excerpt-1',
      'excerpt-2',
    ]);
    expect(parsed.excerpts[1]?.notes).toEqual([
      { id: 'n1', text: '有效笔记', createdAt: 20 },
    ]);
    expect(parsed.invalidExcerpts).toBe(3);
  });

  it('skips invalid and duplicate cards and counts them', () => {
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        settings: { search: true },
        conversations: [],
        cards: [
          card,
          { ...card, title: '   ' },
          { ...card, source: { kind: 'selection', text: '   ' } },
          { ...card },
          { ...card, id: 'card-2', points: ['  valid point  ', '   '] },
        ],
      })
    );
    expect(parsed.cards.map((item) => item.id)).toEqual([
      'card-1',
      'card-2',
    ]);
    expect(parsed.cards[1]?.points).toEqual(['valid point']);
    expect(parsed.invalidCards).toBe(3);
  });

  it('accepts a backup containing only cards', () => {
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        conversations: [],
        cards: [card],
      })
    );
    expect(parsed.conversations).toEqual([]);
    expect(parsed.excerpts).toEqual([]);
    expect(parsed.settings).toBeNull();
    expect(parsed.cards).toEqual([card]);
  });

  it('accepts a backup containing only excerpts', () => {
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        conversations: [],
        excerpts: [excerpt],
      })
    );
    expect(parsed.conversations).toEqual([]);
    expect(parsed.settings).toBeNull();
    expect(parsed.excerpts).toEqual([excerpt]);
  });

  it('enforces the backup size limit', () => {
    const raw = JSON.stringify({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      conversations: [],
      settings: { thinking: true },
    });
    expect(() => parseBackupFile(raw, raw.length - 1)).toThrow(/过大/);
    expect(() => parseBackupFile(raw, raw.length)).not.toThrow();
  });

  it('ignores API keys and unknown fields in backup settings', () => {
    const raw = JSON.stringify({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      conversations: [],
      settings: {
        apiKey: 'sk-secret-should-not-be-restored',
        thinking: true,
        search: 'yes',
        localTools: false,
        followUpSuggestions: true,
        customInstructions: '  请简洁  ',
        promptTemplates: [
          { id: 'tpl-1', name: ' 模板A ', content: ' 内容A ' },
          { id: 'tpl-1', name: '重复ID', content: '内容B' },
        ],
        translateTarget: '  English  ',
        ui: {
          displayMode: 'invalid-mode',
          selectionToolbar: true,
          translateContextChars: 900,
          apiKey: 'sk-nested',
        },
      },
    });
    const parsed = parseBackupFile(raw);
    expect(parsed.settings).toEqual({
      thinking: true,
      localTools: false,
      followUpSuggestions: true,
      customInstructions: '请简洁',
      promptTemplates: [
        { id: 'tpl-1', name: '模板A', content: '内容A' },
        { id: 'tpl-2', name: '重复ID', content: '内容B' },
      ],
      translateTarget: 'English',
      selectionToolbar: true,
      translateContextChars: 900,
    });
    expect(parsed.settings).not.toHaveProperty('apiKey');
  });

  it('skips invalid and duplicate conversations and counts them', () => {
    const valid = conversation('good');
    const duplicate = conversation('good');
    const missingMessages = {
      id: 'bad-1',
      title: '缺少消息',
      createdAt: 1,
      updatedAt: 2,
    };
    const badMessage = {
      ...conversation('bad-2'),
      messages: [{ id: 'x', role: 'system', content: 'x', blocks: [] }],
    };
    const duplicateMessageIds = {
      ...conversation('bad-3'),
      messages: [
        { id: 'dup', role: 'user', content: 'a', blocks: [], createdAt: 1 },
        { id: 'dup', role: 'user', content: 'b', blocks: [], createdAt: 2 },
      ],
    };
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        settings: { search: true },
        conversations: [
          valid,
          duplicate,
          missingMessages,
          badMessage,
          duplicateMessageIds,
          null,
        ],
      })
    );
    expect(parsed.conversations.map((item) => item.id)).toEqual(['good']);
    expect(parsed.invalidConversations).toBe(5);
    expect(parsed.settings).toEqual({ search: true });
  });

  it('sanitizes malformed blocks and attachments inside an otherwise valid conversation', () => {
    const raw = conversation('c1');
    const message = raw.messages[1];
    raw.messages[1] = {
      ...message!,
      blocks: [
        ...(message?.blocks ?? []),
        { type: 'text', text: 123 } as never,
        { type: 'unknown' } as never,
      ],
      status: 'not-a-status' as never,
    };
    raw.messages[0] = {
      ...raw.messages[0]!,
      images: [
        screenshot,
        { ...screenshot, id: 'bad-image', dataUrl: 'https://example.com/x.png' },
      ],
    };
    const parsed = parseBackupFile(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        settings: { thinking: false },
        conversations: [raw],
      })
    );
    const result = parsed.conversations[0]!;
    expect(result.messages[0]?.images).toEqual([screenshot]);
    expect(
      result.messages[1]?.blocks.some(
        (block) =>
          block.type === 'text' &&
          (block as { text?: unknown }).text === 123
      )
    ).toBe(false);
    expect(result.messages[1]?.blocks).toHaveLength(3);
    expect(result.messages[1]?.status).toBeUndefined();
  });
});

describe('planConversationImport', () => {
  it('merges by default, keeping existing conversations', () => {
    const existing = new Set(['a']);
    const plan = planConversationImport(
      [conversation('a'), conversation('b')],
      existing,
      false
    );
    expect(plan.toSave.map((item) => item.id)).toEqual(['b']);
    expect(plan.skippedExisting).toBe(1);
    expect(plan.overwritten).toBe(0);
  });

  it('overwrites same-id conversations when requested', () => {
    const plan = planConversationImport(
      [conversation('a'), conversation('b')],
      new Set(['a']),
      true
    );
    expect(plan.toSave.map((item) => item.id)).toEqual(['a', 'b']);
    expect(plan.skippedExisting).toBe(0);
    expect(plan.overwritten).toBe(1);
  });
});
