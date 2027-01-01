/* @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppMessage,
  ChatConversation,
  ConversationSearchResult,
  ConversationSummary,
  Excerpt,
  KnowledgeCard,
  PendingSelection,
  SettingsStatus,
} from '../src/core/types';
import { readJsonEntry, readStoredZip } from './zipReader';

const mocks = vi.hoisted(() => {
  const settings: SettingsStatus = {
    configured: true,
    thinking: false,
    search: false,
    localTools: true,
    followUpSuggestions: true,
    customInstructions: '',
    promptTemplates: [],
    translateTarget: '简体中文',
    displayMode: 'sidepanel',
    selectionToolbar: true,
    floatingIcon: true,
    translateCode: true,
    translateContext: true,
    translateContextChars: 800,
    model: 'deepseek-flash',
  };
  const chatPost = vi.fn();
  return {
    settings,
    chatPost,
    connectChatPort: vi.fn(
      (
        _onMessage: (message: unknown) => void,
        _onDisconnect?: () => void
      ) => ({
        post: (message: unknown) => chatPost(message),
        close: vi.fn(),
      })
    ),
    getSettingsStatus: vi.fn(async (): Promise<SettingsStatus> => settings),
    saveSettings: vi.fn(async (): Promise<SettingsStatus> => settings),
    clearApiKey: vi.fn(async (): Promise<SettingsStatus> => settings),
    testConnection: vi.fn(async () => ({ ok: true })),
    openOptionsPage: vi.fn(async () => true),
    listConversations: vi.fn(async (): Promise<ConversationSummary[]> => []),
    getConversation: vi.fn(
      async (_id: string): Promise<ChatConversation | null> => null
    ),
    saveConversation: vi.fn(async (_conversation: ChatConversation) => true),
    patchConversation: vi.fn(
      async (_id: string, _patch: unknown): Promise<boolean> => true
    ),
    deleteConversation: vi.fn(async (_id: string) => true),
    getAllConversations: vi.fn(async (): Promise<ChatConversation[]> => []),
    clearAllConversations: vi.fn(async () => true),
    restoreBackup: vi.fn(async (_raw: string, _overwrite: boolean) => ({
      imported: 0,
      overwritten: 0,
      skippedExisting: 0,
      invalid: 0,
      settingsRestored: false,
      excerptsImported: 0,
      excerptsOverwritten: 0,
      excerptsSkippedExisting: 0,
      invalidExcerpts: 0,
      cardsImported: 0,
      cardsOverwritten: 0,
      cardsSkippedExisting: 0,
      invalidCards: 0,
    })),
    listExcerpts: vi.fn(async (): Promise<Excerpt[]> => []),
    listCards: vi.fn(async (): Promise<KnowledgeCard[]> => []),
    generateCard: vi.fn(async (): Promise<KnowledgeCard> => ({
      id: 'card-1',
      title: '示例卡片',
      summary: '摘要',
      points: ['要点'],
      question: '问题？',
      answer: '答案',
      source: { kind: 'conversation', text: '回答', conversationId: 'c', messageId: 'a1' },
      createdAt: 1,
      updatedAt: 1,
      review: { stage: 0, dueAt: 1, reviewCount: 0, rememberedCount: 0 },
    })),
    generateFollowUps: vi.fn(
      async (
        _conversationId: string,
        _assistantMessageId?: string
      ): Promise<{ questions: string[] }> => ({ questions: [] })
    ),
    takePendingSelection: vi.fn(async (): Promise<PendingSelection | null> => null),
    getLastConversationId: vi.fn(async (): Promise<string | null> => null),
    setLastConversationId: vi.fn(async (_id: string | null) => true),
    searchConversations: vi.fn(
      async (_query: string): Promise<ConversationSearchResult[]> => []
    ),
    renameConversation: vi.fn(async (_id: string, _title: string) => true),
    setConversationPinned: vi.fn(async (_id: string, _pinned: boolean) => true),
    openPages: vi.fn(async (_urls: string[]) => ({ opened: 1 })),
    captureScreenshot: vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AA==',
    })),
    uploadScreenshot: vi.fn(async () => ({
      fileId: 'file-1',
      mediaType: 'image/jpeg',
    })),
    downloadText: vi.fn(),
    downloadBytes: vi.fn(),
    storageGet: vi.fn(
      async (_keys: string | string[]): Promise<Record<string, unknown>> => ({})
    ),
    storageSet: vi.fn(async (_items: Record<string, unknown>) => undefined),
    storageRemove: vi.fn(async (_keys: string | string[]) => undefined),
  };
});

vi.mock('../src/core/rpc', () => ({
  connectChatPort: mocks.connectChatPort,
  getSettingsStatus: mocks.getSettingsStatus,
  saveSettings: mocks.saveSettings,
  clearApiKey: mocks.clearApiKey,
  testConnection: mocks.testConnection,
  openOptionsPage: mocks.openOptionsPage,
  listConversations: mocks.listConversations,
  getConversation: mocks.getConversation,
  saveConversation: mocks.saveConversation,
  patchConversation: mocks.patchConversation,
  deleteConversation: mocks.deleteConversation,
  getAllConversations: mocks.getAllConversations,
  clearAllConversations: mocks.clearAllConversations,
  listExcerpts: mocks.listExcerpts,
  listCards: mocks.listCards,
  generateCard: mocks.generateCard,
  restoreBackup: mocks.restoreBackup,
  generateFollowUps: mocks.generateFollowUps,
  takePendingSelection: mocks.takePendingSelection,
  getLastConversationId: mocks.getLastConversationId,
  setLastConversationId: mocks.setLastConversationId,
  searchConversations: mocks.searchConversations,
  renameConversation: mocks.renameConversation,
  setConversationPinned: mocks.setConversationPinned,
  openPages: mocks.openPages,
  captureScreenshot: mocks.captureScreenshot,
  uploadScreenshot: mocks.uploadScreenshot,
}));

vi.mock('../src/core/download', () => ({
  downloadText: mocks.downloadText,
  downloadBytes: mocks.downloadBytes,
}));

import { useSidebarStore } from '../src/ui/store';

function assistantMessage(
  id: string,
  overrides: Partial<AppMessage> = {}
): AppMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    blocks: [],
    createdAt: 2,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.storageGet.mockResolvedValue({});
  mocks.storageSet.mockResolvedValue(undefined);
  mocks.storageRemove.mockResolvedValue(undefined);
  mocks.getConversation.mockResolvedValue(null);
  mocks.listConversations.mockResolvedValue([]);
  mocks.takePendingSelection.mockResolvedValue(null);
  mocks.getSettingsStatus.mockResolvedValue(mocks.settings);
  mocks.getAllConversations.mockResolvedValue([]);
  mocks.restoreBackup.mockResolvedValue({
    imported: 0,
    overwritten: 0,
    skippedExisting: 0,
    invalid: 0,
    settingsRestored: false,
    excerptsImported: 0,
    excerptsOverwritten: 0,
    excerptsSkippedExisting: 0,
    invalidExcerpts: 0,
    cardsImported: 0,
    cardsOverwritten: 0,
    cardsSkippedExisting: 0,
    invalidCards: 0,
  });
  mocks.listExcerpts.mockResolvedValue([]);
  mocks.listCards.mockResolvedValue([]);
  mocks.generateFollowUps.mockResolvedValue({ questions: [] });
  mocks.saveConversation.mockResolvedValue(true);
  mocks.patchConversation.mockResolvedValue(true);
  mocks.getLastConversationId.mockResolvedValue(null);
  mocks.setLastConversationId.mockResolvedValue(true);
  mocks.renameConversation.mockResolvedValue(true);
  mocks.setConversationPinned.mockResolvedValue(true);
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: mocks.storageGet,
        set: mocks.storageSet,
        remove: mocks.storageRemove,
      },
    },
    tabs: { query: vi.fn(async () => []) },
  });
  useSidebarStore.setState({
    ready: false,
    settings: null,
    conversations: [],
    activeId: null,
    active: null,
    draft: '',
    quote: null,
    streaming: false,
    requestId: null,
    streamConversationId: null,
    streamBlockIndex: {},
    toast: null,
    followUps: [],
    screenshot: null,
    screenshotLoading: false,
    queuedPending: null,
    focusTick: 0,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('retryAssistant', () => {
  it('replaces the failed assistant message and replays history before it', async () => {
    const failed: ChatConversation = {
      id: 'chat-1',
      title: '测试对话',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '你好', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'error', error: '网络错误' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      conversations: [
        { id: 'chat-1', title: '测试对话', createdAt: 1, updatedAt: 2 },
      ],
      activeId: 'chat-1',
      active: failed,
      draft: '保留草稿',
    });

    await useSidebarStore.getState().retryAssistant();

    expect(mocks.chatPost).toHaveBeenCalledTimes(1);
    const posted = mocks.chatPost.mock.calls[0]?.[0] as {
      type: string;
      conversationId: string;
      assistantMessageId: string;
      messages: AppMessage[];
    };
    expect(posted.type).toBe('chat:start');
    expect(posted.conversationId).toBe('chat-1');
    // 失败的 assistant 消息不进入请求历史
    expect(posted.messages.map((message) => message.id)).toEqual(['u1']);

    const state = useSidebarStore.getState();
    expect(state.streaming).toBe(true);
    expect(state.draft).toBe('保留草稿');
    expect(state.active?.messages).toHaveLength(2);
    const nextAssistant = state.active?.messages[1];
    expect(nextAssistant?.id).toBe(posted.assistantMessageId);
    expect(nextAssistant?.id).not.toBe('a1');
    expect(nextAssistant?.status).toBe('streaming');
    expect(mocks.saveConversation).not.toHaveBeenCalled();
    expect(mocks.patchConversation).toHaveBeenCalledTimes(1);
    const [patchedId, patch] = mocks.patchConversation.mock.calls[0] as [
      string,
      { upsert?: AppMessage[]; removeIds?: string[] },
    ];
    expect(patchedId).toBe('chat-1');
    expect(patch.removeIds).toEqual(['a1']);
    expect(patch.upsert?.map((message) => message.id)).toEqual([
      posted.assistantMessageId,
    ]);
  });

  it('does nothing when the last message is not a failed assistant reply', async () => {
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-1',
      active: {
        id: 'chat-1',
        title: 't',
        createdAt: 1,
        updatedAt: 2,
        messages: [
          { id: 'u1', role: 'user', content: '你好', blocks: [], createdAt: 1 },
          assistantMessage('a1', { status: 'done', content: '好的' }),
        ],
      },
    });

    await useSidebarStore.getState().retryAssistant();

    expect(mocks.chatPost).not.toHaveBeenCalled();
    expect(mocks.saveConversation).not.toHaveBeenCalled();
    expect(mocks.patchConversation).not.toHaveBeenCalled();
  });
});

describe('handleChatDisconnected', () => {
  it('resets streaming, marks the reply as failed and saves partial content', async () => {
    const active: ChatConversation = {
      id: 'chat-d',
      title: 't',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: 'q', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          status: 'streaming',
          blocks: [{ type: 'text', text: '部分回答' }],
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-d',
      active,
      streaming: true,
      requestId: 'req-1',
      streamConversationId: 'chat-d',
    });

    await useSidebarStore.getState().handleChatDisconnected();

    const state = useSidebarStore.getState();
    expect(state.streaming).toBe(false);
    expect(state.requestId).toBeNull();
    const assistant = state.active?.messages[1];
    expect(assistant?.status).toBe('error');
    expect(assistant?.error).toContain('连接已断开');
    expect(assistant?.content).toBe('部分回答');
    expect(mocks.saveConversation).not.toHaveBeenCalled();
    expect(mocks.patchConversation).toHaveBeenCalledTimes(1);
    const [patchedId, patch] = mocks.patchConversation.mock.calls[0] as [
      string,
      { upsert?: AppMessage[] },
    ];
    expect(patchedId).toBe('chat-d');
    expect(patch.upsert?.[0]?.status).toBe('error');
    expect(patch.upsert?.[0]?.content).toBe('部分回答');
  });

  it('ignores disconnects while idle', async () => {
    await useSidebarStore.getState().handleChatDisconnected();
    expect(mocks.saveConversation).not.toHaveBeenCalled();
  });
});

describe('init restore', () => {
  it('restores the last conversation and sanitizes interrupted streaming state', async () => {
    const saved: ChatConversation = {
      id: 'chat-r',
      title: '上次对话',
      createdAt: 1,
      updatedAt: 5,
      messages: [
        { id: 'u1', role: 'user', content: 'hi', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    mocks.getLastConversationId.mockResolvedValue('chat-r');
    mocks.listConversations.mockResolvedValue([
      { id: 'chat-r', title: '上次对话', createdAt: 1, updatedAt: 5 },
    ]);
    mocks.getConversation.mockResolvedValue(saved);

    await useSidebarStore.getState().init();

    const state = useSidebarStore.getState();
    expect(state.ready).toBe(true);
    expect(state.activeId).toBe('chat-r');
    expect(state.active?.id).toBe('chat-r');
    // 后台中断的占位消息恢复为可重试的错误态。
    expect(state.active?.messages[1]?.status).toBe('error');
    expect(state.active?.messages[1]?.error).toBe('生成已中断');
    expect(mocks.getConversation).toHaveBeenCalledWith('chat-r');
  });

  it('skips restoring when restoreActive is false (options page)', async () => {
    mocks.getLastConversationId.mockResolvedValue('chat-r');
    mocks.listConversations.mockResolvedValue([
      { id: 'chat-r', title: '上次对话', createdAt: 1, updatedAt: 5 },
    ]);

    await useSidebarStore.getState().init({ restoreActive: false });

    expect(useSidebarStore.getState().active).toBeNull();
    expect(mocks.getConversation).not.toHaveBeenCalled();
  });

  it('does not consume pending selections when consumePending is false (options page)', async () => {
    mocks.takePendingSelection.mockResolvedValue({
      id: 'pending-1',
      action: 'quote',
      text: '选中的引用',
      page: { title: '页面', url: 'https://example.com' },
      createdAt: 1,
    });

    await useSidebarStore.getState().init({
      restoreActive: false,
      consumePending: false,
    });
    await Promise.resolve();

    expect(mocks.takePendingSelection).not.toHaveBeenCalled();
    expect(useSidebarStore.getState().quote).toBeNull();
  });

  it('consumes pending selections by default (side panel)', async () => {
    mocks.takePendingSelection.mockResolvedValue({
      id: 'pending-2',
      action: 'quote',
      text: '选中的引用',
      page: { title: '页面', url: 'https://example.com' },
      createdAt: 1,
    });

    await useSidebarStore.getState().init({ restoreActive: false });

    await vi.waitFor(() => {
      expect(useSidebarStore.getState().quote?.text).toBe('选中的引用');
    });
    expect(mocks.takePendingSelection).toHaveBeenCalledTimes(1);
  });

  it('clears a stale last conversation id', async () => {
    mocks.getLastConversationId.mockResolvedValue('missing');
    mocks.listConversations.mockResolvedValue([
      { id: 'other', title: '其他', createdAt: 1, updatedAt: 5 },
    ]);

    await useSidebarStore.getState().init();

    expect(useSidebarStore.getState().active).toBeNull();
    expect(mocks.setLastConversationId).toHaveBeenCalledWith(null);
  });
});

describe('applyPending', () => {
  it('explain keeps the existing draft and screenshot', async () => {
    const screenshot = {
      id: 'shot-1',
      fileId: 'file-1',
      dataUrl: 'data:image/jpeg;base64,AA==',
      mediaType: 'image/jpeg',
      name: 'screenshot.jpg',
      createdAt: 1,
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      draft: '正在写的草稿',
      screenshot,
    });

    await useSidebarStore.getState().applyPending({
      id: 'pending-explain',
      action: 'explain',
      text: '选中的内容',
      page: { title: '页面', url: 'https://example.com' },
      createdAt: 1,
    } as PendingSelection);

    const state = useSidebarStore.getState();
    expect(state.draft).toBe('正在写的草稿');
    expect(state.screenshot).toEqual(screenshot);
    expect(mocks.chatPost).toHaveBeenCalledTimes(1);
    expect(mocks.chatPost.mock.calls[0]?.[0]).toMatchObject({
      type: 'chat:start',
    });
  });

  it('queued explain does not wipe a draft typed while streaming', async () => {
    const active: ChatConversation = {
      id: 'chat-q',
      title: 't',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: 'q', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-q',
      active,
      streaming: true,
      requestId: 'req-q',
      streamConversationId: 'chat-q',
      draft: '流式期间新写的草稿',
      queuedPending: {
        id: 'pending-q',
        action: 'explain',
        text: '排队解读的选区',
        page: { title: '页面', url: 'https://example.com' },
        createdAt: 1,
      } as PendingSelection,
    });

    await useSidebarStore.getState().handleChatEvent({
      type: 'chat:event',
      requestId: 'req-q',
      event: { type: 'done' },
    });

    const state = useSidebarStore.getState();
    expect(state.draft).toBe('流式期间新写的草稿');
    expect(state.queuedPending).toBeNull();
    expect(mocks.chatPost).toHaveBeenCalledTimes(1);
    expect(mocks.chatPost.mock.calls[0]?.[0]).toMatchObject({
      type: 'chat:start',
    });
  });
});

describe('stop', () => {
  it('sends abort after chat:start when clicked while the conversation is still saving', async () => {
    let resolveSave: () => void = () => undefined;
    mocks.saveConversation.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSave = () => resolve(true);
        })
    );
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      draft: '你好',
    });

    const sending = useSidebarStore.getState().send();
    useSidebarStore.getState().stop();
    expect(mocks.chatPost).not.toHaveBeenCalled();

    resolveSave();
    await sending;

    const types = mocks.chatPost.mock.calls.map(
      (call) => (call[0] as { type: string }).type
    );
    expect(types).toEqual(['chat:start', 'chat:abort']);
    const start = mocks.chatPost.mock.calls[0]?.[0] as { requestId: string };
    const abort = mocks.chatPost.mock.calls[1]?.[0] as { requestId: string };
    expect(abort.requestId).toBe(start.requestId);
  });
});

describe('clearKey', () => {
  it('returns the failure message to the settings page', async () => {
    mocks.clearApiKey.mockRejectedValueOnce(new Error('后台不可用'));
    const result = await useSidebarStore.getState().clearKey();
    expect(result).toEqual({ ok: false, error: '后台不可用' });
  });
});

describe('conversation persistence', () => {
  it('appends new messages with a patch when continuing an existing conversation', async () => {
    const active: ChatConversation = {
      id: 'chat-c',
      title: '继续对话',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '旧问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'done', content: '旧回答' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-c',
      active,
      conversations: [
        { id: 'chat-c', title: '继续对话', createdAt: 1, updatedAt: 2 },
      ],
      draft: '新问题',
    });

    await useSidebarStore.getState().send();

    expect(mocks.saveConversation).not.toHaveBeenCalled();
    expect(mocks.patchConversation).toHaveBeenCalledTimes(1);
    const [id, patch] = mocks.patchConversation.mock.calls[0] as [
      string,
      { upsert?: AppMessage[] },
    ];
    expect(id).toBe('chat-c');
    expect(patch.upsert?.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(patch.upsert?.[0]?.content).toBe('新问题');
  });

  it('saves a brand new conversation in full', async () => {
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      draft: '第一句话',
    });

    await useSidebarStore.getState().send();

    expect(mocks.saveConversation).toHaveBeenCalledTimes(1);
    expect(mocks.patchConversation).not.toHaveBeenCalled();
  });

  it('newChat clears an attached screenshot', () => {
    useSidebarStore.setState({
      screenshot: {
        id: 'shot',
        fileId: 'file',
        dataUrl: 'data:image/jpeg;base64,AA==',
        mediaType: 'image/jpeg',
        name: 'screenshot.jpg',
        createdAt: 1,
      },
    });

    useSidebarStore.getState().newChat();

    expect(useSidebarStore.getState().screenshot).toBeNull();
  });
});

describe('captureScreenshot', () => {
  it('opens the options page when permissions cannot be requested from content script', async () => {
    useSidebarStore.setState({ settings: { ...mocks.settings } });

    await useSidebarStore.getState().captureScreenshot();

    expect(mocks.openOptionsPage).toHaveBeenCalledTimes(1);
    expect(useSidebarStore.getState().toast).toContain('截图权限');
    expect(mocks.captureScreenshot).not.toHaveBeenCalled();
    expect(useSidebarStore.getState().screenshotLoading).toBe(false);
  });
});

describe('session management', () => {
  it('renames the summary and active conversation', async () => {
    useSidebarStore.setState({
      conversations: [
        { id: 'c1', title: '旧标题', createdAt: 1, updatedAt: 2 },
      ],
      activeId: 'c1',
      active: { id: 'c1', title: '旧标题', createdAt: 1, updatedAt: 2, messages: [] },
    });

    const result = await useSidebarStore
      .getState()
      .renameConversation('c1', '  新标题  ');

    expect(result).toEqual({ ok: true });
    expect(mocks.renameConversation).toHaveBeenCalledWith('c1', '新标题');
    const state = useSidebarStore.getState();
    expect(state.conversations[0]?.title).toBe('新标题');
    expect(state.active?.title).toBe('新标题');
  });

  it('rejects empty titles without calling the background', async () => {
    const result = await useSidebarStore
      .getState()
      .renameConversation('c1', '   ');
    expect(result).toEqual({ ok: false, error: '标题不能为空' });
    expect(mocks.renameConversation).not.toHaveBeenCalled();
  });

  it('pins a conversation and updates sorting order and active state', async () => {
    const active: ChatConversation = {
      id: 'c1',
      title: '对话 1',
      createdAt: 1,
      updatedAt: 2,
      messages: [],
    };
    useSidebarStore.setState({
      conversations: [
        { id: 'c2', title: '对话 2', createdAt: 1, updatedAt: 10 },
        { id: 'c1', title: '对话 1', createdAt: 1, updatedAt: 2 },
      ],
      activeId: 'c1',
      active,
    });

    const result = await useSidebarStore
      .getState()
      .setConversationPinned('c1', true);

    expect(result).toEqual({ ok: true });
    const state = useSidebarStore.getState();
    expect(state.conversations.map((item) => item.id)).toEqual(['c1', 'c2']);
    expect(state.conversations[0]?.pinned).toBe(true);
    expect(state.active?.pinned).toBe(true);
  });

  it('opens selected pages through the background and returns the result', async () => {
    const result = await useSidebarStore
      .getState()
      .openConversationPages(['https://example.com/a']);
    expect(mocks.openPages).toHaveBeenCalledWith(['https://example.com/a']);
    expect(result).toEqual({ ok: true });
  });

  it('returns search results from the background', async () => {
    mocks.searchConversations.mockResolvedValue([
      {
        id: 'c1',
        title: '匹配',
        createdAt: 1,
        updatedAt: 2,
        matchField: 'title',
      },
    ]);
    const results = await useSidebarStore.getState().searchConversations('匹配');
    expect(results).toHaveLength(1);
    expect(mocks.searchConversations).toHaveBeenCalledWith('匹配');
  });
});

describe('exportConversationMarkdown', () => {
  it('exports the selected conversation by id', async () => {
    const conversation: ChatConversation = {
      id: 'chat-e',
      title: '导出/测试',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '回答',
          blocks: [{ type: 'text', text: '回答' }],
          status: 'done',
        }),
      ],
    };
    mocks.getConversation.mockResolvedValue(conversation);

    await useSidebarStore.getState().exportConversationMarkdown('chat-e');

    expect(mocks.downloadText).toHaveBeenCalledTimes(1);
    const [filename, text, mime] = mocks.downloadText.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(filename).toBe('导出_测试.md');
    expect(text).toContain('回答');
    expect(mime).toContain('text/markdown');
  });
});

describe('backup and DSH export', () => {
  const backupConversation: ChatConversation = {
    id: 'chat-b',
    title: '备份测试',
    createdAt: 1,
    updatedAt: 2,
    messages: [
      { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
      assistantMessage('a1', {
        content: '回答',
        blocks: [{ type: 'text', text: '回答' }],
        status: 'done',
      }),
    ],
  };

  it('exports a full JSON backup with non-secret settings', async () => {
    mocks.getAllConversations.mockResolvedValue([backupConversation]);
    await useSidebarStore.getState().exportBackupJson();

    expect(mocks.downloadText).toHaveBeenCalledTimes(1);
    const [filename, text, mime] = mocks.downloadText.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(filename).toMatch(
      /^deepseek-sidebar-backup-\d{4}-\d{2}-\d{2}\.json$/
    );
    expect(mime).toContain('application/json');
    const parsed = JSON.parse(text) as {
      format: string;
      version: number;
      settings: Record<string, unknown>;
      conversations: ChatConversation[];
    };
    expect(parsed.format).toBe('deepseek-sidebar-backup');
    expect(parsed.version).toBe(1);
    expect(parsed.settings).toMatchObject({
      thinking: false,
      search: false,
      localTools: true,
      customInstructions: '',
      promptTemplates: [],
      translateTarget: '简体中文',
      ui: {
        displayMode: 'sidepanel',
        selectionToolbar: true,
        translateContextChars: 800,
      },
    });
    expect(parsed.conversations).toHaveLength(1);
    expect(text).not.toContain('apiKey');
    expect(useSidebarStore.getState().toast).toContain('已导出完整备份');
  });

  it('exports a DSH-compatible ZIP', async () => {
    mocks.getAllConversations.mockResolvedValue([backupConversation]);
    await useSidebarStore.getState().exportDshZip();

    expect(mocks.downloadBytes).toHaveBeenCalledTimes(1);
    const [filename, bytes, mime] = mocks.downloadBytes.mock.calls[0] as [
      string,
      Uint8Array,
      string,
    ];
    expect(filename).toMatch(/^deepseek_data-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(mime).toBe('application/zip');
    const entries = readStoredZip(bytes);
    expect(readJsonEntry(entries, 'manifest.json')).toEqual({
      export_format_version: 3,
    });
    expect(entries.has('chat_sessions/chat-b.json')).toBe(true);
    expect(useSidebarStore.getState().toast).toContain('已导出 DSH 兼容包');
  });

  it('does not download a DSH ZIP when there is no exportable conversation', async () => {
    mocks.getAllConversations.mockResolvedValue([
      {
        id: 'only-a',
        title: '无提问',
        createdAt: 1,
        updatedAt: 2,
        messages: [
          assistantMessage('a1', {
            content: '孤立回答',
            blocks: [{ type: 'text', text: '孤立回答' }],
            status: 'done',
          }),
        ],
      },
    ]);
    await useSidebarStore.getState().exportDshZip();
    expect(mocks.downloadBytes).not.toHaveBeenCalled();
    expect(useSidebarStore.getState().toast).toContain('没有可导出');
  });

  it('imports a backup and refreshes conversations, settings and active chat', async () => {
    const refreshed: ChatConversation = {
      ...backupConversation,
      title: '已更新标题',
    };
    const summary: ConversationSummary = {
      id: 'chat-b',
      title: '已更新标题',
      createdAt: 1,
      updatedAt: 3,
    };
    mocks.restoreBackup.mockResolvedValue({
      imported: 2,
      overwritten: 1,
      skippedExisting: 1,
      invalid: 1,
      settingsRestored: true,
      excerptsImported: 3,
      excerptsOverwritten: 0,
      excerptsSkippedExisting: 1,
      invalidExcerpts: 2,
      cardsImported: 1,
      cardsOverwritten: 0,
      cardsSkippedExisting: 0,
      invalidCards: 0,
    });
    mocks.listConversations.mockResolvedValue([summary]);
    mocks.getConversation.mockResolvedValue(refreshed);
    useSidebarStore.setState({
      activeId: 'chat-b',
      active: backupConversation,
    });

    const result = await useSidebarStore
      .getState()
      .importBackup('{"backup":true}', true);

    expect(mocks.restoreBackup).toHaveBeenCalledWith('{"backup":true}', true);
    expect(result.ok).toBe(true);
    expect(result.message).toBe(
      '已恢复 2 个对话、3 条摘录、1 张知识卡片（覆盖 1 个），跳过本机已有 1 个，忽略无效 1 个，跳过已有 1 条摘录，忽略无效 2 条摘录，设置已恢复（API Key 未改动）'
    );
    const state = useSidebarStore.getState();
    expect(state.conversations).toEqual([summary]);
    expect(state.settings).toEqual(mocks.settings);
    expect(state.activeId).toBe('chat-b');
    expect(state.active?.title).toBe('已更新标题');
    expect(state.toast).toBe(result.message);
  });

  it('reports import errors without changing history', async () => {
    mocks.restoreBackup.mockRejectedValueOnce(
      new Error('不是本扩展的备份文件')
    );
    const result = await useSidebarStore.getState().importBackup('bad', false);
    expect(result).toEqual({ ok: false, error: '不是本扩展的备份文件' });
    expect(useSidebarStore.getState().toast).toBe('不是本扩展的备份文件');
    expect(mocks.listConversations).not.toHaveBeenCalled();
  });

  it('refuses to import while a reply is streaming', async () => {
    useSidebarStore.setState({ streaming: true });
    const result = await useSidebarStore.getState().importBackup('raw', false);
    expect(result.ok).toBe(false);
    expect(mocks.restoreBackup).not.toHaveBeenCalled();
  });
});

describe('message stats accumulation', () => {
  it('accumulates usage and tool rounds across streaming rounds', async () => {
    const active: ChatConversation = {
      id: 'chat-stats',
      title: '统计',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-stats',
      active,
      streaming: true,
      requestId: 'req-stats',
      streamConversationId: 'chat-stats',
      streamBlockIndex: {},
    });
    const sendEvent = (event: Record<string, unknown>) =>
      useSidebarStore.getState().handleChatEvent({
        type: 'chat:event',
        requestId: 'req-stats',
        event: event as never,
      });

    await sendEvent({
      type: 'start',
      model: 'deepseek-flash',
      usage: { input_tokens: 100, output_tokens: 1 },
    });
    await sendEvent({
      type: 'block_start',
      index: 0,
      block: {
        type: 'tool_use',
        id: 'call-1',
        name: 'get_current_page_content',
        input: {},
      },
    });
    await sendEvent({
      type: 'message_delta',
      stopReason: 'tool_use',
      usage: { output_tokens: 20 },
    });
    await sendEvent({ type: 'round_start' });

    let meta = useSidebarStore.getState().active?.messages[1]?.meta;
    expect(meta).toMatchObject({
      model: 'deepseek-flash',
      usage: { inputTokens: 100, outputTokens: 20 },
      toolRounds: 1,
    });

    await sendEvent({
      type: 'start',
      model: 'deepseek-flash',
      usage: { input_tokens: 150, output_tokens: 1 },
    });
    await sendEvent({
      type: 'block_start',
      index: 0,
      block: { type: 'text', text: '最终回答' },
    });
    await sendEvent({
      type: 'message_delta',
      stopReason: 'end_turn',
      usage: { output_tokens: 30 },
    });
    await sendEvent({ type: 'done' });

    const state = useSidebarStore.getState();
    expect(state.streaming).toBe(false);
    expect(state.active?.messages[1]?.status).toBe('done');
    meta = state.active?.messages[1]?.meta;
    expect(meta).toEqual({
      model: 'deepseek-flash',
      stopReason: 'end_turn',
      usage: { inputTokens: 250, outputTokens: 50 },
      toolRounds: 1,
      toolCalls: 1,
    });
  });

  it('saves the local tools setting through the background RPC', async () => {
    await useSidebarStore.getState().setLocalTools(false);
    expect(mocks.saveSettings).toHaveBeenCalledWith({ localTools: false });
  });
});

describe('follow-up suggestions', () => {
  it('requests suggestions after a reply finishes and shows them', async () => {
    mocks.generateFollowUps.mockResolvedValue({
      questions: ['追问一', '追问二', '追问三'],
    });
    const active: ChatConversation = {
      id: 'chat-f',
      title: '追问测试',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-f',
      active,
      streaming: true,
      requestId: 'req-f',
      streamConversationId: 'chat-f',
      streamBlockIndex: {},
    });

    await useSidebarStore.getState().handleChatEvent({
      type: 'chat:event',
      requestId: 'req-f',
      event: { type: 'done' },
    });

    await vi.waitFor(() => {
      expect(useSidebarStore.getState().followUps).toEqual([
        '追问一',
        '追问二',
        '追问三',
      ]);
    });
    expect(mocks.generateFollowUps).toHaveBeenCalledWith('chat-f', 'a1');
  });

  it('still requests suggestions after finishing when a quote selection was queued', async () => {
    mocks.generateFollowUps.mockResolvedValue({ questions: ['继续追问'] });
    const active: ChatConversation = {
      id: 'chat-queued',
      title: '排队引用',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    const pending: PendingSelection = {
      id: 'p1',
      action: 'quote',
      text: '选中的文字',
      page: { title: '页面', url: 'https://example.com' },
      createdAt: 1,
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-queued',
      active,
      streaming: true,
      requestId: 'req-queued',
      streamConversationId: 'chat-queued',
      streamBlockIndex: {},
      queuedPending: pending,
    });

    await useSidebarStore.getState().handleChatEvent({
      type: 'chat:event',
      requestId: 'req-queued',
      event: { type: 'done' },
    });

    expect(useSidebarStore.getState().quote).toEqual({
      text: '选中的文字',
      page: pending.page,
    });
    await vi.waitFor(() => {
      expect(mocks.generateFollowUps).toHaveBeenCalledWith('chat-queued', 'a1');
      expect(useSidebarStore.getState().followUps).toEqual(['继续追问']);
    });
  });

  it('does not request suggestions when the setting is disabled', async () => {
    const active: ChatConversation = {
      id: 'chat-f2',
      title: '关闭追问',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings, followUpSuggestions: false },
      activeId: 'chat-f2',
      active,
      streaming: true,
      requestId: 'req-f2',
      streamConversationId: 'chat-f2',
      streamBlockIndex: {},
    });

    await useSidebarStore.getState().handleChatEvent({
      type: 'chat:event',
      requestId: 'req-f2',
      event: { type: 'done' },
    });
    await Promise.resolve();
    expect(mocks.generateFollowUps).not.toHaveBeenCalled();
    expect(useSidebarStore.getState().followUps).toEqual([]);
  });

  it('sends a clicked follow-up immediately without clearing the draft', async () => {
    const active: ChatConversation = {
      id: 'chat-f3',
      title: '点击追问',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '旧问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          status: 'done',
          content: '回答',
          blocks: [{ type: 'text', text: '回答' }],
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-f3',
      active,
      draft: '还没写完的草稿',
      followUps: ['推荐追问'],
    });

    await useSidebarStore.getState().sendFollowUp('推荐追问');

    expect(mocks.chatPost).toHaveBeenCalledTimes(1);
    const posted = mocks.chatPost.mock.calls[0]?.[0] as {
      type: string;
      conversationId: string;
      messages: AppMessage[];
    };
    expect(posted.type).toBe('chat:start');
    expect(posted.conversationId).toBe('chat-f3');
    expect(posted.messages[posted.messages.length - 1]).toMatchObject({
      role: 'user',
      content: '推荐追问',
    });
    const state = useSidebarStore.getState();
    expect(state.draft).toBe('还没写完的草稿');
    expect(state.followUps).toEqual([]);
  });

  it('ignores suggestions when the setting is toggled off during generation', async () => {
    let resolveSuggestions: (value: { questions: string[] }) => void = () => undefined;
    mocks.generateFollowUps.mockImplementationOnce(
      () =>
        new Promise<{ questions: string[] }>((resolve) => {
          resolveSuggestions = resolve;
        })
    );
    const active: ChatConversation = {
      id: 'chat-f4',
      title: '竞态',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', { status: 'streaming' }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-f4',
      active,
      streaming: true,
      requestId: 'req-f4',
      streamConversationId: 'chat-f4',
      streamBlockIndex: {},
    });
    await useSidebarStore.getState().handleChatEvent({
      type: 'chat:event',
      requestId: 'req-f4',
      event: { type: 'done' },
    });
    await vi.waitFor(() => {
      expect(mocks.generateFollowUps).toHaveBeenCalled();
    });
    useSidebarStore.setState({
      settings: { ...mocks.settings, followUpSuggestions: false },
    });
    resolveSuggestions({ questions: ['不应显示'] });
    await Promise.resolve();
    await Promise.resolve();
    expect(useSidebarStore.getState().followUps).toEqual([]);
  });
});

describe('regenerate, edit, and rollback messages', () => {
  it('regenerates the last assistant reply and replaces the old one', async () => {
    const active: ChatConversation = {
      id: 'chat-r',
      title: '重新生成',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '旧问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '旧回答',
          blocks: [{ type: 'text', text: '旧回答' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      conversations: [
        { id: 'chat-r', title: '重新生成', createdAt: 1, updatedAt: 2 },
      ],
      activeId: 'chat-r',
      active,
    });

    const ok = await useSidebarStore.getState().regenerateMessage('a1');

    expect(ok).toBe(true);
    expect(mocks.chatPost).toHaveBeenCalledTimes(1);
    const posted = mocks.chatPost.mock.calls[0]?.[0] as {
      type: string;
      conversationId: string;
      messages: AppMessage[];
    };
    expect(posted.conversationId).toBe('chat-r');
    expect(posted.messages.map((message) => message.id)).toEqual(['u1']);
    const state = useSidebarStore.getState();
    expect(state.active?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(state.active?.messages[1]?.id).not.toBe('a1');
    expect(state.active?.messages[1]?.status).toBe('streaming');
    const patch = mocks.patchConversation.mock.calls[0]?.[1] as {
      removeIds?: string[];
      upsert?: AppMessage[];
    };
    expect(patch.removeIds).toEqual(['a1']);
    expect(patch.upsert?.map((message) => message.id)).not.toContain('a1');
  });

  it('regenerating an earlier assistant removes all following messages', async () => {
    const active: ChatConversation = {
      id: 'chat-r2',
      title: '回退重生成',
      createdAt: 1,
      updatedAt: 3,
      messages: [
        { id: 'u1', role: 'user', content: '问题一', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '回答一',
          blocks: [{ type: 'text', text: '回答一' }],
          status: 'done',
        }),
        { id: 'u2', role: 'user', content: '问题二', blocks: [], createdAt: 2 },
        assistantMessage('a2', {
          content: '回答二',
          blocks: [{ type: 'text', text: '回答二' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-r2',
      active,
      followUps: ['旧追问'],
    });

    await useSidebarStore.getState().regenerateMessage('a1');

    const posted = mocks.chatPost.mock.calls[0]?.[0] as {
      messages: AppMessage[];
    };
    expect(posted.messages.map((message) => message.id)).toEqual(['u1']);
    const patch = mocks.patchConversation.mock.calls[0]?.[1] as {
      removeIds?: string[];
    };
    expect(patch.removeIds).toEqual(['a1', 'u2', 'a2']);
    const state = useSidebarStore.getState();
    expect(state.active?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(state.followUps).toEqual([]);
  });

  it('edits a user message, rebuilds quote context, and resends', async () => {
    const active: ChatConversation = {
      id: 'chat-e',
      title: '编辑',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        {
          id: 'u1',
          role: 'user',
          content: '旧问题',
          apiContent: '旧引用上下文',
          quote: {
            text: '引用原文',
            page: { title: '页面', url: 'https://example.com' },
          },
          blocks: [],
          createdAt: 1,
        },
        assistantMessage('a1', {
          content: '回答',
          blocks: [{ type: 'text', text: '回答' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-e',
      active,
      draft: '保留的草稿',
    });

    const ok = await useSidebarStore
      .getState()
      .editUserMessageAndResend('u1', '  新问题  ');

    expect(ok).toBe(true);
    const posted = mocks.chatPost.mock.calls[0]?.[0] as {
      messages: AppMessage[];
    };
    const updatedUser = posted.messages[0];
    expect(updatedUser?.content).toBe('新问题');
    expect(updatedUser?.apiContent).toContain('引用原文');
    expect(updatedUser?.apiContent).toContain('用户问题：新问题');
    expect(updatedUser?.quote?.text).toBe('引用原文');
    const patch = mocks.patchConversation.mock.calls[0]?.[1] as {
      removeIds?: string[];
      upsert?: AppMessage[];
    };
    expect(patch.removeIds).toEqual(['a1']);
    expect(patch.upsert?.[0]).toMatchObject({
      id: 'u1',
      content: '新问题',
    });
    const state = useSidebarStore.getState();
    expect(state.draft).toBe('保留的草稿');
    expect(state.active?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(state.active?.messages[0]?.content).toBe('新问题');
  });

  it('rolls back to a message by deleting all following messages', async () => {
    const active: ChatConversation = {
      id: 'chat-b',
      title: '回退',
      createdAt: 1,
      updatedAt: 3,
      messages: [
        { id: 'u1', role: 'user', content: '问题一', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '回答一',
          blocks: [{ type: 'text', text: '回答一' }],
          status: 'done',
        }),
        { id: 'u2', role: 'user', content: '问题二', blocks: [], createdAt: 2 },
        assistantMessage('a2', {
          content: '回答二',
          blocks: [{ type: 'text', text: '回答二' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      conversations: [
        { id: 'chat-b', title: '回退', createdAt: 1, updatedAt: 3 },
      ],
      activeId: 'chat-b',
      active,
      followUps: ['旧追问'],
    });

    const ok = await useSidebarStore.getState().rollbackToMessage('a1');

    expect(ok).toBe(true);
    expect(mocks.patchConversation).toHaveBeenCalledWith('chat-b', {
      removeIds: ['u2', 'a2'],
    });
    const state = useSidebarStore.getState();
    expect(state.active?.messages.map((message) => message.id)).toEqual([
      'u1',
      'a1',
    ]);
    expect(state.followUps).toEqual([]);
    expect(state.conversations[0]?.id).toBe('chat-b');
    expect(state.toast).toBe('已回退到该消息');
  });

  it('updates the conversation optimistically while rollback persistence is pending', async () => {
    let rejectPatch: (error: Error) => void = () => undefined;
    mocks.patchConversation.mockImplementationOnce(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectPatch = reject;
        })
    );
    const active: ChatConversation = {
      id: 'chat-pending',
      title: '回退乐观更新',
      createdAt: 1,
      updatedAt: 3,
      messages: [
        { id: 'u1', role: 'user', content: '问题一', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '回答一',
          blocks: [{ type: 'text', text: '回答一' }],
          status: 'done',
        }),
        { id: 'u2', role: 'user', content: '问题二', blocks: [], createdAt: 2 },
        assistantMessage('a2', {
          content: '回答二',
          blocks: [{ type: 'text', text: '回答二' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      conversations: [
        { id: 'chat-pending', title: '回退乐观更新', createdAt: 1, updatedAt: 3 },
      ],
      activeId: 'chat-pending',
      active,
    });

    const pending = useSidebarStore.getState().rollbackToMessage('a1');
    expect(
      useSidebarStore.getState().active?.messages.map((message) => message.id)
    ).toEqual(['u1', 'a1']);
    rejectPatch(new Error('回退失败'));
    expect(await pending).toBe(false);
    const state = useSidebarStore.getState();
    expect(state.active?.messages.map((message) => message.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
    ]);
    expect(state.toast).toBe('回退失败');
  });

  it('does nothing when rolling back to the last message', async () => {
    const active: ChatConversation = {
      id: 'chat-last',
      title: '最后一条',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-last',
      active,
    });
    const ok = await useSidebarStore.getState().rollbackToMessage('u1');
    expect(ok).toBe(true);
    expect(mocks.patchConversation).not.toHaveBeenCalled();
  });

  it('generates a knowledge card from an assistant message', async () => {
    const active: ChatConversation = {
      id: 'chat-card',
      title: '卡片测试',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: '问题', blocks: [], createdAt: 1 },
        assistantMessage('a1', {
          content: '回答内容',
          blocks: [{ type: 'text', text: '回答内容' }],
          status: 'done',
        }),
      ],
    };
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      activeId: 'chat-card',
      active,
    });

    const card = await useSidebarStore
      .getState()
      .generateKnowledgeCardFromMessage('a1');

    expect(mocks.generateCard).toHaveBeenCalledWith({
      kind: 'conversation',
      conversationId: 'chat-card',
      messageId: 'a1',
    });
    expect(card?.title).toBe('示例卡片');
    expect(useSidebarStore.getState().toast).toContain('示例卡片');
  });

  it('blocks regenerate and edit while streaming', async () => {
    useSidebarStore.setState({
      settings: { ...mocks.settings },
      streaming: true,
    });
    expect(
      await useSidebarStore.getState().regenerateMessage('a1')
    ).toBe(false);
    expect(
      await useSidebarStore.getState().editUserMessageAndResend('u1', '内容')
    ).toBe(false);
    expect(
      await useSidebarStore.getState().rollbackToMessage('u1')
    ).toBe(false);
    expect(mocks.chatPost).not.toHaveBeenCalled();
  });
});
