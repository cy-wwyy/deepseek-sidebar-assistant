/* @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppMessage,
  ChatConversation,
  ConversationSummary,
  PendingSelection,
  SettingsStatus,
} from '../src/core/types';

const mocks = vi.hoisted(() => {
  const settings: SettingsStatus = {
    configured: true,
    thinking: false,
    search: false,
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
    takePendingSelection: vi.fn(async (): Promise<PendingSelection | null> => null),
    getLastConversationId: vi.fn(async (): Promise<string | null> => null),
    setLastConversationId: vi.fn(async (_id: string | null) => true),
    captureScreenshot: vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AA==',
    })),
    uploadScreenshot: vi.fn(async () => ({
      fileId: 'file-1',
      mediaType: 'image/jpeg',
    })),
    downloadText: vi.fn(),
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
  takePendingSelection: mocks.takePendingSelection,
  getLastConversationId: mocks.getLastConversationId,
  setLastConversationId: mocks.setLastConversationId,
  captureScreenshot: mocks.captureScreenshot,
  uploadScreenshot: mocks.uploadScreenshot,
}));

vi.mock('../src/core/download', () => ({
  downloadText: mocks.downloadText,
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
  mocks.saveConversation.mockResolvedValue(true);
  mocks.patchConversation.mockResolvedValue(true);
  mocks.getLastConversationId.mockResolvedValue(null);
  mocks.setLastConversationId.mockResolvedValue(true);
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
