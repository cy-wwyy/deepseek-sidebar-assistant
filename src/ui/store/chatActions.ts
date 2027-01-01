import {
  applyBlockDelta,
  createFallbackBlock,
} from '../../core/deepseek/accumulator';
import { getTextFromBlocks } from '../../core/deepseek/request';
import { createId } from '../../core/id';
import { formatQuoteForApi, MAX_SELECTION_TEXT_CHARS } from '../../core/page';
import * as rpc from '../../core/rpc';
import type {
  AppMessage,
  ChatConversation,
  QuoteAttachment,
  ScreenshotAttachment,
  SettingsStatus,
} from '../../core/types';
import {
  getAssistantIndex,
  makeTitle,
  openSettingsPage,
  updateAssistantState,
  upsertSummary,
  writeLastConversationId,
} from './helpers';
import type { SidebarState, StoreContext } from './types';

type ChatClient = ReturnType<typeof rpc.connectChatPort>;

type ChatActions = Pick<
  SidebarState,
  | 'handleChatEvent'
  | 'handleChatDisconnected'
  | 'send'
  | 'retryAssistant'
  | 'stop'
  | 'takePending'
  | 'applyPending'
>;

export function createChatActions({ set, get }: StoreContext): ChatActions {
  let chatClient: ChatClient | null = null;
  // requestId 已创建但 chat:start 尚未发出（正在等待会话落库）时，
  // 暂停/中止请求需要等 chat:start 发出后再发送 chat:abort。
  const startsInFlight = new Set<string>();
  const abortBeforeStart = new Set<string>();

  const ensureChatClient = (): ChatClient => {
    if (!chatClient) {
      chatClient = rpc.connectChatPort(
        (message) => {
          void get().handleChatEvent(message);
        },
        () => {
          void get().handleChatDisconnected();
        }
      );
    }
    return chatClient;
  };

  const startAssistantReply = async (input: {
    conversation: ChatConversation;
    history: AppMessage[];
    settings: SettingsStatus;
    clearComposer?: boolean;
    persist?:
      | { mode: 'new' }
      | { mode: 'existing'; upsert?: AppMessage[]; removeIds?: string[] };
  }): Promise<boolean> => {
    const state = get();
    if (state.streaming) return false;
    if (!input.settings.configured) {
      openSettingsPage(get);
      get().showToast('请先配置 DeepSeek API Key');
      return false;
    }
    const now = Date.now();
    const assistantMessage: AppMessage = {
      id: createId('msg'),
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
    const requestId = createId('request');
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
    const persist = input.persist ?? { mode: 'new' };
    try {
      // 先落库（user 消息 + assistant 占位）再发起流式请求，
      // 确保后台的终态快照总能找到目标会话与消息。
      // 已有会话按消息增量补丁写入，避免其他窗口写入的历史被整对象覆盖。
      if (persist.mode === 'existing') {
        const patched = await rpc.patchConversation(conversation.id, {
          upsert: [...(persist.upsert ?? []), assistantMessage],
          ...(persist.removeIds && persist.removeIds.length > 0
            ? { removeIds: persist.removeIds }
            : {}),
        });
        if (!patched) {
          await rpc.saveConversation(conversation);
        }
      } else {
        await rpc.saveConversation(conversation);
      }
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
        ...updateAssistantState(get, (m) => ({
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
      const failedAssistant = latest?.messages.find(
        (message) => message.id === assistantMessage.id
      );
      if (latest && failedAssistant) {
        try {
          const patched = await rpc.patchConversation(latest.id, {
            upsert: [failedAssistant],
          });
          if (!patched) {
            await rpc.saveConversation(latest);
          }
        } catch {
          // 扩展上下文失效时只能刷新页面
        }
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
      openSettingsPage(get);
      get().showToast('请先配置 DeepSeek API Key');
      return false;
    }

    const now = Date.now();
    const userMessage: AppMessage = {
      id: createId('msg'),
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

    const continuing = !input.newConversation && Boolean(state.active);
    let baseConversation: ChatConversation;
    if (continuing && state.active) {
      baseConversation = {
        ...state.active,
        updatedAt: now,
        messages: [...state.active.messages, userMessage],
      };
    } else {
      baseConversation = {
        id: createId('chat'),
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
      persist: continuing
        ? { mode: 'existing', upsert: [userMessage] }
        : { mode: 'new' },
    });
  };

  return {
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
          updateAssistantState(get, (m) => ({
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
          updateAssistantState(get, (m) => ({
            ...m,
            meta: {
              ...m.meta,
              stopReason: event.stopReason,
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
          updateAssistantState(get, (m) => {
            const content = getTextFromBlocks(m.blocks) || m.content;
            return {
              ...m,
              content,
              status,
              error: event.type === 'error' ? event.message : undefined,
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
          openSettingsPage(get);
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
          updateAssistantState(get, (m) => ({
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
      // 兜底：若后台在流式过程中被终止而来不及写库，把内存里的部分内容补写回去。
      const latest = get().active;
      if (latest) {
        const assistantIndex = getAssistantIndex(latest.messages);
        const assistant =
          assistantIndex >= 0 ? latest.messages[assistantIndex] : undefined;
        if (assistant) {
          try {
            const patched = await rpc.patchConversation(latest.id, {
              upsert: [assistant],
            });
            if (!patched) {
              await rpc.saveConversation(latest);
            }
          } catch {
            // 扩展上下文失效时只能刷新页面
          }
        }
      }
      const queued = get().queuedPending;
      if (queued) {
        set({ queuedPending: null });
        await get().applyPending(queued);
      }
    },

    send: async () => {
      const state = get();
      if (state.streaming) return;
      if (!state.settings?.configured) {
        openSettingsPage(get);
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      const text = state.draft.trim();
      const quote = state.quote ?? undefined;
      if (!text && !state.screenshot && !quote) return;
      const displayText = text || (quote ? '解读以下内容：' : '请描述这张图片');
      const apiContent = quote ? formatQuoteForApi(text, quote) : text;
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
        openSettingsPage(get);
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
        persist: { mode: 'existing', removeIds: [last.id] },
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
      if (text.length > MAX_SELECTION_TEXT_CHARS) {
        get().showToast(
          `选中的文字过长（最多 ${MAX_SELECTION_TEXT_CHARS} 字），请分段后重试`
        );
        return;
      }

      // 兼容旧版本遗留在 session storage 中的未知/翻译动作，直接忽略。
      const action: string = pending.action;
      if (action === 'quote') {
        set({
          quote: { text, page: pending.page },
          focusTick: get().focusTick + 1,
        });
        return;
      }
      if (action !== 'explain') return;

      const state = get();
      const quote: QuoteAttachment = { text, page: pending.page };
      if (!state.settings?.configured) {
        set({
          quote,
          focusTick: state.focusTick + 1,
        });
        openSettingsPage(get);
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
    },
  };
}
