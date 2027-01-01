import {
  MAX_LOCATE_TEXT_CHARS,
  MAX_PAGE_CHARS,
  MAX_PAGE_SEARCH_RESULTS,
  PageSearchValidationError,
  type PageSearchOptions,
  type PageSearchToolResult,
  type PageSliceOptions,
} from '../core/page';
import { hasPageAccess } from '../core/pageAccess';
import type {
  PageContext,
  PageImageListResult,
  PageImageReadResult,
  PageLocateResult,
  PageOutlineResult,
  VisiblePageContextResult,
} from '../core/types';

const PAGE_TOOL_NOT_READY =
  '页面工具尚未就绪，请刷新当前网页后重试（chrome:// 等受限页面无法读取）';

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
  // 通过 callPageRequest 区分传输失败与页面侧业务错误（如章节编号不存在）。
  const data = await callPageRequest<Omit<PageContext, 'tabId'>>(tabId, {
    type: 'page:extract',
    ...(typeof options.section === 'number'
      ? { section: options.section }
      : {}),
    ...(typeof options.offset === 'number' ? { offset: options.offset } : {}),
    ...(typeof options.limit === 'number' ? { limit: options.limit } : {}),
  });
  return { ...data, tabId };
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

class PageToolTransportError extends Error {}

async function sendPageRequest<T>(
  tabId: number,
  message: Record<string, unknown>
): Promise<T> {
  let response:
    | { ok: true; data: T }
    | { ok: false; error?: string }
    | undefined;
  try {
    response = (await chrome.tabs.sendMessage(tabId, message)) as
      | { ok: true; data: T }
      | { ok: false; error?: string }
      | undefined;
  } catch (error) {
    throw new PageToolTransportError(
      error instanceof Error ? error.message : '页面通信失败'
    );
  }
  if (!response) {
    throw new PageToolTransportError('页面脚本没有响应');
  }
  if (!response.ok) {
    throw new Error(response.error || '页面操作失败');
  }
  return response.data;
}

async function callPageRequest<T>(
  tabId: number,
  message: Record<string, unknown>
): Promise<T> {
  await requirePageAccess();
  try {
    return await sendPageRequest<T>(tabId, message);
  } catch (error) {
    if (error instanceof PageToolTransportError) {
      await requirePageAccess();
      throw new Error(PAGE_TOOL_NOT_READY);
    }
    throw error;
  }
}

export function getPageOutlineFromTab(
  tabId: number
): Promise<PageOutlineResult> {
  return callPageRequest<PageOutlineResult>(tabId, { type: 'page:outline' });
}

export function getVisiblePageContextFromTab(
  tabId: number
): Promise<VisiblePageContextResult> {
  return callPageRequest<VisiblePageContextResult>(tabId, {
    type: 'page:visible-context',
  });
}

export function getPageImagesFromTab(
  tabId: number
): Promise<PageImageListResult> {
  return callPageRequest<PageImageListResult>(tabId, { type: 'page:images' });
}

export function readPageImageFromTab(
  tabId: number,
  locator: { index?: number; url?: string }
): Promise<PageImageReadResult> {
  const message: Record<string, unknown> = { type: 'page:read-image' };
  if (typeof locator.index === 'number') message.index = locator.index;
  if (typeof locator.url === 'string' && locator.url.trim()) {
    message.url = locator.url.trim();
  }
  return callPageRequest<PageImageReadResult>(tabId, message);
}

export function scrollToPageSectionInTab(
  tabId: number,
  index: number,
  title: string,
  expectedUrl?: string
): Promise<PageLocateResult> {
  if (!Number.isInteger(index) || index < 1) {
    return Promise.reject(new Error('无效的章节编号'));
  }
  const text = title.trim();
  if (!text) {
    return Promise.reject(new Error('缺少章节标题'));
  }
  const url = expectedUrl?.trim();
  return callPageRequest<PageLocateResult>(tabId, {
    type: 'page:scroll-section',
    index,
    text,
    ...(url ? { expectedUrl: url } : {}),
  });
}

export function locateTextInTab(
  tabId: number,
  text: string
): Promise<PageLocateResult> {
  const query = text.trim();
  if (!query) {
    return Promise.reject(new Error('缺少要定位的文字'));
  }
  if (query.length > MAX_LOCATE_TEXT_CHARS) {
    return Promise.reject(
      new Error(`要定位的文字过长（最多 ${MAX_LOCATE_TEXT_CHARS} 字）`)
    );
  }
  return callPageRequest<PageLocateResult>(tabId, {
    type: 'page:locate',
    text: query,
  });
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
  let section: number | undefined;
  if (
    record.section !== undefined &&
    record.section !== null &&
    record.section !== ''
  ) {
    const parsed = toFiniteNumber(record.section);
    if (parsed === undefined || !Number.isInteger(parsed) || parsed < 1) {
      throw new Error('section 必须是从 get_page_outline 获取的正整数章节编号');
    }
    section = parsed;
  }
  return {
    offset,
    limit,
    ...(section !== undefined ? { section } : {}),
  };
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
