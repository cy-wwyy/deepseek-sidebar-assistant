import {
  MAX_PAGE_CHARS,
  MAX_PAGE_SEARCH_RESULTS,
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
    | { ok: false; error?: string }
    | undefined;

  if (!response?.ok) {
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
    const message = error instanceof Error ? error.message : '';
    if (message === '搜索词不能为空' || message.startsWith('搜索词不能超过')) {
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

export function getPageToolOptions(input: unknown): PageSliceOptions {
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

export function getPageSearchOptions(input: unknown): PageSearchOptions {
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
      ? Math.min(MAX_PAGE_SEARCH_RESULTS, Math.max(1, Math.round(rawMax)))
      : undefined;
  return { query, ...(maxResults !== undefined ? { maxResults } : {}) };
}
