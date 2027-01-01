import { Readability } from '@mozilla/readability';
import {
  searchPageText,
  slicePageText,
  type PageSearchOptions,
  type PageSearchToolResult,
  type PageSliceOptions,
} from '../core/page';
import type { PageContext } from '../core/types';
import { extractPageSection } from './pageStructure';

type ExtractedPage = Omit<PageContext, 'tabId'>;

type ExtractedBase = {
  title: string;
  url: string;
  text: string;
  charCount: number;
  extractedBy: ExtractedPage['extractedBy'];
};

function cleanText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractFullPage(): ExtractedBase {
  let text = '';
  let title = document.title;
  let extractedBy: ExtractedPage['extractedBy'] = 'readability';

  try {
    const cloned = document.cloneNode(true) as Document;
    const article = new Readability(cloned, { charThreshold: 200 }).parse();
    if (article?.textContent?.trim()) {
      text = cleanText(article.textContent);
      title = article.title?.trim() || title;
    }
  } catch {
    // 页面结构异常时使用 innerText 回退
  }

  if (text.length < 200) {
    text = cleanText(document.body?.innerText ?? '');
    extractedBy = 'innerText';
  }

  return {
    title: title || document.title || '未命名页面',
    url: location.href,
    text,
    charCount: text.length,
    extractedBy,
  };
}

/**
 * 读取页面渲染后的正文。
 * Readability 在克隆文档上执行，不修改原页面；失败时回退到 body.innerText。
 */
export function extractPageFromDocument(
  options: PageSliceOptions = {}
): ExtractedPage {
  if (typeof options.section === 'number') {
    const section = extractPageSection(
      document,
      location.href,
      options.section
    );
    const slice = slicePageText(section.text, options);
    return {
      title: section.title,
      url: section.url,
      text: slice.text,
      charCount: slice.charCount,
      truncated: slice.truncated,
      offset: slice.offset,
      returnedChars: slice.returnedChars,
      extractedBy: 'section',
      section: section.section,
    };
  }
  const full = extractFullPage();
  const slice = slicePageText(full.text, options);
  return {
    title: full.title,
    url: full.url,
    text: slice.text,
    charCount: slice.charCount,
    truncated: slice.truncated,
    offset: slice.offset,
    returnedChars: slice.returnedChars,
    extractedBy: full.extractedBy,
  };
}

/** 在页面全文里搜索，只返回匹配段落及其位置。 */
export function searchPageFromDocument(
  options: PageSearchOptions
): PageSearchToolResult {
  const full = extractFullPage();
  const result = searchPageText(full.text, options);
  return {
    ...result,
    title: full.title,
    url: full.url,
    charCount: full.charCount,
  };
}
