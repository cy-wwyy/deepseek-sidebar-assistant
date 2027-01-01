import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractPageFromTab,
  getPageSearchOptions,
  getPageToolOptions,
  parseToolInput,
  searchPageFromTab,
} from '../src/background/pageTools';
import { MAX_PAGE_CHARS } from '../src/core/page';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('page tool option parsing', () => {
  it('defaults and clamps page slice options', () => {
    expect(getPageToolOptions(undefined)).toEqual({
      offset: 0,
      limit: MAX_PAGE_CHARS,
    });
    expect(getPageToolOptions({ offset: '40000' })).toEqual({
      offset: 40000,
      limit: MAX_PAGE_CHARS,
    });
    expect(getPageToolOptions({ offset: 'not-a-number' })).toEqual({
      offset: 0,
      limit: MAX_PAGE_CHARS,
    });
    expect(getPageToolOptions({ offset: 12.9, limit: 999999 })).toEqual({
      offset: 12,
      limit: MAX_PAGE_CHARS,
    });
    expect(getPageToolOptions({ offset: -5, limit: 0 })).toEqual({
      offset: 0,
      limit: 1,
    });
    expect(getPageToolOptions({ offset: Number.NaN, limit: Number.POSITIVE_INFINITY })).toEqual({
      offset: 0,
      limit: MAX_PAGE_CHARS,
    });
  });

  it('parses and clamps page search options', () => {
    expect(getPageSearchOptions('not-an-object')).toEqual({ query: '' });
    expect(getPageSearchOptions({ query: 'lang graph', max_results: 99 })).toEqual({
      query: 'lang graph',
      maxResults: 10,
    });
    expect(getPageSearchOptions({ query: 'x', maxResults: 0 })).toEqual({
      query: 'x',
      maxResults: 1,
    });
    expect(getPageSearchOptions({ query: 'x', max_results: 2.6 })).toEqual({
      query: 'x',
      maxResults: 3,
    });
    expect(getPageSearchOptions({ query: 'x', max_results: '5' })).toEqual({
      query: 'x',
      maxResults: 5,
    });
  });

  it('only accepts plain JSON objects as tool input', () => {
    expect(parseToolInput({ offset: 1 }, '')).toEqual({ offset: 1 });
    expect(parseToolInput({ offset: 1 }, '{"offset":20}')).toEqual({
      offset: 20,
    });
    expect(parseToolInput({ offset: 1 }, '"text"')).toEqual({ offset: 1 });
    expect(parseToolInput({ offset: 1 }, '[1,2]')).toEqual({ offset: 1 });
    expect(parseToolInput({ offset: 1 }, '{broken')).toEqual({ offset: 1 });
    expect(parseToolInput('bad', '{"query":"a"}')).toEqual({ query: 'a' });
    expect(parseToolInput(null, '')).toEqual({});
  });
});

describe('page access checks', () => {
  it('refuses to read the page when page access is revoked', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => false) },
      tabs: { sendMessage, get: vi.fn() },
    });

    await expect(extractPageFromTab(7)).rejects.toThrow('需要先授权页面访问权限');
    await expect(searchPageFromTab(7, { query: 'hello' })).rejects.toThrow(
      '需要先授权页面访问权限'
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('reads the page through the content script when access is granted', async () => {
    const sendMessage = vi.fn(async () => ({
      ok: true,
      data: {
        title: '页面',
        url: 'https://example.com',
        text: '正文',
        charCount: 2,
        truncated: false,
        extractedBy: 'readability',
      },
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    const result = await extractPageFromTab(7, { offset: 10, limit: 20 });
    expect(sendMessage).toHaveBeenCalledWith(7, {
      type: 'page:extract',
      offset: 10,
      limit: 20,
    });
    expect(result).toMatchObject({ tabId: 7, title: '页面', text: '正文' });
  });

  it('keeps search validation errors instead of masking them as missing scripts', async () => {
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: {
        sendMessage: vi.fn(async () => ({
          ok: false,
          error: '搜索词不能为空',
          code: 'validation',
        })),
        get: vi.fn(),
      },
    });

    await expect(searchPageFromTab(7, { query: '' })).rejects.toThrow(
      '搜索词不能为空'
    );
  });
});
