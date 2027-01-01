import { streamDeepSeekResponse } from '../core/deepseek/client';
import { getConversation } from '../core/db';
import { getSettings } from '../core/settings';
import {
  buildFollowUpConversationText,
  FOLLOW_UP_SYSTEM_PROMPT,
  MAX_FOLLOW_UP_QUESTIONS,
  parseFollowUpQuestions,
} from '../core/suggestions';
import type { AppMessage } from '../core/types';

const FOLLOW_UP_TIMEOUT_MS = 20000;

/**
 * 根据会话中指定助手回复及其前文，调用 DeepSeek 生成 3 条推荐追问。
 * 设置关闭、缺少 API Key、会话不存在或调用失败时静默返回空数组。
 */
export async function generateFollowUpQuestions(
  conversationId: string,
  assistantMessageId?: string
): Promise<{ questions: string[] }> {
  const settings = await getSettings();
  if (settings.followUpSuggestions === false) {
    return { questions: [] };
  }
  if (!settings.apiKey) {
    return { questions: [] };
  }
  const conversation = await getConversation(conversationId);
  if (!conversation) {
    return { questions: [] };
  }
  const context = buildFollowUpConversationText(
    conversation,
    assistantMessageId
  );
  if (!context) {
    return { questions: [] };
  }
  const requestMessage: AppMessage = {
    id: 'follow-up-request',
    role: 'user',
    content: context,
    blocks: [],
    createdAt: Date.now(),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FOLLOW_UP_TIMEOUT_MS);
  let output = '';
  try {
    for await (const event of streamDeepSeekResponse(
      [requestMessage],
      {
        thinking: false,
        search: false,
        system: FOLLOW_UP_SYSTEM_PROMPT,
        includeTools: false,
      },
      controller.signal,
      settings.apiKey
    )) {
      if (
        event.type === 'block_delta' &&
        event.delta.type === 'text_delta'
      ) {
        output += event.delta.text;
      }
    }
  } catch {
    return { questions: [] };
  } finally {
    clearTimeout(timer);
  }
  return {
    questions: parseFollowUpQuestions(output).slice(
      0,
      MAX_FOLLOW_UP_QUESTIONS
    ),
  };
}
