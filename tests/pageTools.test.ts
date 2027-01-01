import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractPageFromTab,
  getPageImagesFromTab,
  getPageOutlineFromTab,
  getPageSearchOptions,
  getPageToolOptions,
  getVisiblePageContextFromTab,
  locateTextInTab,
  parseToolInput,
  readPageImageFromTab,
  scrollToPageSectionInTab,
  searchPageFromTab,
} from '../src/background/pageTools';
import { MAX_LOCATE_TEXT_CHARS, MAX_PAGE_CHARS } from '../src/core/page';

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

  it('parses optional section numbers and rejects invalid ones', () => {
    expect(getPageToolOptions({ section: 2 })).toEqual({
      offset: 0,
      limit: MAX_PAGE_CHARS,
      section: 2,
    });
    expect(
      getPageToolOptions({ section: '3', offset: '10', limit: 500 })
    ).toEqual({ offset: 10, limit: 500, section: 3 });
    expect(getPageToolOptions({ section: undefined })).toEqual({
      offset: 0,
      limit: MAX_PAGE_CHARS,
    });
    expect(() => getPageToolOptions({ section: 0 })).toThrow(/正整数/);
    expect(() => getPageToolOptions({ section: 1.5 })).toThrow(/正整数/);
    expect(() => getPageToolOptions({ section: 'abc' })).toThrow(/正整数/);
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

    await extractPageFromTab(7, { section: 2, offset: 5, limit: 100 });
    expect(sendMessage).toHaveBeenLastCalledWith(7, {
      type: 'page:extract',
      section: 2,
      offset: 5,
      limit: 100,
    });
  });

  it('preserves page section business errors instead of reporting not-ready', async () => {
    const sendMessage = vi.fn(async () => ({
      ok: false,
      error:
        '当前页面没有检测到可用的章节结构（h1–h6 / role=heading），请改用 get_current_page_content 读取整页，或使用 search_current_page 搜索关键词',
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    await expect(
      extractPageFromTab(7, { section: 1 })
    ).rejects.toThrow(/没有检测到可用的章节结构/);
  });

  it('requests local heading reveal through the scroll-section message', async () => {
    const sendMessage = vi.fn(async () => ({
      ok: true,
      data: { found: true, title: '页面', url: 'https://example.com' },
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    const result = await scrollToPageSectionInTab(7, 2, ' 第一节 ');
    expect(sendMessage).toHaveBeenCalledWith(7, {
      type: 'page:scroll-section',
      index: 2,
      text: '第一节',
    });
    expect(result.found).toBe(true);
    await scrollToPageSectionInTab(
      7,
      2,
      ' 第一节 ',
      ' https://example.com/a '
    );
    expect(sendMessage).toHaveBeenLastCalledWith(7, {
      type: 'page:scroll-section',
      index: 2,
      text: '第一节',
      expectedUrl: 'https://example.com/a',
    });
    await expect(scrollToPageSectionInTab(7, 0, '标题')).rejects.toThrow(
      /无效的章节编号/
    );
    await expect(scrollToPageSectionInTab(7, 1, '   ')).rejects.toThrow(
      /缺少章节标题/
    );
  });

  it('treats a missing content-script response as a transport failure', async () => {
    const sendMessage = vi.fn(async () => undefined);
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });
    await expect(getPageOutlineFromTab(7)).rejects.toThrow(
      '页面工具尚未就绪'
    );
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'page:outline' });
  });

  it('reads page outline and visible context through the content script', async () => {
    const sendMessage = vi.fn(async (_tabId: number, message: { type: string }) => {
      if (message.type === 'page:outline') {
        return {
          ok: true,
          data: {
            title: '页面',
            url: 'https://example.com',
            headings: [{ index: 1, level: 1, text: '标题' }],
            totalHeadings: 1,
            truncated: false,
          },
        };
      }
      return {
        ok: true,
        data: {
          title: '页面',
          url: 'https://example.com',
          scrollY: 0,
          scrollHeight: 1000,
          viewportHeight: 500,
          progress: 0,
          atTop: true,
          atBottom: false,
          visibleText: '可见文字',
          charCount: 4,
          truncated: false,
        },
      };
    });
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    const outline = await getPageOutlineFromTab(7);
    expect(outline.headings).toEqual([{ index: 1, level: 1, text: '标题' }]);
    const visible = await getVisiblePageContextFromTab(7);
    expect(visible.visibleText).toBe('可见文字');
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'page:outline' });
    expect(sendMessage).toHaveBeenCalledWith(7, {
      type: 'page:visible-context',
    });
  });

  it('scans page images and propagates content-script read errors', async () => {
    const sendMessage = vi.fn(
      async (_tabId: number, message: { type: string }) => {
        if (message.type === 'page:images') {
          return {
            ok: true,
            data: {
              title: '页面',
              url: 'https://example.com',
              totalImages: 1,
              images: [
                {
                  index: 1,
                  url: 'https://example.com/a.png',
                  alt: '图',
                  width: 800,
                  height: 600,
                  inMainContent: true,
                },
              ],
            },
          };
        }
        return { ok: false, error: '未在当前页面找到指定图片' };
      }
    );
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    const images = await getPageImagesFromTab(7);
    expect(images.images[0]?.alt).toBe('图');
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'page:images' });
    await expect(readPageImageFromTab(7, { index: 9 })).rejects.toThrow(
      '未在当前页面找到指定图片'
    );
  });

  it('validates locate text before sending it to the page', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(async () => true) },
      tabs: { sendMessage, get: vi.fn() },
    });

    await expect(locateTextInTab(7, '   ')).rejects.toThrow(
      '缺少要定位的文字'
    );
    await expect(
      locateTextInTab(7, '字'.repeat(MAX_LOCATE_TEXT_CHARS + 1))
    ).rejects.toThrow('要定位的文字过长');
    expect(sendMessage).not.toHaveBeenCalled();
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
