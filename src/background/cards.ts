import {
  buildCardUserPrompt,
  buildConversationCardSource,
  buildSelectionCardSource,
  CARD_SYSTEM_PROMPT,
  createKnowledgeCard,
  MAX_CARD_SOURCE_CHARS,
  parseKnowledgeCardOutput,
  type KnowledgeCardGenerateInput,
} from '../core/cards';
import { collectConversationPages } from '../core/conversationList';
import { addCard, getConversation } from '../core/db';
import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
} from '../core/deepseek/client';
import { getTextFromBlocks } from '../core/deepseek/request';
import { createId } from '../core/id';
import { getSettings } from '../core/settings';
import type { AppMessage, KnowledgeCard } from '../core/types';

const CARD_TIMEOUT_MS = 30000;

async function buildSourceAndPrompt(input: KnowledgeCardGenerateInput): Promise<{
  source: ReturnType<typeof buildSelectionCardSource>;
  prompt: Parameters<typeof buildCardUserPrompt>[0];
}> {
  if (input.kind === 'selection') {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) throw new Error('选中内容不能为空');
    if (text.length > MAX_CARD_SOURCE_CHARS) {
      throw new Error(
        `选中内容过长（最多 ${MAX_CARD_SOURCE_CHARS} 字），请分段后生成知识卡片`
      );
    }
    const source = buildSelectionCardSource(text, input.page);
    return {
      source,
      prompt: { text, page: source.page },
    };
  }

  const conversationId =
    typeof input.conversationId === 'string' ? input.conversationId.trim() : '';
  const messageId =
    typeof input.messageId === 'string' ? input.messageId.trim() : '';
  if (!conversationId || !messageId) {
    throw new Error('缺少对话或消息 ID');
  }
  const conversation = await getConversation(conversationId);
  if (!conversation) throw new Error('对话不存在');
  const index = conversation.messages.findIndex(
    (message) => message.id === messageId && message.role === 'assistant'
  );
  if (index < 0) throw new Error('找不到要生成卡片的助手回复');
  const replyMessage = conversation.messages[index];
  if (!replyMessage) throw new Error('找不到要生成卡片的助手回复');
  const replyText = (
    getTextFromBlocks(replyMessage.blocks ?? []) || replyMessage.content
  ).trim();
  if (!replyText) throw new Error('助手回复内容为空，无法生成卡片');

  let question = '';
  let quotedPage: { title: string; url: string } | null = null;
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const message: AppMessage | undefined = conversation.messages[cursor];
    if (!message || message.role !== 'user') continue;
    question = message.content.trim() || message.quote?.text.trim() || '';
    if (message.quote?.page) {
      quotedPage = {
        title: message.quote.page.title,
        url: message.quote.page.url,
      };
    }
    break;
  }
  let page = quotedPage;
  if (!page) {
    const pages = collectConversationPages(conversation);
    if (pages.length === 1 && pages[0]) {
      page = {
        title: pages[0].title ?? '',
        url: pages[0].url,
      };
    }
  }
  const source = buildConversationCardSource({
    conversationId: conversation.id,
    messageId: replyMessage.id,
    conversationTitle: conversation.title,
    replyText,
    page,
  });
  return {
    source,
    prompt: {
      text: replyText.slice(0, MAX_CARD_SOURCE_CHARS),
      page: source.page,
      conversationTitle: conversation.title,
      question: question.slice(0, 1500),
    },
  };
}

/**
 * 调用 DeepSeek 从选中文本或助手回复中提炼知识卡片并保存。
 * 失败时抛出面向用户的错误信息。
 */
export async function generateKnowledgeCard(
  input: KnowledgeCardGenerateInput
): Promise<KnowledgeCard> {
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new DeepSeekRequestError('请先配置 DeepSeek API Key', 'no-key');
  }
  const { source, prompt } = await buildSourceAndPrompt(input);
  const requestMessage: AppMessage = {
    id: 'card-request',
    role: 'user',
    content: buildCardUserPrompt(prompt),
    blocks: [],
    createdAt: Date.now(),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CARD_TIMEOUT_MS);
  let output = '';
  try {
    for await (const event of streamDeepSeekResponse(
      [requestMessage],
      {
        thinking: false,
        search: false,
        system: CARD_SYSTEM_PROMPT,
        includeTools: false,
      },
      controller.signal,
      settings.apiKey
    )) {
      if (event.type === 'block_delta' && event.delta.type === 'text_delta') {
        output += event.delta.text;
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('生成知识卡片超时，请重试');
    }
    throw error instanceof Error ? error : new Error('生成知识卡片失败，请重试');
  } finally {
    clearTimeout(timer);
  }

  const draft = parseKnowledgeCardOutput(output);
  const card = createKnowledgeCard({
    id: createId('card'),
    draft,
    source,
    now: Date.now(),
  });
  await addCard(card);
  return card;
}
