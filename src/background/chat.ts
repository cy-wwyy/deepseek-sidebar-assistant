import {
  applyBlockDelta,
  createFallbackBlock,
} from '../core/deepseek/accumulator';
import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
} from '../core/deepseek/client';
import {
  LOCATE_PAGE_TOOL_NAME,
  PAGE_IMAGE_TOOL_NAME,
  PAGE_IMAGES_TOOL_NAME,
  PAGE_OUTLINE_TOOL_NAME,
  PAGE_SEARCH_TOOL_NAME,
  PAGE_TOOL_NAME,
  VISIBLE_PAGE_TOOL_NAME,
} from '../core/deepseek/request';
import { applyAssistantSnapshot } from '../core/conversationSnapshot';
import { updateConversation } from '../core/db';
import {
  formatPageImageListResult,
  formatPageImageReadResult,
  formatPageLocateResult,
  formatPageOutline,
  formatPageSearchToolResult,
  formatPageToolResult,
  formatVisiblePageContext,
  MAX_LOCATE_TEXT_CHARS,
} from '../core/page';
import { getSettings } from '../core/settings';
import {
  createUsageAccumulator,
  hasUsage,
} from '../core/usage';
import { safeHttpUrl } from '../lib/url';
import type {
  ChatPortMessage,
  ChatPortResponse,
  ChatStartMessage,
  LocalToolUseBlock,
  ReplyBlock,
} from '../core/types';
import { errorCode, errorText } from './errors';
import { uploadPageImage } from './imageReader';
import {
  extractPageFromTab,
  getPageImagesFromTab,
  getPageOutlineFromTab,
  getPageSearchOptions,
  getPageToolOptions,
  getReadableTabId,
  getVisiblePageContextFromTab,
  locateTextInTab,
  parseToolInput,
  readPageImageFromTab,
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
  const usageAccumulator = createUsageAccumulator();
  let toolRounds = 0;

  // 终态快照由后台统一写库：即使界面已关闭或连接断开，已生成内容也不会丢失。
  const finalize = async (
    status: 'done' | 'stopped' | 'error',
    error?: string
  ): Promise<void> => {
    if (!message.conversationId || !message.assistantMessageId) {
      return;
    }
    const blocks = [...completedBlocks, ...currentRoundBlocks];
    const usage = usageAccumulator.finish();
    const toolCalls = blocks.filter((block) => block.type === 'tool_use').length;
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
              ...(hasUsage(usage) ? { usage } : {}),
              ...(toolRounds > 0 ? { toolRounds } : {}),
              ...(toolCalls > 0 ? { toolCalls } : {}),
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

    // 复用历史中已上传过的页面图片 file_id，避免重复上传同一张图片。
    const imageCache = new Map<
      string,
      { fileId: string; mediaType: string }
    >();
    for (const item of message.messages) {
      for (const itemBlock of item.blocks ?? []) {
        if (itemBlock.type !== 'tool_use') continue;
        const itemMeta = itemBlock.resultMeta;
        if (
          itemMeta?.kind !== 'page_image' ||
          !itemMeta.fileId ||
          !itemMeta.imageUrl
        ) {
          continue;
        }
        const key = safeHttpUrl(itemMeta.imageUrl);
        if (key) {
          imageCache.set(key, {
            fileId: itemMeta.fileId,
            mediaType: itemMeta.mediaType ?? 'image/jpeg',
          });
        }
      }
    }

    for (let round = 0; round <= MAX_LOCAL_TOOL_ROUNDS; round += 1) {
      if (round > 0) {
        // 上一轮请求已结束并执行了本地工具；把该轮 usage 归档后再进入下一轮。
        usageAccumulator.foldRound();
        toolRounds += 1;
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
          localTools: settings.localTools !== false,
          customInstructions: settings.customInstructions,
        },
        controller.signal,
        settings.apiKey
      )) {
        if (event.type === 'start') {
          if (event.model) model = event.model;
          usageAccumulator.merge(event.usage);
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
          usageAccumulator.merge(event.usage);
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

        const input = parseToolInput(
          block.input,
          toolInputJson.get(position) ?? ''
        );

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
              ...(page.section ? { section: page.section } : {}),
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
              matches: search.matches.map((match) => ({
                snippet: match.text.slice(0, MAX_LOCATE_TEXT_CHARS),
                paragraphOffset: match.paragraphOffset,
              })),
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else if (block.name === PAGE_OUTLINE_TOOL_NAME) {
          try {
            const tabId = await getReadableTabId(port);
            const outline = await getPageOutlineFromTab(tabId);
            result = formatPageOutline(outline);
            meta = {
              kind: 'page_outline',
              title: outline.title,
              url: outline.url,
              headingCount: outline.totalHeadings,
              truncated: outline.truncated,
              headings: outline.headings,
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else if (block.name === VISIBLE_PAGE_TOOL_NAME) {
          try {
            const tabId = await getReadableTabId(port);
            const visible = await getVisiblePageContextFromTab(tabId);
            result = formatVisiblePageContext(visible);
            meta = {
              kind: 'page_visible',
              title: visible.title,
              url: visible.url,
              ...(visible.currentSection
                ? { section: visible.currentSection.text }
                : {}),
              progress: visible.progress,
              charCount: visible.charCount,
              truncated: visible.truncated,
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else if (block.name === LOCATE_PAGE_TOOL_NAME) {
          const locateText =
            typeof input.text === 'string' ? input.text.trim() : '';
          if (!locateText) {
            error = '缺少要定位的文字（text）';
          } else if (locateText.length > MAX_LOCATE_TEXT_CHARS) {
            error = `要定位的文字过长（最多 ${MAX_LOCATE_TEXT_CHARS} 字）`;
          } else {
            try {
              const tabId = await getReadableTabId(port);
              const located = await locateTextInTab(tabId, locateText);
              result = formatPageLocateResult(locateText, located.found);
              meta = {
                kind: 'page_locate',
                found: located.found,
                query: locateText,
                ...(located.title ? { title: located.title } : {}),
                ...(located.url ? { url: located.url } : {}),
              };
            } catch (toolError) {
              error = errorText(toolError);
            }
          }
        } else if (block.name === PAGE_IMAGES_TOOL_NAME) {
          try {
            const tabId = await getReadableTabId(port);
            const list = await getPageImagesFromTab(tabId);
            result = formatPageImageListResult(list);
            meta = {
              kind: 'page_images',
              title: list.title,
              url: list.url,
              totalImages: list.totalImages,
              imageCount: list.images.length,
              images: list.images.map((image) => ({
                index: image.index,
                ...(image.alt ? { alt: image.alt } : {}),
                ...(image.caption ? { caption: image.caption } : {}),
                width: image.width,
                height: image.height,
              })),
            };
          } catch (toolError) {
            error = errorText(toolError);
          }
        } else if (block.name === PAGE_IMAGE_TOOL_NAME) {
          const rawIndex =
            typeof input.index === 'number'
              ? input.index
              : typeof input.index === 'string'
                ? Number(input.index)
                : Number.NaN;
          const index =
            Number.isInteger(rawIndex) && rawIndex >= 1 ? rawIndex : undefined;
          const imageUrl =
            typeof input.url === 'string' && input.url.trim()
              ? input.url.trim()
              : undefined;
          if (index === undefined && !imageUrl) {
            error = '需要提供图片序号（index）或图片 URL';
          } else {
            try {
              const tabId = await getReadableTabId(port);
              const readResult = await readPageImageFromTab(tabId, {
                ...(index !== undefined ? { index } : {}),
                ...(imageUrl ? { url: imageUrl } : {}),
              });
              const uploaded = await uploadPageImage(
                {
                  url: readResult.info.url,
                  ...(readResult.dataUrl
                    ? { dataUrl: readResult.dataUrl }
                    : {}),
                },
                imageCache
              );
              result = formatPageImageReadResult(readResult.info, {
                title: readResult.pageTitle,
                url: readResult.pageUrl,
              });
              const cacheableUrl = safeHttpUrl(readResult.info.url);
              meta = {
                kind: 'page_image',
                title: readResult.pageTitle,
                url: readResult.pageUrl,
                ...(cacheableUrl ? { imageUrl: cacheableUrl } : {}),
                ...(readResult.info.alt ? { alt: readResult.info.alt } : {}),
                ...(readResult.info.caption
                  ? { caption: readResult.info.caption }
                  : {}),
                width: readResult.info.width,
                height: readResult.info.height,
                index: readResult.info.index,
                fileId: uploaded.fileId,
                mediaType: uploaded.mediaType,
              };
            } catch (toolError) {
              error = errorText(toolError);
            }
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
