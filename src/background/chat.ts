import {
  applyBlockDelta,
  createFallbackBlock,
} from '../core/deepseek/accumulator';
import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
} from '../core/deepseek/client';
import {
  PAGE_SEARCH_TOOL_NAME,
  PAGE_TOOL_NAME,
} from '../core/deepseek/request';
import { applyAssistantSnapshot } from '../core/conversationSnapshot';
import { updateConversation } from '../core/db';
import {
  formatPageSearchToolResult,
  formatPageToolResult,
} from '../core/page';
import { getSettings } from '../core/settings';
import type {
  ChatPortMessage,
  ChatPortResponse,
  ChatStartMessage,
  LocalToolUseBlock,
  ReplyBlock,
} from '../core/types';
import { errorCode, errorText } from './errors';
import {
  extractPageFromTab,
  getPageSearchOptions,
  getPageToolOptions,
  getReadableTabId,
  searchPageFromTab,
} from './pageTools';

const MAX_LOCAL_TOOL_ROUNDS = 10;

function safePost(port: chrome.runtime.Port, message: ChatPortResponse): void {
  try {
    port.postMessage(message);
  } catch {
    // 侧边栏已经关闭，忽略
  }
}

async function handleChatStart(
  port: chrome.runtime.Port,
  message: ChatStartMessage,
  controller: AbortController
): Promise<void> {
  const send = (event: ChatPortResponse['event']) => {
    safePost(port, { type: 'chat:event', requestId: message.requestId, event });
  };

  const completedBlocks: ReplyBlock[] = [];
  let currentRoundBlocks: ReplyBlock[] = [];
  let model: string | undefined;
  let lastStopReason: string | undefined;

  // 终态快照由后台统一写库：即使界面已关闭或连接断开，已生成内容也不会丢失。
  const finalize = async (
    status: 'done' | 'stopped' | 'error',
    error?: string
  ): Promise<void> => {
    if (!message.conversationId || !message.assistantMessageId) {
      return;
    }
    const blocks = [...completedBlocks, ...currentRoundBlocks];
    try {
      const updated = await updateConversation(
        message.conversationId,
        (conversation) =>
          applyAssistantSnapshot(conversation, {
            assistantMessageId: message.assistantMessageId,
            blocks,
            status,
            ...(error !== undefined ? { error } : {}),
            meta: {
              ...(model !== undefined ? { model } : {}),
              thinking: message.thinking,
              search: message.search,
              ...(lastStopReason !== undefined
                ? { stopReason: lastStopReason }
                : {}),
            },
          })
      );
      if (!updated) {
        console.warn('Assistant message not found while persisting snapshot');
      }
    } catch (persistError) {
      console.warn('Failed to persist assistant message', persistError);
    }
  };

  try {
    const settings = await getSettings();
    if (!settings.apiKey) {
      throw new DeepSeekRequestError('请先配置 DeepSeek API Key', 'no-key');
    }

    const requestMessages = message.messages.slice();

    for (let round = 0; round <= MAX_LOCAL_TOOL_ROUNDS; round += 1) {
      if (round > 0) {
        send({ type: 'round_start' });
      }

      const allowLocalTools = round < MAX_LOCAL_TOOL_ROUNDS;
      const roundBlocks: ReplyBlock[] = [];
      currentRoundBlocks = roundBlocks;
      const indexToBlock = new Map<number, number>();
      const toolInputJson = new Map<number, string>();
      let stopReason: string | undefined;

      for await (const event of streamDeepSeekResponse(
        requestMessages,
        {
          thinking: message.thinking,
          search: message.search,
          includeLocalTools: allowLocalTools,
        },
        controller.signal,
        settings.apiKey
      )) {
        if (event.type === 'start') {
          if (event.model) model = event.model;
          send(event);
          continue;
        }

        if (event.type === 'block_start') {
          const position = roundBlocks.length;
          indexToBlock.set(event.index, position);
          roundBlocks.push(event.block);
          if (event.block.type === 'tool_use') {
            toolInputJson.set(position, '');
          }
          send(event);
          continue;
        }

        if (event.type === 'block_delta') {
          let position = indexToBlock.get(event.index);
          if (position === undefined) {
            if (event.delta.type === 'input_json_delta') {
              send(event);
              continue;
            }
            // 兼容缺少 block_start 的情况。
            position = roundBlocks.length;
            indexToBlock.set(event.index, position);
            const fallback = createFallbackBlock(event.delta);
            roundBlocks.push(fallback);
            if (fallback.type === 'tool_use') {
              toolInputJson.set(position, '');
            }
          }
          const currentRow = roundBlocks[position];
          if (currentRow) {
            roundBlocks[position] = applyBlockDelta(currentRow, event.delta);
            if (
              event.delta.type === 'input_json_delta' &&
              currentRow.type === 'tool_use'
            ) {
              toolInputJson.set(
                position,
                (toolInputJson.get(position) ?? '') + event.delta.partial_json
              );
            }
          }
          send(event);
          continue;
        }

        if (event.type === 'message_delta') {
          stopReason = event.stopReason;
          if (event.stopReason !== undefined) {
            lastStopReason = event.stopReason;
          }
          send(event);
          continue;
        }

        // 中间工具轮的 done 不能发给界面，等确认没有待执行的本地工具后再发。
        if (event.type === 'done') {
          continue;
        }

        if (event.type === 'block_stop') {
          send(event);
          continue;
        }
      }

      const toolEntries = roundBlocks
        .map((block, position) => ({ block, position }))
        .filter(
          (
            entry
          ): entry is { block: LocalToolUseBlock; position: number } =>
            entry.block.type === 'tool_use'
        );
      const hasLocalToolCall =
        toolEntries.length > 0 &&
        (stopReason === 'tool_use' || stopReason === undefined);

      if (!hasLocalToolCall) {
        completedBlocks.push(...roundBlocks);
        currentRoundBlocks = [];
        await finalize('done');
        send({ type: 'done' });
        return;
      }

      if (!allowLocalTools) {
        const errorMessage = '模型连续多次调用本地工具，已停止当前请求。';
        await finalize('error', errorMessage);
        send({
          type: 'error',
          message: errorMessage,
        });
        return;
      }

      for (const { block, position } of toolEntries) {
        if (controller.signal.aborted) {
          await finalize('stopped');
          send({ type: 'aborted' });
          return;
        }

        let input: unknown = block.input ?? {};
        const rawJson = toolInputJson.get(position) ?? '';
        if (rawJson.trim()) {
          try {
            input = JSON.parse(rawJson) as unknown;
          } catch {
            // 保留 content_block_start 中的初始参数，避免因流式分片异常丢掉调用。
          }
        }

        let result: string | undefined;
        let error: string | undefined;
        let meta: LocalToolUseBlock['resultMeta'];

        if (block.name === PAGE_TOOL_NAME) {
          try {
            const tabId = await getReadableTabId(port);
            const page = await extractPageFromTab(
              tabId,
              getPageToolOptions(input)
            );
            result = formatPageToolResult(page);
            meta = {
              title: page.title,
              url: page.url,
              charCount: page.charCount,
              truncated: page.truncated,
              extractedBy: page.extractedBy,
              offset: page.offset,
              returnedChars: page.returnedChars,
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else if (block.name === PAGE_SEARCH_TOOL_NAME) {
          try {
            const tabId = await getReadableTabId(port);
            const search = await searchPageFromTab(
              tabId,
              getPageSearchOptions(input)
            );
            result = formatPageSearchToolResult(search);
            meta = {
              kind: 'page_search',
              title: search.title,
              url: search.url,
              charCount: search.charCount,
              query: search.query,
              totalMatches: search.totalMatches,
              hasMore: search.hasMore,
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else {
          error = `不支持的工具：${block.name}`;
        }

        const updated: LocalToolUseBlock = {
          ...block,
          input,
          ...(result !== undefined ? { result } : {}),
          ...(error !== undefined ? { error } : {}),
          ...(meta !== undefined ? { resultMeta: meta } : {}),
        };
        roundBlocks[position] = updated;

        send({
          type: 'tool_result',
          toolUseId: block.id,
          input,
          ...(result !== undefined ? { result } : {}),
          ...(error !== undefined ? { error } : {}),
          ...(meta !== undefined ? { meta } : {}),
        });
      }

      if (controller.signal.aborted) {
        await finalize('stopped');
        send({ type: 'aborted' });
        return;
      }

      completedBlocks.push(...roundBlocks);
      currentRoundBlocks = [];

      // 把本轮 assistant 输出（含 tool_use 与工具结果）放进临时历史，
      // 下一轮请求经 toApiMessages 自动生成 tool_use / tool_result 对。
      requestMessages.push({
        id: `tool-round-${round}-${Date.now()}`,
        role: 'assistant',
        content: '',
        blocks: roundBlocks,
        createdAt: Date.now(),
      });
    }
  } catch (error) {
    if (controller.signal.aborted) {
      await finalize('stopped');
      send({ type: 'aborted' });
    } else {
      const messageText = errorText(error);
      await finalize('error', messageText);
      send({ type: 'error', message: messageText, code: errorCode(error) });
    }
  }
}

/** 处理对话 Port 的启动/中止/断开与控制器生命周期。 */
export function attachChatPort(port: chrome.runtime.Port): void {
  const controllers = new Map<string, AbortController>();

  port.onMessage.addListener((raw: ChatPortMessage) => {
    if (raw.type === 'chat:start') {
      const controller = new AbortController();
      controllers.set(raw.requestId, controller);
      void handleChatStart(port, raw, controller).finally(() => {
        controllers.delete(raw.requestId);
      });
      return;
    }

    if (raw.type === 'chat:abort') {
      controllers.get(raw.requestId)?.abort();
    }
  });

  port.onDisconnect.addListener(() => {
    for (const controller of controllers.values()) {
      controller.abort();
    }
    controllers.clear();
  });
}
