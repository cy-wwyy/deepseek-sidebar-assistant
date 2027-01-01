import {
  applyBlockDelta,
  createFallbackBlock,
} from '../../core/deepseek/accumulator';
import { getTextFromBlocks } from '../../core/deepseek/request';
import { createId } from '../../core/id';
import { formatQuoteForApi, MAX_SELECTION_TEXT_CHARS } from '../../core/page';
import * as rpc from '../../core/rpc';
import { MAX_FOLLOW_UP_QUESTIONS } from '../../core/suggestions';
import {
  createUsageAccumulator,
  hasUsage,
  type UsageAccumulator,
} from '../../core/usage';
import type {
  AppMessage,
  ChatConversation,
  KnowledgeCard,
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
  | 'sendFollowUp'
  | 'retryAssistant'
  | 'regenerateMessage'
  | 'editUserMessageAndResend'
  | 'rollbackToMessage'
  | 'generateKnowledgeCardFromMessage'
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
  let usageTracker: {
    requestId: string;
    accumulator: UsageAccumulator;
  } | null = null;
  const getUsageAccumulator = (requestId: string): UsageAccumulator => {
    if (!usageTracker || usageTracker.requestId !== requestId) {
      usageTracker = {
        requestId,
        accumulator: createUsageAccumulator(),
      };
    }
    return usageTracker.accumulator;
  };
  let followUpSeq = 0;

  const requestFollowUps = async (
    conversationId: string,
    assistantMessageId: string
  ) => {
    const seq = ++followUpSeq;
    try {
      const result = await rpc.generateFollowUps(
        conversationId,
        assistantMessageId
      );
      if (seq !== followUpSeq) return;
      const current = get();
      if (
        current.activeId !== conversationId ||
        current.streaming ||
        current.settings?.followUpSuggestions === false
      ) {
        return;
      }
      const active = current.active;
      if (!active) return;
      const assistantIndex = getAssistantIndex(active.messages);
      const latestAssistant =
        assistantIndex >= 0 ? active.messages[assistantIndex] : undefined;
      if (!latestAssistant || latestAssistant.id !== assistantMessageId) {
        return;
      }
      const questions = Array.isArray(result.questions)
        ? result.questions
            .filter(
              (question): question is string =>
                typeof question === 'string' && question.trim().length > 0
            )
            .slice(0, MAX_FOLLOW_UP_QUESTIONS)
        : [];
      if (questions.length > 0) {
        set({ followUps: questions });
      }
    } catch {
      // 推荐追问属于辅助功能，生成失败时静默忽略
    }
  };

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
    followUpSeq += 1;
    set({
      activeId: conversation.id,
      active: conversation,
      conversations: upsertSummary(get().conversations, conversation),
      followUps: [],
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
      const usageAccumulator = getUsageAccumulator(message.requestId);

      if (event.type === 'start') {
        const usage = usageAccumulator.merge(event.usage);
        set(
          updateAssistantState(get, (m) => ({
            ...m,
            meta: {
              ...m.meta,
              ...(event.model !== undefined ? { model: event.model } : {}),
              ...(hasUsage(usage) ? { usage } : {}),
            },
          }))
        );
        return;
      }

      if (event.type === 'round_start') {
        // 上一轮本地工具执行完成后开始新一轮请求：归档上一轮 usage 并累计工具轮数。
        usageAccumulator.foldRound();
        const usage = usageAccumulator.total();
        set(
          updateAssistantState(get, (m) => ({
            ...m,
            meta: {
              ...m.meta,
              toolRounds: (m.meta?.toolRounds ?? 0) + 1,
              ...(hasUsage(usage) ? { usage } : {}),
            },
          }))
        );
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
        const usage = usageAccumulator.merge(event.usage);
        set(
          updateAssistantState(get, (m) => ({
            ...m,
            meta: {
              ...m.meta,
              ...(event.stopReason !== undefined
                ? { stopReason: event.stopReason }
                : {}),
              ...(hasUsage(usage) ? { usage } : {}),
            },
          }))
        );
        return;
      }

      if (event.type === 'done' || event.type === 'aborted' || event.type === 'error') {
        startsInFlight.delete(message.requestId);
        abortBeforeStart.delete(message.requestId);
        const usage = usageAccumulator.finish();
        usageTracker = null;
        const status =
          event.type === 'done'
            ? 'done'
            : event.type === 'aborted'
              ? 'stopped'
              : 'error';
        set(
          updateAssistantState(get, (m) => {
            const content = getTextFromBlocks(m.blocks) || m.content;
            const toolCalls = m.blocks.filter(
              (block) => block.type === 'tool_use'
            ).length;
            return {
              ...m,
              content,
              status,
              error: event.type === 'error' ? event.message : undefined,
              meta: {
                ...m.meta,
                ...(hasUsage(usage) ? { usage } : {}),
                ...(toolCalls > 0 ? { toolCalls } : {}),
              },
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
        if (event.type === 'done') {
          const latest = get();
          const latestActive = latest.active;
          if (
            latestActive &&
            !latest.streaming &&
            latest.settings?.followUpSuggestions !== false
          ) {
            const assistantIndex = getAssistantIndex(latestActive.messages);
            const assistant =
              assistantIndex >= 0
                ? latestActive.messages[assistantIndex]
                : undefined;
            if (
              assistant &&
              assistant.role === 'assistant' &&
              assistant.status === 'done'
            ) {
              void requestFollowUps(latestActive.id, assistant.id);
            }
          }
        }
      }
    },

    handleChatDisconnected: async () => {
      const state = get();
      if (!state.streaming) {
        // 空闲时端口断开（如后台休眠）忽略即可，下次发送会自动重连。
        return;
      }
      usageTracker = null;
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
        followUps: [],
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

    sendFollowUp: async (question) => {
      const state = get();
      if (state.streaming) {
        get().showToast('正在生成回复，请稍候');
        return;
      }
      const text = question.trim();
      if (!text) return;
      followUpSeq += 1;
      set({ followUps: [] });
      // 追问直接作为新一轮用户消息发送，不清空用户已写的草稿/引用/截图。
      await beginSend({
        displayText: text,
        titleText: text,
        clearComposer: false,
      });
    },

    regenerateMessage: async (assistantMessageId) => {
      const state = get();
      if (state.streaming) {
        get().showToast('正在生成回复，请稍候');
        return false;
      }
      if (!state.settings?.configured) {
        openSettingsPage(get);
        get().showToast('请先配置 DeepSeek API Key');
        return false;
      }
      const active = state.active;
      if (!active) return false;
      const assistantIndex = active.messages.findIndex(
        (message) =>
          message.id === assistantMessageId && message.role === 'assistant'
      );
      if (assistantIndex < 0) return false;
      const history = active.messages.slice(0, assistantIndex);
      if (history[history.length - 1]?.role !== 'user') {
        get().showToast('找不到对应的用户提问，无法重新生成');
        return false;
      }
      const removedIds = active.messages
        .slice(assistantIndex)
        .map((message) => message.id);
      const conversation: ChatConversation = {
        ...active,
        updatedAt: Date.now(),
        messages: history,
      };
      return startAssistantReply({
        conversation,
        history,
        settings: state.settings,
        persist: { mode: 'existing', removeIds: removedIds },
      });
    },

    editUserMessageAndResend: async (userMessageId, content) => {
      const state = get();
      if (state.streaming) {
        get().showToast('正在生成回复，请稍候');
        return false;
      }
      if (!state.settings?.configured) {
        openSettingsPage(get);
        get().showToast('请先配置 DeepSeek API Key');
        return false;
      }
      const active = state.active;
      if (!active) return false;
      const index = active.messages.findIndex(
        (message) => message.id === userMessageId && message.role === 'user'
      );
      if (index < 0) {
        get().showToast('消息不存在');
        return false;
      }
      const text = content.trim();
      if (!text) {
        get().showToast('消息内容不能为空');
        return false;
      }
      const original = active.messages[index];
      if (!original) return false;
      const { apiContent: _oldApiContent, ...rest } = original;
      const updatedUser: AppMessage = {
        ...rest,
        content: text,
        ...(original.quote
          ? { apiContent: formatQuoteForApi(text, original.quote) }
          : {}),
      };
      const history = [...active.messages.slice(0, index), updatedUser];
      const removedIds = active.messages
        .slice(index + 1)
        .map((message) => message.id);
      const conversation: ChatConversation = {
        ...active,
        updatedAt: Date.now(),
        messages: history,
      };
      return startAssistantReply({
        conversation,
        history,
        settings: state.settings,
        persist: {
          mode: 'existing',
          upsert: [updatedUser],
          removeIds: removedIds,
        },
      });
    },

    generateKnowledgeCardFromMessage: async (assistantMessageId) => {
      const state = get();
      if (state.streaming) {
        get().showToast('正在生成回复，请稍候');
        return null;
      }
      if (!state.settings?.configured) {
        openSettingsPage(get);
        get().showToast('请先配置 DeepSeek API Key');
        return null;
      }
      const active = state.active;
      if (!active) return null;
      try {
        const card: KnowledgeCard = await rpc.generateCard({
          kind: 'conversation',
          conversationId: active.id,
          messageId: assistantMessageId,
        });
        get().showToast(`已生成知识卡片「${card.title}」`);
        return card;
      } catch (error) {
        get().showToast(
          error instanceof Error ? error.message : '生成知识卡片失败'
        );
        return null;
      }
    },

    rollbackToMessage: async (messageId) => {
      const state = get();
      if (state.streaming) {
        get().showToast('正在生成回复，请稍候');
        return false;
      }
      const active = state.active;
      if (!active) return false;
      const index = active.messages.findIndex(
        (message) => message.id === messageId
      );
      if (index < 0) {
        get().showToast('消息不存在');
        return false;
      }
      const removed = active.messages.slice(index + 1);
      if (removed.length === 0) return true;
      const removedIds = removed.map((message) => message.id);
      const now = Date.now();
      const nextActive: ChatConversation = {
        ...active,
        messages: active.messages.slice(0, index + 1),
        updatedAt: Math.max(active.updatedAt, now),
      };
      // 先更新界面再写库，避免等待期间用户发送/编辑导致数据库与界面分叉。
      followUpSeq += 1;
      set({
        active: nextActive,
        conversations: upsertSummary(get().conversations, nextActive),
        followUps: [],
      });
      try {
        const patched = await rpc.patchConversation(active.id, {
          removeIds: removedIds,
        });
        if (!patched) {
          await rpc.saveConversation(nextActive);
        }
        get().showToast('已回退到该消息');
        return true;
      } catch (error) {
        const current = get();
        if (
          current.activeId === active.id &&
          !current.streaming &&
          current.active?.updatedAt === nextActive.updatedAt
        ) {
          set({
            active,
            conversations: upsertSummary(current.conversations, active),
          });
        }
        get().showToast(
          error instanceof Error ? error.message : '回退失败'
        );
        return false;
      }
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
