import {
  MAX_PAGE_CHARS,
  MAX_PAGE_SEARCH_RESULTS,
  PageSearchValidationError,
  type PageSearchOptions,
  type PageSearchToolResult,
  type PageSliceOptions,
} from '../core/page';
import { hasPageAccess } from '../core/pageAccess';
import type { PageContext } from '../core/types';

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

export async function requirePageAccess(): Promise<void> {
  if (!(await hasPageAccess())) {
    throw new Error('需要先授权页面访问权限');
  }
}

export async function extractPageFromTab(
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
    | { ok: false; error?: string; code?: string }
    | undefined;

  if (!response?.ok) {
    if (response?.code === 'validation') {
      throw new PageSearchValidationError(response.error || '搜索词无效');
    }
    throw new Error(response?.error || '页内搜索失败');
  }
  return response.data;
}

export async function searchPageFromTab(
  tabId: number,
  options: PageSearchOptions
): Promise<PageSearchToolResult> {
  await requirePageAccess();
  try {
    return await sendPageSearch(tabId, options);
  } catch (error) {
    if (error instanceof PageSearchValidationError) {
      throw error;
    }
    await requirePageAccess();
    throw new Error('页面工具尚未就绪，请刷新当前网页后重试（chrome:// 等受限页面无法读取）');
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

export async function getReadableTabId(port: chrome.runtime.Port): Promise<number> {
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 解析模型给出的工具参数，只接受普通 JSON 对象，避免非对象输入污染历史。 */
export function parseToolInput(
  initial: unknown,
  rawJson: string
): Record<string, unknown> {
  let input: Record<string, unknown> = isPlainObject(initial) ? initial : {};
  if (rawJson.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (isPlainObject(parsed)) {
        input = parsed;
      }
    } catch {
      // 保留 content_block_start 中的初始参数，避免因流式分片异常丢掉调用。
    }
  }
  return input;
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function getPageToolOptions(input: unknown): PageSliceOptions {
  const record = isPlainObject(input) ? input : {};
  const rawOffset = toFiniteNumber(record.offset) ?? 0;
  const rawLimit = toFiniteNumber(record.limit) ?? MAX_PAGE_CHARS;
  const offset = Math.max(0, Math.floor(rawOffset));
  const limit = Math.min(MAX_PAGE_CHARS, Math.max(1, Math.floor(rawLimit)));
  return { offset, limit };
}

export function getPageSearchOptions(input: unknown): PageSearchOptions {
  const record = isPlainObject(input) ? input : {};
  const query = typeof record.query === 'string' ? record.query : '';
  const rawMax =
    toFiniteNumber(record.max_results) ?? toFiniteNumber(record.maxResults);
  const maxResults =
    rawMax !== undefined
      ? Math.min(MAX_PAGE_SEARCH_RESULTS, Math.max(1, Math.round(rawMax)))
      : undefined;
  return { query, ...(maxResults !== undefined ? { maxResults } : {}) };
}
