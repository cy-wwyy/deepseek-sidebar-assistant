import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
  verifyApiKey,
} from '../core/deepseek/client';
import {
  applyBlockDelta,
  createFallbackBlock,
} from '../core/deepseek/accumulator';
import {
  buildTranslationPrompt,
  buildTranslationSystemPrompt,
  MAX_TRANSLATION_CHARS,
  PAGE_SEARCH_TOOL_NAME,
  PAGE_TOOL_NAME,
} from '../core/deepseek/request';
import {
  formatPageSearchToolResult,
  formatPageToolResult,
  MAX_PAGE_CHARS,
  type PageSearchOptions,
  type PageSearchToolResult,
  type PageSliceOptions,
} from '../core/page';
import { applyAssistantSnapshot } from '../core/conversationSnapshot';
import { createId } from '../core/id';
import {
  clearConversations,
  deleteConversation,
  getAllConversations,
  getConversation,
  listConversations,
  saveConversation,
  updateConversation,
} from '../core/db';
import {
  SETTINGS_KEY,
  clearApiKey,
  getSettings,
  getSettingsStatus,
  saveSettings,
} from '../core/settings';
import { getUiSettings, UI_SETTINGS_KEY } from '../core/uiSettings';
import {
  hasPageAccess,
  notifyPageAccessChange,
  permissionsAffectPageAccess,
  syncPageContentScript,
} from '../core/pageAccess';
import { DEEPSEEK_ORIGIN } from '../core/types';
import type {
  AppMessage,
  ChatPortMessage,
  ChatPortResponse,
  ChatStartMessage,
  DisplayMode,
  LocalToolUseBlock,
  PageContext,
  PendingSelection,
  ReplyBlock,
  SelectionAction,
  SettingsSavePatch,
  TranslatePortEvent,
  TranslatePortMessage,
  TranslatePortStartMessage,
} from '../core/types';

const PENDING_SELECTION_KEY = 'deepseekSidebarPendingSelection';
const MAX_LOCAL_TOOL_ROUNDS = 10;
let cachedDisplayMode: DisplayMode = 'sidepanel';

async function applyDisplayMode(mode: DisplayMode): Promise<void> {
  cachedDisplayMode = mode;
  try {
    if (mode !== 'sidepanel') {
      // 浮窗模式下关闭原生侧边栏入口，避免两种形态同时出现。
      await chrome.sidePanel.setOptions({ enabled: false });
    } else {
      await chrome.sidePanel.setOptions({
        enabled: true,
        path: 'sidepanel.html',
      });
    }
  } catch (error) {
    console.warn('Failed to apply display mode to side panel', error);
  }
}

function errorText(error: unknown): string {
  if (error instanceof DeepSeekRequestError) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | number | undefined {
  return error instanceof DeepSeekRequestError ? error.kind : undefined;
}

async function sendPageExtract(
  tabId: number,
  options: PageSliceOptions = {}
): Promise<Omit<PageContext, 'tabId'>> {
  const response = (await chrome.tabs.sendMessage(tabId, {
    type: 'page:extract',
    ...(typeof options.offset === 'number' ? { offset: options.offset } : {}),
    ...(typeof options.limit === 'number' ? { limit: options.limit } : {}),
  })) as
    | { ok: true; data: Omit<PageContext, 'tabId'> }
    | { ok: false; error?: string }
    | undefined;

  if (!response?.ok) {
    throw new Error(response?.error || '页面读取失败');
  }
  return response.data;
}

async function requirePageAccess(): Promise<void> {
  if (!(await hasPageAccess())) {
    throw new Error('需要先授权页面访问权限');
  }
}

async function extractPageFromTab(
  tabId: number,
  options: PageSliceOptions = {}
): Promise<PageContext> {
  // 权限可能在页面注入脚本后被撤销，读取前始终重新校验。
  await requirePageAccess();
  // 页面脚本在用户授权后动态注册；已打开的页面可能尚未注入，需要刷新一次。
  try {
    return { ...(await sendPageExtract(tabId, options)), tabId };
  } catch {
    await requirePageAccess();
    throw new Error('页面工具尚未就绪，请刷新当前网页后重试（chrome:// 等受限页面无法读取）');
  }
}

async function sendPageSearch(
  tabId: number,
  options: PageSearchOptions
): Promise<PageSearchToolResult> {
  const response = (await chrome.tabs.sendMessage(tabId, {
    type: 'page:search',
    query: options.query,
    ...(typeof options.maxResults === 'number'
      ? { maxResults: options.maxResults }
      : {}),
  })) as
    | { ok: true; data: PageSearchToolResult }
    | { ok: false; error?: string }
    | undefined;

  if (!response?.ok) {
    throw new Error(response?.error || '页内搜索失败');
  }
  return response.data;
}

async function searchPageFromTab(
  tabId: number,
  options: PageSearchOptions
): Promise<PageSearchToolResult> {
  await requirePageAccess();
  try {
    return await sendPageSearch(tabId, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === '搜索词不能为空' || message.startsWith('搜索词不能超过')) {
      throw error;
    }
    await requirePageAccess();
    throw new Error('页面工具尚未就绪，请刷新当前网页后重试（chrome:// 等受限页面无法读取）');
  }
}

async function toggleInPageWindowInTab(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'floating:toggle' });
  } catch {
    // 页面脚本未注入（未授权或需要刷新）；刷新页面后再试。
  }
}

const SCREENSHOT_HIDE_TIMEOUT_MS = 400;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function captureVisibleTab(windowId?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('截图超时，请确认当前页面可见后重试'));
    }, 5000);
    const onCaptured = (dataUrl: string) => {
      clearTimeout(timer);
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message || '截图失败'));
        return;
      }
      if (!dataUrl) {
        reject(new Error('截图失败：没有拿到图片数据'));
        return;
      }
      resolve(dataUrl);
    };
    if (typeof windowId === 'number') {
      chrome.tabs.captureVisibleTab(
        windowId,
        { format: 'jpeg', quality: 85 },
        onCaptured
      );
    } else {
      chrome.tabs.captureVisibleTab(
        { format: 'jpeg', quality: 85 },
        onCaptured
      );
    }
  });
}

async function setPageUiHidden(tabId: number, hidden: boolean): Promise<void> {
  try {
    await withTimeout(
      chrome.tabs.sendMessage(tabId, { type: 'page:set-ui-hidden', hidden }),
      SCREENSHOT_HIDE_TIMEOUT_MS
    );
  } catch {
    // 页面没有注入脚本（chrome://、未授权、已刷新失效）或响应超时：直接继续截图。
  }
}

/**
 * 截图前先让目标标签页隐藏扩展自己的页面内 UI（划词工具条、浮窗、悬浮图标），
 * 截完后再恢复；无论浮窗还是原生侧边栏模式都走这一条路径。
 */
async function captureVisibleTabWithHiddenUi(
  sender: chrome.runtime.MessageSender
): Promise<string> {
  let tab: chrome.tabs.Tab | undefined;
  if (sender.tab?.id !== undefined) {
    tab = sender.tab;
  } else {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (tab?.id === undefined) {
    return captureVisibleTab();
  }
  const tabId = tab.id;
  await setPageUiHidden(tabId, true);
  try {
    return await captureVisibleTab(tab.windowId);
  } finally {
    await setPageUiHidden(tabId, false);
  }
}

async function uploadScreenshot(
  dataUrl: string
): Promise<{ fileId: string; mediaType: string }> {
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new Error('请先配置 DeepSeek API Key');
  }
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('截图数据格式无效');
  }
  const mediaType = match[1] ?? 'image/jpeg';
  const base64 = match[2] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const extension = mediaType.includes('png') ? 'png' : 'jpg';
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mediaType }), `screenshot.${extension}`);

  let response: Response;
  try {
    response = await fetch(`${DEEPSEEK_ORIGIN}/anthropic/v1/files`, {
      method: 'POST',
      headers: {
        'x-api-key': settings.apiKey,
        'anthropic-beta': 'files-api-2025-04-14',
      },
      body: form,
    });
  } catch (error) {
    throw new Error(
      error instanceof Error ? `上传截图失败：${error.message}` : '上传截图失败'
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let message = text || response.statusText || '上传截图失败';
    try {
      const body = JSON.parse(text) as { error?: { message?: unknown } };
      if (typeof body.error?.message === 'string') {
        message = body.error.message;
      }
    } catch {
      // 非 JSON 错误体
    }
    throw new Error(`上传截图失败：${message}`);
  }

  const body = (await response.json()) as { id?: unknown };
  if (typeof body.id !== 'string' || !body.id) {
    throw new Error('上传截图失败：服务端没有返回 file_id');
  }
  return { fileId: body.id, mediaType };
}

function clipTranslationContext(
  value: unknown,
  side: 'before' | 'after',
  maxChars: number
): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;
  return side === 'before'
    ? trimmed.slice(-maxChars)
    : trimmed.slice(0, maxChars);
}

async function translateSelection(
  text: string,
  context: {
    before?: unknown;
    after?: unknown;
    isCodeBlock?: unknown;
  } = {},
  options: {
    signal?: AbortSignal;
    onDelta?: (chunk: string) => void;
  } = {}
): Promise<{
  text: string;
  target: string;
  codeDirect: boolean;
  usedContext: boolean;
}> {
  const source = text.trim();
  if (!source) {
    throw new Error('缺少要翻译的文字');
  }
  if (source.length > MAX_TRANSLATION_CHARS) {
    throw new Error(
      `选中的文字过长（最多 ${MAX_TRANSLATION_CHARS} 字），请分段后重试`
    );
  }
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new DeepSeekRequestError('请先配置 DeepSeek API Key', 'no-key');
  }
  const ui = await getUiSettings();
  const target = settings.translateTarget.trim() || '简体中文';
  const codeDirect = ui.translateCode;
  const contextEnabled = ui.translateContext && ui.translateContextChars > 0;
  const before = contextEnabled
    ? clipTranslationContext(context.before, 'before', ui.translateContextChars)
    : '';
  const after = contextEnabled
    ? clipTranslationContext(context.after, 'after', ui.translateContextChars)
    : '';
  const message: AppMessage = {
    id: createId('msg'),
    role: 'user',
    content: buildTranslationPrompt(source, target, { before, after }),
    blocks: [],
    createdAt: Date.now(),
  };

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60000);
  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      externallyAborted = true;
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  let translated = '';
  try {
    for await (const event of streamDeepSeekResponse(
      [message],
      {
        thinking: false,
        search: false,
        system: buildTranslationSystemPrompt(
          codeDirect,
          context.isCodeBlock === true
        ),
        includeTools: false,
      },
      controller.signal,
      settings.apiKey
    )) {
      if (event.type === 'block_delta' && event.delta.type === 'text_delta') {
        translated += event.delta.text;
        options.onDelta?.(event.delta.text);
      } else if (event.type === 'error') {
        throw new DeepSeekRequestError(event.message, 'stream');
      }
    }
  } catch (error) {
    if (timedOut) {
      throw new Error('翻译超时，请重试');
    }
    if (externallyAborted) {
      throw new Error('翻译已取消');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  const result = translated.trim();
  if (!result) {
    throw new Error('模型没有返回译文，请重试');
  }
  return {
    text: result,
    target,
    codeDirect,
    usedContext: Boolean(before || after),
  };
}

async function handleRpc(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (message.type) {
    case 'settings:get':
      return getSettingsStatus();
    case 'settings:save':
      return saveSettings((message.patch ?? {}) as SettingsSavePatch);
    case 'settings:clear-key':
      return clearApiKey();
    case 'settings:test': {
      const settings = await getSettings();
      if (!settings.apiKey) {
        throw new Error('请先配置 DeepSeek API Key');
      }
      await verifyApiKey(settings.apiKey);
      return { ok: true };
    }
    case 'conversations:list':
      return listConversations();
    case 'conversations:get': {
      const id = typeof message.id === 'string' ? message.id : '';
      return (await getConversation(id)) ?? null;
    }
    case 'conversations:save': {
      if (!message.conversation) {
        throw new Error('缺少会话数据');
      }
      await saveConversation(message.conversation as Parameters<typeof saveConversation>[0]);
      return true;
    }
    case 'conversations:delete': {
      const id = typeof message.id === 'string' ? message.id : '';
      await deleteConversation(id);
      return true;
    }
    case 'conversations:export-all':
      return getAllConversations();
    case 'conversations:clear':
      await clearConversations();
      return true;
    case 'page:extract': {
      const tabId = Number(message.tabId);
      if (!Number.isInteger(tabId) || tabId <= 0) {
        throw new Error('没有可读取的活动标签页');
      }
      return extractPageFromTab(tabId);
    }
    case 'pending:take': {
      const stored = await chrome.storage.session.get(PENDING_SELECTION_KEY);
      const pending = stored[PENDING_SELECTION_KEY] as PendingSelection | undefined;
      if (pending) {
        await chrome.storage.session.remove(PENDING_SELECTION_KEY);
      }
      return pending ?? null;
    }
    case 'ui:open-options':
      await chrome.runtime.openOptionsPage();
      return true;
    case 'screenshot:capture': {
      return { dataUrl: await captureVisibleTabWithHiddenUi(sender) };
    }
    case 'image:upload': {
      if (typeof message.dataUrl !== 'string' || !message.dataUrl) {
        throw new Error('缺少截图数据');
      }
      return uploadScreenshot(message.dataUrl);
    }
    case 'selection:translate': {
      if (typeof message.text !== 'string' || !message.text.trim()) {
        throw new Error('缺少要翻译的文字');
      }
      return translateSelection(message.text, {
        before: message.contextBefore,
        after: message.contextAfter,
        isCodeBlock: message.selectionInCodeBlock === true,
      });
    }
    default:
      throw new Error(`未知请求：${String(message.type)}`);
  }
}

function safePost(port: chrome.runtime.Port, message: ChatPortResponse): void {
  try {
    port.postMessage(message);
  } catch {
    // 侧边栏已经关闭，忽略
  }
}

async function resolveActiveTabId(port: chrome.runtime.Port): Promise<number> {
  // 浮窗运行在目标页面的 content script 中，port.sender.tab 就是用户正在看的页面。
  // 原生侧边栏是扩展页面，sender.tab 为空，只能查询当前窗口的活动标签页。
  const senderTabId = port.sender?.tab?.id;
  if (typeof senderTabId === 'number') {
    return senderTabId;
  }
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (!tab?.id) {
    throw new Error('没有可读取的活动标签页');
  }
  return tab.id;
}

async function getReadableTabId(port: chrome.runtime.Port): Promise<number> {
  const tabId = await resolveActiveTabId(port);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) {
    throw new Error('没有可读取的活动标签页');
  }
  if (tab.url && !/^https?:\/\//i.test(tab.url)) {
    throw new Error('当前页面不是普通 http/https 网页，无法读取');
  }
  return tabId;
}

function getPageToolOptions(input: unknown): PageSliceOptions {
  const record =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const rawOffset = typeof record.offset === 'number' ? record.offset : 0;
  const rawLimit = typeof record.limit === 'number' ? record.limit : MAX_PAGE_CHARS;
  const offset = Number.isFinite(rawOffset)
    ? Math.max(0, Math.floor(rawOffset))
    : 0;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_PAGE_CHARS, Math.max(1, Math.floor(rawLimit)))
    : MAX_PAGE_CHARS;
  return { offset, limit };
}

function getPageSearchOptions(input: unknown): PageSearchOptions {
  const record =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const query = typeof record.query === 'string' ? record.query : '';
  const rawMax =
    typeof record.max_results === 'number'
      ? record.max_results
      : typeof record.maxResults === 'number'
        ? record.maxResults
        : undefined;
  const maxResults =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.min(10, Math.max(1, Math.round(rawMax)))
      : undefined;
  return { query, ...(maxResults !== undefined ? { maxResults } : {}) };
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

        // 错误或中止立即结束整个请求。
        if (event.type === 'error') {
          await finalize('error', event.message);
          send(event);
          return;
        }
        if (event.type === 'aborted') {
          await finalize('stopped');
          send(event);
          return;
        }
        send(event);
        return;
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

async function handleTranslateStart(
  port: chrome.runtime.Port,
  message: TranslatePortStartMessage,
  controller: AbortController
): Promise<void> {
  const send = (event: TranslatePortEvent) => {
    try {
      port.postMessage({
        type: 'translate:event',
        requestId: message.requestId,
        event,
      });
    } catch {
      // 内容脚本已关闭翻译卡片或页面已卸载
    }
  };

  try {
    await requirePageAccess();
    const result = await translateSelection(
      message.text,
      {
        before: message.contextBefore,
        after: message.contextAfter,
        isCodeBlock: message.selectionInCodeBlock === true,
      },
      {
        signal: controller.signal,
        onDelta: (chunk) => send({ type: 'delta', text: chunk }),
      }
    );
    send({
      type: 'done',
      text: result.text,
      target: result.target,
      codeDirect: result.codeDirect,
      usedContext: result.usedContext,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    send({ type: 'error', message: errorText(error) });
  }
}

async function syncPageAccess(
  options: { injectOpenTabs?: boolean } = {}
): Promise<void> {
  const result = await syncPageContentScript(options);
  // 已注入脚本的页面不会因权限撤销自动卸载，需要通知它们启用/停用扩展 UI。
  await notifyPageAccessChange(result.granted).catch(() => undefined);
}

export default defineBackground(() => {
  void syncPageAccess().catch((error) => {
    console.warn('Failed to sync page content script', error);
  });

  chrome.runtime.onInstalled.addListener(() => {
    void syncPageAccess().catch(() => undefined);
  });
  chrome.runtime.onStartup.addListener(() => {
    void syncPageAccess().catch(() => undefined);
  });
  chrome.permissions.onAdded.addListener((permissions) => {
    if (permissionsAffectPageAccess(permissions)) {
      // 授权页面访问或截图权限（<all_urls>）后，注册脚本并尝试立即注入已打开的页面。
      void syncPageAccess({ injectOpenTabs: true }).catch(() => undefined);
    }
  });
  chrome.permissions.onRemoved.addListener((permissions) => {
    if (permissionsAffectPageAccess(permissions)) {
      void syncPageAccess().catch(() => undefined);
    }
  });

  void getUiSettings().then((ui) => {
    void applyDisplayMode(ui.displayMode);
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[SETTINGS_KEY] || changes[UI_SETTINGS_KEY]) {
      // 通知侧边栏/浮窗刷新公开的设置状态；只广播通知，不携带密钥内容。
      void chrome.runtime
        .sendMessage({ type: 'settings:changed' })
        .catch(() => undefined);
    }
    if (!changes[UI_SETTINGS_KEY]) return;
    const next = changes[UI_SETTINGS_KEY].newValue as
      | { displayMode?: DisplayMode }
      | undefined;
    if (next?.displayMode === 'sidepanel' || next?.displayMode === 'floating') {
      void applyDisplayMode(next.displayMode);
    }
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.windowId === undefined) {
      return;
    }
    if (cachedDisplayMode !== 'sidepanel' && tab.id !== undefined) {
      void toggleInPageWindowInTab(tab.id);
      return;
    }
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
      console.error('Failed to open side panel', error);
    });
  });

  chrome.commands.onCommand.addListener((command) => {
    if (command !== 'toggle-floating-window') return;
    chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (!tab?.id) return;
        if (cachedDisplayMode !== 'sidepanel') {
          await toggleInPageWindowInTab(tab.id);
          return;
        }
        if (tab.windowId !== undefined) {
          chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
            console.error('Failed to open side panel from shortcut', error);
          });
        }
      })
      .catch((error) => console.error('Failed to resolve active tab', error));
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'screenshot:ensure-permission') {
      // 必须在用户手势链中同步调用，不能先 await 再申请。
      chrome.permissions.request({ origins: ['<all_urls>'] }, (granted) => {
        const error = chrome.runtime.lastError;
        if (error) {
          sendResponse({ ok: false, error: error.message });
          return;
        }
        sendResponse({ ok: true, data: { granted } });
      });
      return true;
    }

    if (sender.tab) {
      // 划词按钮点击：必须先同步调用 sidePanel.open，之后才能处理其他异步操作。
      if (message?.type === 'selection:action') {
        const tab = sender.tab;
        const tabId = tab.id;
        const windowId = tab.windowId;
        if (tabId === undefined || windowId === undefined) {
          sendResponse({ ok: false, error: '无法获取当前标签页' });
          return false;
        }
        const rawAction = typeof message.action === 'string' ? message.action : '';
        // 兼容旧页面缓存下来的“追问”，统一按“引用”处理。
        const action: SelectionAction | null =
          rawAction === 'explain' ||
          rawAction === 'translate' ||
          rawAction === 'quote' ||
          rawAction === 'followup'
            ? rawAction === 'followup'
              ? 'quote'
              : rawAction
            : null;
        if (!action) {
          sendResponse({ ok: false, error: '未知的划词动作' });
          return false;
        }

        chrome.sidePanel.open({ windowId }).catch((error) => {
          console.error('Failed to open side panel from selection', error);
        });

        const page =
          message.page && typeof message.page === 'object'
            ? (message.page as { title?: unknown; url?: unknown })
            : {};
        const pending: PendingSelection = {
          id: createId('pending'),
          action,
          text: typeof message.text === 'string' ? message.text : '',
          page: {
            title: typeof page.title === 'string' ? page.title : tab.title ?? '',
            url: typeof page.url === 'string' ? page.url : tab.url ?? '',
          },
          tabId,
          windowId,
          createdAt: Date.now(),
        };
        void chrome.storage.session
          .set({ [PENDING_SELECTION_KEY]: pending })
          .then(() => chrome.runtime.sendMessage({ type: 'pending:available' }))
          .catch(() => undefined);
        sendResponse({ ok: true });
        return false;
      }
      // 其余消息（例如浮窗 UI 的 RPC）继续交给下面的统一处理器；API Key
      // 仍然只在 background 内读取，content script 只拿到公开的设置状态。
    }

    void (async () => {
      try {
        const data = await handleRpc(
          (message ?? {}) as Record<string, unknown>,
          sender
        );
        sendResponse({ ok: true, data });
      } catch (error) {
        sendResponse({ ok: false, error: errorText(error) });
      }
    })();
    return true;
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'translate') {
      const controllers = new Map<string, AbortController>();
      port.onMessage.addListener((raw: TranslatePortMessage) => {
        if (
          raw?.type === 'translate:start' &&
          typeof raw.requestId === 'string' &&
          typeof raw.text === 'string'
        ) {
          const controller = new AbortController();
          controllers.set(raw.requestId, controller);
          const start: TranslatePortStartMessage = {
            type: 'translate:start',
            requestId: raw.requestId,
            text: raw.text,
            contextBefore:
              typeof raw.contextBefore === 'string'
                ? raw.contextBefore
                : undefined,
            contextAfter:
              typeof raw.contextAfter === 'string' ? raw.contextAfter : undefined,
            selectionInCodeBlock: raw.selectionInCodeBlock === true,
          };
          void handleTranslateStart(port, start, controller).finally(() => {
            controllers.delete(start.requestId);
          });
          return;
        }
        if (raw?.type === 'translate:abort' && typeof raw.requestId === 'string') {
          controllers.get(raw.requestId)?.abort();
        }
      });
      port.onDisconnect.addListener(() => {
        for (const controller of controllers.values()) {
          controller.abort();
        }
        controllers.clear();
      });
      return;
    }

    if (port.name !== 'chat') {
      return;
    }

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
  });
});
