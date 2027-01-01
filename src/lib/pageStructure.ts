import {
  MAX_OUTLINE_HEADINGS,
  clampHeadingLevel,
} from '../core/page';
import type {
  PageOutlineItem,
  PageOutlineResult,
  PageSectionInfo,
  VisiblePageContextResult,
  VisiblePageSection,
} from '../core/types';
import { isSamePageUrl } from './url';

export { MAX_OUTLINE_HEADINGS } from '../core/page';
export const MAX_VISIBLE_TEXT_CHARS = 8000;

const HEADING_SELECTOR = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
const EXCLUDED_HEADING_SELECTOR =
  'nav,aside,footer,[role="navigation"],[role="complementary"],[role="contentinfo"]';
const BLOCK_SELECTOR =
  'p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,td,th,figcaption,dt,dd,summary,div,article,main,section,header,footer,aside,nav';
export const IGNORED_TEXT_SELECTOR =
  'script,style,noscript,template,textarea,input,select,option,svg,canvas,[hidden],[aria-hidden="true"],deepseek-selection-host';

type HeadingEntry = {
  el: Element;
  level: number;
  text: string;
};

type VisibilityElement = Element & {
  checkVisibility?: (options?: { checkVisibilityCSS?: boolean }) => boolean;
};

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function pageTitle(doc: Document): string {
  return cleanText(doc.title ?? '') || '未命名页面';
}

export function isElementVisible(el: Element): boolean {
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  const target = el as VisibilityElement;
  if (typeof target.checkVisibility === 'function') {
    try {
      if (!target.checkVisibility({ checkVisibilityCSS: true })) {
        return false;
      }
    } catch {
      // 个别环境不支持参数形式，忽略并继续
    }
  }
  return true;
}

function headingLevel(el: Element): number | null {
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) {
    return Number(tag[1]);
  }
  if (el.getAttribute('role') === 'heading') {
    const aria = Number(el.getAttribute('aria-level'));
    if (Number.isInteger(aria) && aria >= 1) {
      return clampHeadingLevel(aria);
    }
    return 2;
  }
  return null;
}

/**
 * 导航栏、侧栏、页脚与站点页头区域。
 * role=banner 始终视为站点页头；普通 <header> 允许出现在 article/main/section 内。
 */
function isExcludedRegion(el: Element): boolean {
  if (el.closest(IGNORED_TEXT_SELECTOR)) return true;
  if (el.closest(EXCLUDED_HEADING_SELECTOR)) return true;
  if (el.closest('[role="banner"]')) return true;
  const header = el.closest('header');
  if (header && !header.closest('article,main,[role="main"],section')) {
    return true;
  }
  return false;
}

/** 只读取标题中可见的文字节点，跳过隐藏/aria-hidden/脚本等子元素。 */
function headingText(el: Element): string {
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let raw = '';
  let node = walker.nextNode();
  while (node) {
    const parent = (node as Text).parentElement;
    if (
      parent &&
      !parent.closest(IGNORED_TEXT_SELECTOR) &&
      isElementVisible(parent)
    ) {
      raw += (node as Text).data;
    }
    node = walker.nextNode();
  }
  return cleanText(raw);
}

function collectHeadingEntries(doc: Document): HeadingEntry[] {
  const entries: HeadingEntry[] = [];
  for (const el of Array.from(doc.querySelectorAll(HEADING_SELECTOR))) {
    const level = headingLevel(el);
    if (level === null) continue;
    if (!isElementVisible(el)) continue;
    if (isExcludedRegion(el)) continue;
    const text = headingText(el);
    if (!text) continue;
    entries.push({ el, level, text });
  }
  return entries;
}

/** 提取页面标题结构（h1–h6 与 aria heading），按 DOM 顺序返回带编号的目录。 */
export function extractPageOutline(
  doc: Document,
  url: string
): PageOutlineResult {
  const entries = collectHeadingEntries(doc);
  const truncated = entries.length > MAX_OUTLINE_HEADINGS;
  const headings: PageOutlineItem[] = entries
    .slice(0, MAX_OUTLINE_HEADINGS)
    .map(({ level, text }, index) => ({ index: index + 1, level, text }));
  return {
    title: pageTitle(doc),
    url,
    headings,
    totalHeadings: entries.length,
    truncated,
  };
}

function ancestorTitles(
  entries: HeadingEntry[],
  chosenIndex: number
): string[] {
  const chosen = entries[chosenIndex];
  if (!chosen) return [];
  const ancestors: string[] = [];
  let requiredLevel = chosen.level;
  for (let index = chosenIndex - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry && entry.level < requiredLevel) {
      ancestors.unshift(entry.text);
      requiredLevel = entry.level;
    }
  }
  return ancestors;
}

function extractSectionText(
  doc: Document,
  startEl: Element,
  endEl: Element | null
): string {
  const contentRoot = startEl.closest('article,main,[role="main"]');
  const root = contentRoot ?? doc.body;
  if (!root) return '';
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const isExcludedBodyText = (el: Element): boolean => {
    if (el.closest(IGNORED_TEXT_SELECTOR)) return true;
    if (
      el.closest('nav,footer,[role="navigation"],[role="contentinfo"]')
    ) {
      return true;
    }
    // 正文容器内的嵌套 aside/header 视为文章内容；没有正文容器时才过滤站点外围。
    return contentRoot ? false : isExcludedRegion(el);
  };
  const blocks: string[] = [];
  let currentBlock: Element | null = null;
  let currentIsPre = false;
  let currentParts: string[] = [];

  const flush = () => {
    if (!currentBlock) return;
    const raw = currentIsPre
      ? currentParts.join('')
      : currentParts.join(' ');
    const normalized = currentIsPre
      ? raw
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      : raw.replace(/\s+/g, ' ').trim();
    if (normalized) blocks.push(normalized);
    currentBlock = null;
    currentIsPre = false;
    currentParts = [];
  };

  let node = walker.nextNode();
  while (node) {
    const textNode = node as Text;
    // 到达下一个同级/更高级标题或其后内容时停止。
    if (
      endEl &&
      (endEl.contains(textNode) ||
        !(textNode.compareDocumentPosition(endEl) & 4))
    ) {
      break;
    }
    const inStart =
      startEl.contains(textNode) ||
      Boolean(startEl.compareDocumentPosition(textNode) & 4);
    if (inStart) {
      const parent = textNode.parentElement;
      if (parent && !isExcludedBodyText(parent) && isElementVisible(parent)) {
        const block = parent.closest(BLOCK_SELECTOR) ?? parent;
        const afterLineBreak = textNode.previousSibling?.nodeName === 'BR';
        if (block !== currentBlock || (afterLineBreak && currentBlock === block)) {
          flush();
          currentBlock = block;
          currentIsPre = block.tagName.toLowerCase() === 'pre';
        }
        if (textNode.data) currentParts.push(textNode.data);
      }
    }
    node = walker.nextNode();
  }
  flush();
  return blocks.join('\n');
}

type ExtractedPageSection = {
  title: string;
  url: string;
  text: string;
  section: PageSectionInfo;
};

/**
 * 按页面目录编号提取一个章节：从标题开始，到下一个同级或更高级标题之前，
 * 默认包含子章节正文。只读取可见文字，不修改页面。
 */
export function extractPageSection(
  doc: Document,
  url: string,
  sectionIndex: number
): ExtractedPageSection {
  if (!Number.isInteger(sectionIndex) || sectionIndex < 1) {
    throw new Error('section 必须是正整数章节编号');
  }
  const entries = collectHeadingEntries(doc);
  if (entries.length === 0) {
    throw new Error(
      '当前页面没有检测到可用的章节结构（h1–h6 / role=heading），请改用 get_current_page_content 读取整页、search_current_page 搜索关键词，或 get_visible_page_context 读取当前视口'
    );
  }
  const readableCount = Math.min(entries.length, MAX_OUTLINE_HEADINGS);
  if (sectionIndex > readableCount) {
    throw new Error(
      `章节编号 ${sectionIndex} 不存在（当前可读取的章节编号为 1–${readableCount}），请重新调用 get_page_outline 获取最新目录`
    );
  }
  const chosenIndex = sectionIndex - 1;
  const chosen = entries[chosenIndex];
  if (!chosen) {
    throw new Error('章节不存在，请重新调用 get_page_outline 获取最新目录');
  }
  let endEl: Element | null = null;
  for (let index = chosenIndex + 1; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry && entry.level <= chosen.level) {
      endEl = entry.el;
      break;
    }
  }
  const ancestors = ancestorTitles(entries, chosenIndex);
  const section: PageSectionInfo = {
    index: sectionIndex,
    level: chosen.level,
    title: chosen.text,
    ...(ancestors.length > 0 ? { ancestors } : {}),
  };
  return {
    title: pageTitle(doc),
    url,
    text: extractSectionText(doc, chosen.el, endEl),
    section,
  };
}

/** 在当前页面重新按编号与标题查找目录标题，用于目录卡片的本地跳转。 */
export function findOutlineHeading(
  doc: Document,
  index: number,
  title: string
): Element | null {
  const expected = cleanText(title);
  if (!expected) return null;
  const entries = collectHeadingEntries(doc).slice(0, MAX_OUTLINE_HEADINGS);
  const byIndex =
    Number.isInteger(index) && index >= 1 ? entries[index - 1] : undefined;
  if (byIndex && byIndex.text === expected) return byIndex.el;
  const expectedIndex = Number.isInteger(index) && index >= 1 ? index - 1 : 0;
  let bestEl: Element | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
    const entry = entries[entryIndex];
    if (!entry || entry.text !== expected) continue;
    const distance = Math.abs(entryIndex - expectedIndex);
    if (distance < bestDistance) {
      bestEl = entry.el;
      bestDistance = distance;
    }
  }
  return bestEl;
}

export type OutlineSnapshot = {
  url: string;
  headings: PageOutlineItem[];
};

/**
 * 校验按章节读取前页面是否仍与上次 get_page_outline 一致；
 * 返回错误说明，一致或没有可比较的标题时返回 null。
 */
export function sectionOutlineError(
  doc: Document,
  url: string,
  sectionIndex: number,
  snapshot: OutlineSnapshot
): string | null {
  if (!isSamePageUrl(url, snapshot.url)) {
    return '当前页面已变化，请重新调用 get_page_outline 获取最新目录后再读取章节';
  }
  const expected = snapshot.headings.find(
    (heading) => heading.index === sectionIndex
  );
  if (!expected) return null;
  const current = extractPageOutline(doc, url).headings.find(
    (heading) => heading.index === sectionIndex
  );
  if (!current || current.text !== expected.text) {
    const currentText = current ? `「${current.text}」` : '空';
    return `页面结构已变化（第 ${sectionIndex} 节原为「${expected.text}」，当前为${currentText}），请重新调用 get_page_outline 获取最新目录`;
  }
  return null;
}

function findCurrentSection(
  entries: HeadingEntry[],
  viewportHeight: number
): VisiblePageSection | undefined {
  if (entries.length === 0) return undefined;
  const measured = entries.map((entry) => ({
    ...entry,
    rect: entry.el.getBoundingClientRect(),
  }));
  const threshold = Math.min(Math.max(viewportHeight * 0.35, 80), 180);
  let currentIndex = -1;
  let upcomingIndex = -1;
  for (let index = 0; index < measured.length; index += 1) {
    const rect = measured[index]?.rect;
    if (!rect) continue;
    if (rect.top <= threshold) {
      currentIndex = index;
    } else if (
      currentIndex === -1 &&
      upcomingIndex === -1 &&
      rect.top < viewportHeight
    ) {
      upcomingIndex = index;
    }
  }
  const chosenIndex = currentIndex >= 0 ? currentIndex : upcomingIndex;
  if (chosenIndex < 0) return undefined;
  const chosen = measured[chosenIndex];
  if (!chosen) return undefined;

  const ancestors = ancestorTitles(measured, chosenIndex);
  return {
    level: chosen.level,
    text: chosen.text,
    ...(ancestors.length > 0 ? { ancestors } : {}),
  };
}

function extractVisibleText(
  doc: Document,
  viewportHeight: number,
  viewportWidth: number,
  maxChars: number
): { text: string; truncated: boolean } {
  const body = doc.body;
  const win = doc.defaultView;
  if (!body || viewportHeight <= 0) {
    return { text: '', truncated: false };
  }
  const width = viewportWidth > 0 ? viewportWidth : 1024;
  const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
  const blockCache = new WeakMap<Element, boolean>();
  const isBlockVisible = (block: Element): boolean => {
    const cached = blockCache.get(block);
    if (cached !== undefined) return cached;
    let visible = isElementVisible(block);
    if (visible) {
      const rect = block.getBoundingClientRect();
      visible =
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.top < viewportHeight &&
        rect.right > 0 &&
        rect.left < width;
    }
    if (visible && win) {
      try {
        const style = win.getComputedStyle(block);
        if (style.position === 'fixed' || style.position === 'sticky') {
          visible = false;
        }
      } catch {
        // 忽略样式读取失败
      }
    }
    blockCache.set(block, visible);
    return visible;
  };

  let text = '';
  let truncated = false;
  let lastBlock: Element | null = null;
  let node = walker.nextNode();
  while (node) {
    const parent = (node as Text).parentElement;
    if (parent && !parent.closest(IGNORED_TEXT_SELECTOR)) {
      const block = parent.closest(BLOCK_SELECTOR) ?? parent;
      if (block !== lastBlock && isBlockVisible(block)) {
        const fragment = cleanText((node as Text).data);
        if (fragment) {
          if (text && !text.endsWith('\n')) text += '\n';
          lastBlock = block;
          if (text.length + fragment.length > maxChars) {
            const remaining = maxChars - text.length;
            if (remaining > 0) text += fragment.slice(0, remaining);
            truncated = true;
            break;
          }
          text += fragment;
        }
      } else if (block === lastBlock && block !== null) {
        const fragment = cleanText((node as Text).data);
        if (fragment) {
          if (text && !text.endsWith(' ') && !text.endsWith('\n')) text += ' ';
          if (text.length + fragment.length > maxChars) {
            const remaining = maxChars - text.length;
            if (remaining > 0) text += fragment.slice(0, remaining);
            truncated = true;
            break;
          }
          text += fragment;
        }
      }
    }
    node = walker.nextNode();
  }
  return { text: text.trim(), truncated };
}

/** 提取当前视口可见文字、当前章节标题与滚动进度。 */
export function extractVisiblePageContext(
  doc: Document,
  url: string
): VisiblePageContextResult {
  const win = doc.defaultView;
  const viewportHeight = win?.innerHeight ?? 0;
  const viewportWidth = win?.innerWidth ?? 0;
  const scrollY = win?.scrollY ?? 0;
  const documentElement = doc.documentElement;
  const scrollHeight =
    documentElement?.scrollHeight ?? doc.body?.scrollHeight ?? viewportHeight;
  const maxScroll = Math.max(0, scrollHeight - viewportHeight);
  const progress =
    maxScroll <= 0
      ? 100
      : Math.round(Math.min(1, Math.max(0, scrollY / maxScroll)) * 100);
  const currentSection = findCurrentSection(
    collectHeadingEntries(doc),
    viewportHeight
  );
  const visible = extractVisibleText(
    doc,
    viewportHeight,
    viewportWidth,
    MAX_VISIBLE_TEXT_CHARS
  );
  return {
    title: pageTitle(doc),
    url,
    scrollY,
    scrollHeight,
    viewportHeight,
    progress,
    atTop: scrollY <= 1,
    atBottom: maxScroll <= 0 || scrollY >= maxScroll - 2,
    ...(currentSection ? { currentSection } : {}),
    visibleText: visible.text,
    charCount: visible.text.length,
    truncated: visible.truncated,
  };
}
