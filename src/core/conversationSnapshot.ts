import { getTextFromBlocks } from './deepseek/request';
import type { AppMessage, ChatConversation, ReplyBlock } from './types';

export type AssistantSnapshot = {
  assistantMessageId: string;
  blocks: ReplyBlock[];
  status: 'done' | 'stopped' | 'error';
  error?: string;
  meta?: AppMessage['meta'];
};

/**
 * 用后台累积的完整 blocks 更新会话中指定的 assistant 消息。
 * 只修改目标消息，不覆盖会话中的其他消息或后续变更。
 */
export function applyAssistantSnapshot(
  conversation: ChatConversation,
  snapshot: AssistantSnapshot
): ChatConversation {
  const index = conversation.messages.findIndex(
    (message) =>
      message.id === snapshot.assistantMessageId && message.role === 'assistant'
  );
  if (index < 0) return conversation;
  const current = conversation.messages[index];
  if (!current) return conversation;

  const { error: _previousError, ...rest } = current;
  const content = getTextFromBlocks(snapshot.blocks) || current.content;
  const next: AppMessage = {
    ...rest,
    blocks: snapshot.blocks,
    content,
    status: snapshot.status,
    meta: { ...current.meta, ...snapshot.meta },
    ...(snapshot.error !== undefined ? { error: snapshot.error } : {}),
  };
  const messages = conversation.messages.slice();
  messages[index] = next;
  return {
    ...conversation,
    messages,
    updatedAt: Math.max(conversation.updatedAt, Date.now()),
  };
}
