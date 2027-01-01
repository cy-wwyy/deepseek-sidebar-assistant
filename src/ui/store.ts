import { create } from 'zustand';
import {
  applyBlockDelta,
  createFallbackBlock,
} from '../core/deepseek/accumulator';
import { getTextFromBlocks } from '../core/deepseek/request';
import { downloadText } from '../core/download';
import { createId } from '../core/id';
import { conversationsToJson, conversationToMarkdown, safeFilename } from '../core/historyExport';
import {
  buildSelectionPrompt,
  formatPageContextForApi,
  formatQuoteForApi,
} from '../core/page';
import * as rpc from '../core/rpc';
import { LAST_CONVERSATION_KEY } from '../core/uiSettings';
import type {
  AppMessage,
  ChatConversation,
  ChatPortResponse,
  ConversationSummary,
  DisplayMode,
  PageContext,
  PendingSelection,
  QuoteAttachment,
  ScreenshotAttachment,
  SettingsSavePatch,
  SettingsStatus,
} from '../core/types';

type ChatClient = ReturnType<typeof rpc.connectChatPort>;

let chatClient: ChatClient | null = null;
let pageContextLoader: (() => Promise<PageContext>) | null = null;

async function ensureScreenshotPermission(): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.permissions) {
    return chrome.permissions.request({ origins: ['<all_urls>'] });
  }
  const result = await rpc.ensureScreenshotPermission();
  return result.granted;
}

/** 浮窗 UI 运行在页面 content script 中，无法使用 chrome.tabs API；由入口注入本地提取器。 */
export function setPageContextLoader(
  loader: (() => Promise<PageContext>) | null
): void {
  pageContextLoader = loader;
}

async function readLastConversationId(): Promise<string | null> {
  try {
    const stored = await chrome.storage.local.get(LAST_CONVERSATION_KEY);
    const value = stored[LAST_CONVERSATION_KEY];
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

async function writeLastConversationId(id: string | null): Promise<void> {
  try {
    if (id) {
      await chrome.storage.local.set({ [LAST_CONVERSATION_KEY]: id });
    } else {
      await chrome.storage.local.remove(LAST_CONVERSATION_KEY);
    }
  } catch {
    // 记住上次会话失败不影响会话本身
  }
}

function ensureChatClient(): ChatClient {
  if (!chatClient) {
    chatClient = rpc.connectChatPort(
      (message) => {
        void useSidebarStore.getState().handleChatEvent(message);
      },
      () => {
        void useSidebarStore.getState().handleChatDisconnected();
      }
    );
  }
  return chatClient;
}

function makeId(prefix: string): string {
  return createId(prefix);
}

function makeTitle(text: string): string {
  const title = text.replace(/\s+/g, ' ').trim();
  return title.length > 40 ? `${title.slice(0, 40)}…` : title || '新对话';
}

function toSummary(conversation: ChatConversation): ConversationSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

function upsertSummary(
  list: ConversationSummary[],
  conversation: ChatConversation
): ConversationSummary[] {
  const summary = toSummary(conversation);
  const rest = list.filter((item) => item.id !== conversation.id);
  return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
}

function getAssistantIndex(messages: AppMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'assistant') {
      return index;
    }
  }
  return -1;
}

function sanitizeConversation(conversation: ChatConversation): ChatConversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (
        message.role === 'assistant' &&
        (message.status === 'pending' || message.status === 'streaming')
      ) {
        return {
          ...message,
          status: 'stopped',
          error: message.error ?? '生成已中断',
        };
      }
      return message;
    }),
  };
}

export type SidebarState = {
  ready: boolean;
  settings: SettingsStatus | null;
  conversations: ConversationSummary[];
  activeId: string | null;
  active: ChatConversation | null;
  draft: string;
  quote: QuoteAttachment | null;
  streaming: boolean;
  requestId: string | null;
  streamConversationId: string | null;
  streamBlockIndex: Record<number, number>;
  toast: string | null;
  pageContext: PageContext | null;
  pageIncluded: boolean;
  pageLoading: boolean;
  screenshot: ScreenshotAttachment | null;
  screenshotLoading: boolean;
  queuedPending: PendingSelection | null;
  focusTick: number;
  handleChatEvent: (message: ChatPortResponse) => Promise<void>;
  handleChatDisconnected: () => Promise<void>;
  init: (options?: {
    restoreActive?: boolean;
    consumePending?: boolean;
  }) => Promise<void>;
  refreshSettings: () => Promise<void>;
  saveSettings: (patch: SettingsSavePatch) => Promise<{ ok: boolean; error?: string }>;
  clearKey: () => Promise<{ ok: boolean; error?: string }>;
  testKey: () => Promise<{ ok: boolean; error?: string }>;
  newChat: () => void;
  selectConversation: (id: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  clearContext: () => Promise<void>;
  setDraft: (value: string) => void;
  clearQuote: () => void;
  send: () => Promise<void>;
  retryAssistant: () => Promise<void>;
  stop: () => void;
  setThinking: (value: boolean) => Promise<void>;
  setSearch: (value: boolean) => Promise<void>;
  setTranslateTarget: (value: string) => Promise<void>;
  setDisplayMode: (value: DisplayMode) => Promise<void>;
  setSelectionToolbar: (value: boolean) => Promise<void>;
  setFloatingIcon: (value: boolean) => Promise<void>;
  setTranslateCode: (value: boolean) => Promise<void>;
  setTranslateContext: (value: boolean) => Promise<void>;
  setTranslateContextChars: (value: number) => Promise<void>;
  togglePageContext: () => Promise<void>;
  clearPageContext: () => void;
  takePending: () => Promise<void>;
  applyPending: (pending: PendingSelection) => Promise<void>;
  focusComposer: () => void;
  captureScreenshot: () => Promise<void>;
  removeScreenshot: () => void;
  refreshConversations: () => Promise<void>;
  exportConversationMarkdown: (id: string) => Promise<void>;
  exportAllJson: () => Promise<void>;
  clearAllHistory: () => Promise<void>;
  showToast: (message: string) => void;
  clearToast: () => void;
};

export const useSidebarStore = create<SidebarState>((set, get) => {
  // requestId 已创建但 chat:start 尚未发出（正在等待会话落库）时，
  // 暂停/中止请求需要等 chat:start 发出后再发送 chat:abort。
  const startsInFlight = new Set<string>();
  const abortBeforeStart = new Set<string>();

  /** 设置统一在独立设置页中修改；侧边栏/浮窗内不再弹出设置对话框。 */
  const openSettingsPage = () => {
    void rpc.openOptionsPage().catch((error) => {
      get().showToast(
        error instanceof Error ? error.message : '打开设置页失败'
      );
    });
  };

  const updateAssistant = (
    updater: (message: AppMessage) => AppMessage
  ): Partial<SidebarState> => {
    const state = get();
    const active = state.active;
    if (!active) {
      return {};
    }
    const assistantIndex = getAssistantIndex(active.messages);
    if (assistantIndex < 0) {
      return {};
    }
    const messages = active.messages.slice();
    const target = messages[assistantIndex];
    if (!target) {
      return {};
    }
    messages[assistantIndex] = updater(target);
    const next: ChatConversation = {
      ...active,
      messages,
      updatedAt: Date.now(),
    };
    return {
      active: next,
      conversations: upsertSummary(state.conversations, next),
    };
  };

  const fetchActivePageContext = async (): Promise<PageContext> => {
    if (pageContextLoader) {
      return pageContextLoader();
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      throw new Error('没有可读取的活动标签页');
    }
    return rpc.extractPageContext(tab.id);
  };

  const startAssistantReply = async (input: {
    conversation: ChatConversation;
    history: AppMessage[];
    settings: SettingsStatus;
    clearComposer?: boolean;
  }): Promise<boolean> => {
    const state = get();
    if (state.streaming) return false;
    if (!input.settings.configured) {
      openSettingsPage();
      get().showToast('请先配置 DeepSeek API Key');
      return false;
    }
    const now = Date.now();
    const assistantMessage: AppMessage = {
      id: makeId('msg'),
      role: 'assistant',
      content: '',
      blocks: [],
      createdAt: now,
      status: 'streaming',
      meta: {
        model: input.settings.model,
        thinking: input.settings.thinking,
        search: input.settings.search,
      },
    };
    const conversation: ChatConversation = {
      ...input.conversation,
      updatedAt: now,
      messages: [...input.history, assistantMessage],
    };
    const requestId = makeId('request');
    startsInFlight.add(requestId);
    set({
      activeId: conversation.id,
      active: conversation,
      conversations: upsertSummary(get().conversations, conversation),
      ...(input.clearComposer
        ? { draft: '', quote: null, screenshot: null }
        : {}),
      streaming: true,
      requestId,
      streamConversationId: conversation.id,
      streamBlockIndex: {},
    });
    void writeLastConversationId(conversation.id);
    try {
      // 先落库（user 消息 + assistant 占位）再发起流式请求，
      // 确保后台的终态快照总能找到目标会话与消息。
      await rpc.saveConversation(conversation);
    } catch (error) {
      get().showToast(
        error instanceof Error ? `保存对话失败：${error.message}` : '保存对话失败'
      );
    }
    try {
      ensureChatClient().post({
        type: 'chat:start',
        requestId,
        conversationId: conversation.id,
        assistantMessageId: assistantMessage.id,
        messages: input.history,
        thinking: input.settings.thinking,
        search: input.settings.search,
      });
    } catch (error) {
      startsInFlight.delete(requestId);
      abortBeforeStart.delete(requestId);
      const message =
        error instanceof Error
          ? error.message
          : '与扩展后台的连接失败，请刷新页面后重试';
      set({
        ...updateAssistant((m) => ({
          ...m,
          content: getTextFromBlocks(m.blocks) || m.content,
          status: 'error',
          error: `与扩展后台的连接失败：${message}`,
        })),
        streaming: false,
        requestId: null,
        streamConversationId: null,
        streamBlockIndex: {},
      });
      get().showToast('与扩展后台的连接失败，请刷新页面后重试');
      const latest = get().active;
      if (latest) {
        await rpc.saveConversation(latest).catch(() => undefined);
      }
      return false;
    }
    startsInFlight.delete(requestId);
    if (abortBeforeStart.delete(requestId)) {
      // 停止按钮在会话保存期间被点击：补发中止，让后台以已停止状态收尾。
      try {
        ensureChatClient().post({ type: 'chat:abort', requestId });
      } catch {
        void get().handleChatDisconnected();
      }
    }
    return true;
  };

  const beginSend = async (input: {
    displayText: string;
    apiContent?: string;
    titleText?: string;
    newConversation?: boolean;
    quote?: QuoteAttachment;
    images?: ScreenshotAttachment[];
    clearComposer?: boolean;
  }): Promise<boolean> => {
    const state = get();
    if (state.streaming) return false;
    if (!state.settings?.configured) {
      openSettingsPage();
      get().showToast('请先配置 DeepSeek API Key');
      return false;
    }

    const now = Date.now();
    const userMessage: AppMessage = {
      id: makeId('msg'),
      role: 'user',
      content: input.displayText,
      ...(input.apiContent && input.apiContent !== input.displayText
        ? { apiContent: input.apiContent }
        : {}),
      ...(input.quote ? { quote: input.quote } : {}),
      ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
      blocks: [],
      createdAt: now,
    };

    let baseConversation: ChatConversation;
    if (!input.newConversation && state.active) {
      baseConversation = {
        ...state.active,
        updatedAt: now,
        messages: [...state.active.messages, userMessage],
      };
    } else {
      baseConversation = {
        id: makeId('chat'),
        title: makeTitle(input.titleText ?? input.displayText),
        createdAt: now,
        updatedAt: now,
        messages: [userMessage],
      };
    }

    return startAssistantReply({
      conversation: baseConversation,
      history: baseConversation.messages,
      settings: state.settings,
      clearComposer: input.clearComposer !== false,
    });
  };

  return {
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
    pageContext: null,
    pageIncluded: false,
    pageLoading: false,
    screenshot: null,
    screenshotLoading: false,
    queuedPending: null,
    focusTick: 0,

    handleChatEvent: async (message) => {
      const state = get();
      if (state.requestId !== message.requestId) {
        return;
      }
      const event = message.event;
      const active = state.active;
      if (!active || state.streamConversationId !== active.id) {
        return;
      }

      if (event.type === 'start') {
        set(
          updateAssistant((m) => ({
            ...m,
            meta: { ...m.meta, model: event.model },
          }))
        );
        return;
      }

      if (event.type === 'round_start') {
        // 每次请求 API 的 block index 都从 0 重新开始，后续轮次必须重新映射。
        set({ streamBlockIndex: {} });
        return;
      }

      if (event.type === 'tool_result') {
        const assistantIndex = getAssistantIndex(active.messages);
        if (assistantIndex < 0) return;
        const assistant = active.messages[assistantIndex];
        if (!assistant) return;
        const blocks = assistant.blocks.slice();
        const blockIndex = blocks.findIndex(
          (block) =>
            block.type === 'tool_use' && block.id === event.toolUseId
        );
        const current = blockIndex >= 0 ? blocks[blockIndex] : undefined;
        if (!current || current.type !== 'tool_use') return;
        blocks[blockIndex] = {
          ...current,
          ...(event.input !== undefined ? { input: event.input } : {}),
          ...(event.result !== undefined ? { result: event.result } : {}),
          ...(event.error !== undefined ? { error: event.error } : {}),
          ...(event.meta !== undefined ? { resultMeta: event.meta } : {}),
        };
        const messages = active.messages.slice();
        messages[assistantIndex] = { ...assistant, blocks };
        set({
          active: { ...active, messages, updatedAt: Date.now() },
        });
        return;
      }

      if (event.type === 'block_start') {
        const assistantIndex = getAssistantIndex(active.messages);
        if (assistantIndex < 0) return;
        const assistant = active.messages[assistantIndex];
        if (!assistant) return;
        const blocks = assistant.blocks.slice();
        let position = state.streamBlockIndex[event.index];
        if (position === undefined) {
          position = blocks.length;
          blocks.push(event.block);
        } else {
          blocks[position] = event.block;
        }
        const messages = active.messages.slice();
        messages[assistantIndex] = { ...assistant, blocks };
        set({
          active: { ...active, messages, updatedAt: Date.now() },
          streamBlockIndex: { ...state.streamBlockIndex, [event.index]: position },
        });
        return;
      }

      if (event.type === 'block_delta') {
        const assistantIndex = getAssistantIndex(active.messages);
        if (assistantIndex < 0) return;
        const assistant = active.messages[assistantIndex];
        if (!assistant) return;
        const blocks = assistant.blocks.slice();
        let position = state.streamBlockIndex[event.index];

        if (position === undefined) {
          // 正常流程会有 block_start；这里兼容缺少 block_start 的情况。
          const base = createFallbackBlock(event.delta);
          position = blocks.length;
          blocks.push(base);
        }

        const current = blocks[position];
        if (!current) return;
        blocks[position] = applyBlockDelta(current, event.delta);
        const messages = active.messages.slice();
        messages[assistantIndex] = { ...assistant, blocks };
        set({
          active: { ...active, messages, updatedAt: Date.now() },
          streamBlockIndex: { ...state.streamBlockIndex, [event.index]: position },
        });
        return;
      }

      if (event.type === 'message_delta') {
        set(
          updateAssistant((m) => ({
            ...m,
            meta: {
              ...m.meta,
              stopReason: event.stopReason,
              // usage 暂不持久化到消息，但触发一次更新以便调试时可见
            },
          }))
        );
        return;
      }

      if (event.type === 'done' || event.type === 'aborted' || event.type === 'error') {
        startsInFlight.delete(message.requestId);
        abortBeforeStart.delete(message.requestId);
        const status =
          event.type === 'done'
            ? 'done'
            : event.type === 'aborted'
              ? 'stopped'
              : 'error';
        set(
          updateAssistant((m) => {
            const content = getTextFromBlocks(m.blocks) || m.content;
            return {
              ...m,
              content,
              status,
              error:
                event.type === 'error'
                  ? event.message
                  : event.type === 'aborted'
                    ? undefined
                    : undefined,
            };
          })
        );
        set({
          streaming: false,
          requestId: null,
          streamConversationId: null,
          streamBlockIndex: {},
        });
        if (event.type === 'error' && event.code === 'no-key') {
          openSettingsPage();
        }
        // assistant 的终态内容由 background 统一写库，这里不再全量覆盖保存，
        // 避免用户紧接着发送下一条时旧快照覆盖新消息。
        const queued = get().queuedPending;
        if (queued) {
          set({ queuedPending: null });
          await get().applyPending(queued);
        }
      }
    },

    handleChatDisconnected: async () => {
      const state = get();
      if (!state.streaming) {
        // 空闲时端口断开（如后台休眠）忽略即可，下次发送会自动重连。
        return;
      }
      if (state.requestId) {
        startsInFlight.delete(state.requestId);
        abortBeforeStart.delete(state.requestId);
      }
      const assistantIndex = state.active
        ? getAssistantIndex(state.active.messages)
        : -1;
      if (assistantIndex >= 0) {
        set(
          updateAssistant((m) => ({
            ...m,
            content: getTextFromBlocks(m.blocks) || m.content,
            status: 'error',
            error: '与扩展后台的连接已断开，请重试',
          }))
        );
      }
      set({
        streaming: false,
        requestId: null,
        streamConversationId: null,
        streamBlockIndex: {},
      });
      get().showToast('与扩展后台的连接已断开，请重试');
      // 兜底：若后台在流式过程中被终止而来不及写库，把内存里的部分内容保存回去。
      const latest = get().active;
      if (latest) {
        try {
          await rpc.saveConversation(latest);
        } catch {
          // 扩展上下文失效时只能刷新页面
        }
      }
      const queued = get().queuedPending;
      if (queued) {
        set({ queuedPending: null });
        await get().applyPending(queued);
      }
    },

    init: async (options) => {
      const restoreActive = options?.restoreActive !== false;
      const consumePending = options?.consumePending !== false;
      try {
        const [settings, conversations] = await Promise.all([
          rpc.getSettingsStatus(),
          rpc.listConversations(),
        ]);
        let activeId: string | null = null;
        let active: ChatConversation | null = null;
        const current = get();
        if (
          restoreActive &&
          !current.activeId &&
          !current.active &&
          conversations.length > 0
        ) {
          const lastId = await readLastConversationId();
          if (lastId && conversations.some((item) => item.id === lastId)) {
            try {
              const conversation = await rpc.getConversation(lastId);
              if (conversation) {
                activeId = conversation.id;
                active = sanitizeConversation(conversation);
              }
            } catch {
              // 读取失败时保持空白新对话
            }
          }
          if (!active) {
            void writeLastConversationId(null);
          }
        }
        set({
          settings,
          conversations,
          ready: true,
          ...(active && activeId ? { activeId, active } : {}),
        });
        if (consumePending) {
          void get().takePending();
        }
      } catch (error) {
        set({
          ready: true,
          toast: error instanceof Error ? error.message : '初始化失败',
        });
      }
    },

    refreshSettings: async () => {
      try {
        set({ settings: await rpc.getSettingsStatus() });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '读取设置失败');
      }
    },

    saveSettings: async (patch) => {
      try {
        const settings = await rpc.saveSettings(patch);
        set({ settings });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : '保存设置失败',
        };
      }
    },

    clearKey: async () => {
      try {
        const settings = await rpc.clearApiKey();
        set({ settings });
        get().showToast('已清除 API Key');
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : '清除 API Key 失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    testKey: async () => {
      try {
        await rpc.testConnection();
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : '连接测试失败',
        };
      }
    },

    newChat: () => {
      if (get().streaming) return;
      set({
        activeId: null,
        active: null,
        draft: '',
        quote: null,
        streamBlockIndex: {},
      });
      void writeLastConversationId(null);
    },

    selectConversation: async (id) => {
      if (get().streaming) return;
      try {
        const conversation = await rpc.getConversation(id);
        if (!conversation) {
          get().showToast('对话不存在');
          return;
        }
        set({
          activeId: id,
          active: sanitizeConversation(conversation),
          quote: null,
          streamBlockIndex: {},
        });
        void writeLastConversationId(id);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '加载对话失败');
      }
    },

    deleteConversation: async (id) => {
      if (get().streaming) return;
      try {
        await rpc.deleteConversation(id);
        const wasActive = get().activeId === id;
        const conversations = get().conversations.filter((item) => item.id !== id);
        set({
          conversations,
          ...(wasActive ? { activeId: null, active: null } : {}),
        });
        if (wasActive) {
          void writeLastConversationId(null);
        }
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '删除对话失败');
      }
    },

    clearContext: async () => {
      const state = get();
      if (state.streaming) return;
      if (!state.activeId) return;
      try {
        await rpc.deleteConversation(state.activeId);
        set({
          conversations: get().conversations.filter(
            (item) => item.id !== state.activeId
          ),
          activeId: null,
          active: null,
          draft: '',
          quote: null,
          screenshot: null,
          queuedPending: null,
          streamBlockIndex: {},
        });
        void writeLastConversationId(null);
        get().showToast('已清空上下文并删除当前对话');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '清空上下文失败');
      }
    },

    setDraft: (value) => set({ draft: value }),

    clearQuote: () => set({ quote: null }),

    send: async () => {
      const state = get();
      if (state.streaming) return;
      if (!state.settings?.configured) {
        openSettingsPage();
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      const text = state.draft.trim();
      const quote = state.quote ?? undefined;
      if (!text && !state.screenshot && !quote) return;
      const displayText = text || (quote ? '解读以下内容：' : '请描述这张图片');
      let apiContent = text;
      if (quote) {
        apiContent = formatQuoteForApi(text, quote);
      } else if (state.pageIncluded) {
        try {
          const page = await fetchActivePageContext();
          set({ pageContext: page });
          apiContent = formatPageContextForApi(page, displayText);
        } catch (error) {
          const message = error instanceof Error ? error.message : '读取当前页面失败';
          if (message.includes('授权')) {
            openSettingsPage();
          }
          get().showToast(message);
          return;
        }
      }
      await beginSend({
        displayText,
        apiContent: apiContent || displayText,
        titleText: text || quote?.text,
        quote,
        images: state.screenshot ? [state.screenshot] : undefined,
      });
    },

    retryAssistant: async () => {
      const state = get();
      if (state.streaming) return;
      if (!state.settings?.configured) {
        openSettingsPage();
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      const active = state.active;
      if (!active || active.messages.length === 0) return;
      const last = active.messages[active.messages.length - 1];
      if (!last || last.role !== 'assistant' || last.status !== 'error') return;
      // 重试时丢弃失败的 assistant 消息（含半截工具调用），从上一个用户消息重新生成。
      const history = active.messages.slice(0, -1);
      if (history[history.length - 1]?.role !== 'user') return;
      const conversation: ChatConversation = {
        ...active,
        updatedAt: Date.now(),
        messages: history,
      };
      await startAssistantReply({
        conversation,
        history,
        settings: state.settings,
      });
    },

    stop: () => {
      const requestId = get().requestId;
      if (!requestId) return;
      if (startsInFlight.has(requestId)) {
        // chat:start 还在等待保存完成；先记下中止请求，等 start 发出后补发 abort。
        abortBeforeStart.add(requestId);
        return;
      }
      try {
        ensureChatClient().post({ type: 'chat:abort', requestId });
      } catch {
        void get().handleChatDisconnected();
      }
    },

    setThinking: async (value) => {
      try {
        const settings = await rpc.saveSettings({ thinking: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setSearch: async (value) => {
      try {
        const settings = await rpc.saveSettings({ search: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setTranslateTarget: async (value) => {
      try {
        const settings = await rpc.saveSettings({ translateTarget: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setDisplayMode: async (value) => {
      try {
        const settings = await rpc.saveSettings({ displayMode: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setSelectionToolbar: async (value) => {
      try {
        const settings = await rpc.saveSettings({ selectionToolbar: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setFloatingIcon: async (value) => {
      try {
        const settings = await rpc.saveSettings({ floatingIcon: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setTranslateCode: async (value) => {
      try {
        const settings = await rpc.saveSettings({ translateCode: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setTranslateContext: async (value) => {
      try {
        const settings = await rpc.saveSettings({ translateContext: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    setTranslateContextChars: async (value) => {
      try {
        const settings = await rpc.saveSettings({ translateContextChars: value });
        set({ settings });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '保存设置失败');
      }
    },

    togglePageContext: async () => {
      const state = get();
      if (state.pageIncluded) {
        set({ pageIncluded: false });
        return;
      }
      if (state.pageLoading) return;
      set({ pageLoading: true });
      try {
        const page = await fetchActivePageContext();
        set({ pageContext: page, pageIncluded: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : '读取当前页面失败';
        if (message.includes('授权')) {
          openSettingsPage();
        }
        get().showToast(message);
      } finally {
        set({ pageLoading: false });
      }
    },

    clearPageContext: () =>
      set({ pageContext: null, pageIncluded: false, pageLoading: false }),

    takePending: async () => {
      try {
        const pending = await rpc.takePendingSelection();
        if (!pending) return;
        if (get().streaming) {
          set({ queuedPending: pending });
          get().showToast('当前正在生成，操作已排队');
          return;
        }
        await get().applyPending(pending);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '读取划词请求失败');
      }
    },

    applyPending: async (pending) => {
      if (get().streaming) {
        set({ queuedPending: pending });
        return;
      }
      const text = pending.text.trim();
      if (!text) return;

      if (pending.action === 'quote') {
        set({
          quote: { text, page: pending.page },
          focusTick: get().focusTick + 1,
        });
        return;
      }

      const state = get();
      if (pending.action === 'explain') {
        const quote: QuoteAttachment = { text, page: pending.page };
        if (!state.settings?.configured) {
          set({
            quote,
            focusTick: state.focusTick + 1,
          });
          openSettingsPage();
          get().showToast('请先配置 DeepSeek API Key');
          return;
        }
        await beginSend({
          displayText: '解读以下内容：',
          apiContent: formatQuoteForApi('', quote),
          titleText: text,
          newConversation: true,
          quote,
          // 划词解读不应清空用户输入框里已有的草稿、引用或截图。
          clearComposer: false,
        });
        return;
      }

      // 兼容旧版本排队下来的划词翻译请求；新翻译已改为页面内流式卡片。
      const prompt = buildSelectionPrompt(
        pending.action,
        text,
        pending.page,
        state.settings?.translateTarget ?? '简体中文'
      );
      if (!state.settings?.configured) {
        set({
          draft: prompt.displayText,
          focusTick: state.focusTick + 1,
        });
        openSettingsPage();
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      await beginSend({
        displayText: prompt.displayText,
        apiContent: prompt.apiContent,
        titleText: text,
        newConversation: true,
      });
    },

    focusComposer: () => set((state) => ({ focusTick: state.focusTick + 1 })),

    captureScreenshot: async () => {
      const state = get();
      if (state.screenshotLoading) return;
      if (!state.settings?.configured) {
        openSettingsPage();
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      set({ screenshotLoading: true });
      try {
        const granted = await ensureScreenshotPermission();
        if (!granted) {
          get().showToast(
            '需要授权截图访问才能使用截图提问，可在设置页的“截图权限”中授权'
          );
          return;
        }
        // 后台会在截图前通知当前页面的 content script 隐藏扩展自身的页面内 UI。
        const dataUrl = (await rpc.captureScreenshot()).dataUrl;
        const uploaded = await rpc.uploadScreenshot(dataUrl);
        set({
          screenshot: {
            id: makeId('screenshot'),
            fileId: uploaded.fileId,
            dataUrl,
            mediaType: uploaded.mediaType,
            name: uploaded.mediaType.includes('png')
              ? 'screenshot.png'
              : 'screenshot.jpg',
            createdAt: Date.now(),
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : '截图失败';
        get().showToast(
          /user gesture/i.test(message)
            ? '请到设置页的“截图权限”中授权后重试'
            : message
        );
      } finally {
        set({ screenshotLoading: false });
      }
    },

    removeScreenshot: () => set({ screenshot: null }),

    refreshConversations: async () => {
      try {
        set({ conversations: await rpc.listConversations() });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '读取历史失败');
      }
    },

    exportConversationMarkdown: async (id) => {
      if (!id) {
        get().showToast('请选择要导出的对话');
        return;
      }
      try {
        const conversation = await rpc.getConversation(id);
        if (!conversation) {
          get().showToast('对话不存在');
          return;
        }
        downloadText(
          `${safeFilename(conversation.title)}.md`,
          conversationToMarkdown(conversation),
          'text/markdown;charset=utf-8'
        );
        get().showToast('已导出当前对话（Markdown）');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    exportAllJson: async () => {
      try {
        const all = await rpc.getAllConversations();
        const date = new Date().toISOString().slice(0, 10);
        downloadText(
          `deepseek-sidebar-history-${date}.json`,
          conversationsToJson(all),
          'application/json;charset=utf-8'
        );
        get().showToast(`已导出 ${all.length} 个对话（JSON）`);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    clearAllHistory: async () => {
      if (get().streaming) {
        get().showToast('正在生成回复，请稍后再清空历史');
        return;
      }
      try {
        await rpc.clearAllConversations();
        set({ conversations: [], activeId: null, active: null });
        void writeLastConversationId(null);
        get().showToast('已清空本地历史');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '清空失败');
      }
    },

    showToast: (message) => {
      set({ toast: message });
      window.setTimeout(() => {
        if (get().toast === message) {
          set({ toast: null });
        }
      }, 2800);
    },

    clearToast: () => set({ toast: null }),
  };
});
