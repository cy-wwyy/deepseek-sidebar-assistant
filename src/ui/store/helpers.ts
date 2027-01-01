import * as rpc from '../../core/rpc';
import type {
  AppMessage,
  ChatConversation,
  ConversationSummary,
} from '../../core/types';
import { LAST_CONVERSATION_KEY } from '../../core/uiSettings';
import type { SidebarState, StoreGet } from './types';

export function makeTitle(text: string): string {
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

export function upsertSummary(
  list: ConversationSummary[],
  conversation: ChatConversation
): ConversationSummary[] {
  const summary = toSummary(conversation);
  const rest = list.filter((item) => item.id !== conversation.id);
  return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getAssistantIndex(messages: AppMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'assistant') {
      return index;
    }
  }
  return -1;
}

export function sanitizeConversation(conversation: ChatConversation): ChatConversation {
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

export async function readLastConversationId(): Promise<string | null> {
  try {
    const stored = await chrome.storage.local.get(LAST_CONVERSATION_KEY);
    const value = stored[LAST_CONVERSATION_KEY];
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

export async function writeLastConversationId(id: string | null): Promise<void> {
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

/** 设置统一在独立设置页中修改；侧边栏/浮窗内不再弹出设置对话框。 */
export function openSettingsPage(get: StoreGet): void {
  void rpc.openOptionsPage().catch((error) => {
    get().showToast(error instanceof Error ? error.message : '打开设置页失败');
  });
}

/** 用更新函数修改当前会话中的最后一条 assistant 消息。 */
export function updateAssistantState(
  get: StoreGet,
  updater: (message: AppMessage) => AppMessage
): Partial<SidebarState> {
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
}
