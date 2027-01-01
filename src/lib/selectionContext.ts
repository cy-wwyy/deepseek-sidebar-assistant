import {
  DEFAULT_TRANSLATE_CONTEXT_CHARS,
  MAX_TRANSLATE_CONTEXT_CHARS,
  MIN_TRANSLATE_CONTEXT_CHARS,
} from '../core/uiSettings';

const ELEMENT_NODE = 1;
const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'CANVAS',
  'TEXTAREA',
  'SELECT',
  'INPUT',
  'BUTTON',
  'DEEPSEEK-SELECTION-HOST',
]);
const BLOCK_DISPLAYS = new Set([
  'block',
  'list-item',
  'table-cell',
  'table-caption',
  'flow-root',
  'flex',
  'grid',
]);
const LINE_BREAK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);
const MAX_CONTEXT_SIBLINGS = 8;

export type SelectionContext = {
  before: string;
  after: string;
  /** 选区是否位于 pre / code 内，仅用于结果卡片标题，不参与语言判断。 */
  inCodeBlock: boolean;
};

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

function isPreElement(el: Element): boolean {
  return el.tagName === 'PRE';
}

function findPreScope(node: Node): Element | null {
  let el = elementOf(node);
  while (el && el !== document.body) {
    if (isPreElement(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function hasCodeAncestor(node: Node): boolean {
  let el = elementOf(node);
  while (el && el !== document.body) {
    if (el.tagName === 'PRE' || el.tagName === 'CODE') return true;
    el = el.parentElement;
  }
  return false;
}

function findBlockScope(node: Node, preScope: Element | null): Element | null {
  if (preScope) return preScope;
  const origin = elementOf(node);
  let el = origin;
  while (el && el !== document.body && el !== document.documentElement) {
    try {
      const display = window.getComputedStyle(el).display;
      if (BLOCK_DISPLAYS.has(display)) return el;
    } catch {
      break;
    }
    el = el.parentElement;
  }
  return origin;
}

function normalize(text: string, preformatted: boolean): string {
  if (preformatted) {
    return text
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+|\n+$/g, '');
  }
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Range.toString() 不会把 <br> 或块级元素边界转换为换行；代码高亮页面
 * 常用逐行 span + <br> 渲染。这里读取克隆内容，补回行边界，保留代码结构。
 */
function fragmentText(fragment: DocumentFragment): string {
  let output = '';
  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      output += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;
    if (SKIP_TAGS.has(tag)) return;
    if (tag === 'BR') {
      output += '\n';
      return;
    }
    const block = LINE_BREAK_TAGS.has(tag);
    const startLength = output.length;
    for (const child of Array.from(el.childNodes)) {
      visit(child);
    }
    if (block && output.length > startLength && !output.endsWith('\n')) {
      output += '\n';
    }
  };
  for (const child of Array.from(fragment.childNodes)) {
    visit(child);
  }
  return output;
}

function textBetweenRangeStartAndSelection(
  range: Range,
  scope: Element,
  preformatted: boolean
): string {
  if (!scope.contains(range.startContainer)) return '';
  const before = document.createRange();
  try {
    before.selectNodeContents(scope);
    before.setEnd(range.startContainer, range.startOffset);
    return preformatted ? fragmentText(before.cloneContents()) : before.toString();
  } catch {
    return '';
  }
}

function textBetweenSelectionAndRangeEnd(
  range: Range,
  scope: Element,
  preformatted: boolean
): string {
  if (!scope.contains(range.endContainer)) return '';
  const after = document.createRange();
  try {
    after.selectNodeContents(scope);
    after.setStart(range.endContainer, range.endOffset);
    return preformatted ? fragmentText(after.cloneContents()) : after.toString();
  } catch {
    return '';
  }
}

function shouldSkipSibling(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.hasAttribute('hidden')) return true;
  try {
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    ) {
      return true;
    }
  } catch {
    // 计算样式失败时仍保留该块
  }
  return false;
}

function elementText(el: Element): string {
  const htmlEl = el as HTMLElement;
  if (typeof htmlEl.innerText === 'string') return htmlEl.innerText;
  return el.textContent ?? '';
}

function appendChunk(
  parts: string[],
  raw: string,
  preformatted: boolean,
  state: { remaining: number; truncated: boolean },
  side: 'before' | 'after'
): void {
  if (state.remaining <= 0) return;
  const text = normalize(raw, preformatted);
  if (!text) return;
  if (text.length > state.remaining) {
    const piece =
      side === 'before'
        ? text.slice(-state.remaining)
        : text.slice(0, state.remaining);
    if (side === 'before') {
      parts.unshift(piece);
    } else {
      parts.push(piece);
    }
    state.remaining = 0;
    state.truncated = true;
    return;
  }
  if (side === 'before') {
    parts.unshift(text);
  } else {
    parts.push(text);
  }
  state.remaining -= text.length;
}

function finishContext(
  parts: string[],
  truncated: boolean,
  side: 'before' | 'after',
  limit: number
): string {
  let result = parts.join('\n');
  if (result.length > limit) {
    result =
      side === 'before' ? result.slice(-limit) : result.slice(0, limit);
    truncated = true;
  }
  if (truncated) {
    const room = Math.max(0, limit - 1);
    result =
      side === 'before'
        ? `…${room > 0 ? result.slice(-room) : ''}`
        : `${room > 0 ? result.slice(0, room) : ''}…`;
  }
  return result;
}

function buildBefore(
  range: Range,
  scope: Element,
  preformatted: boolean,
  limit: number
): string {
  const parts: string[] = [];
  const state = { remaining: limit, truncated: false };

  appendChunk(
    parts,
    textBetweenRangeStartAndSelection(range, scope, preformatted),
    preformatted,
    state,
    'before'
  );

  let sibling = scope.previousElementSibling;
  let count = 0;
  while (sibling && state.remaining > 0 && count < MAX_CONTEXT_SIBLINGS) {
    count += 1;
    if (!shouldSkipSibling(sibling)) {
      appendChunk(
        parts,
        elementText(sibling),
        isPreElement(sibling),
        state,
        'before'
      );
    }
    sibling = sibling.previousElementSibling;
  }

  return finishContext(parts, state.truncated, 'before', limit);
}

function buildAfter(
  range: Range,
  scope: Element,
  preformatted: boolean,
  limit: number
): string {
  const parts: string[] = [];
  const state = { remaining: limit, truncated: false };

  appendChunk(
    parts,
    textBetweenSelectionAndRangeEnd(range, scope, preformatted),
    preformatted,
    state,
    'after'
  );

  let sibling = scope.nextElementSibling;
  let count = 0;
  while (sibling && state.remaining > 0 && count < MAX_CONTEXT_SIBLINGS) {
    count += 1;
    if (!shouldSkipSibling(sibling)) {
      appendChunk(
        parts,
        elementText(sibling),
        isPreElement(sibling),
        state,
        'after'
      );
    }
    sibling = sibling.nextElementSibling;
  }

  return finishContext(parts, state.truncated, 'after', limit);
}

/**
 * 提取选区前后的页面上下文，仅作翻译参考。
 * 选区所在的段落 / 列表项 / 代码块优先；不够时再向相邻块扩展，
 * 每侧最多 maxChars 个字符，超出部分用省略号截断。
 */
export function extractSelectionContext(
  range: Range,
  maxChars: number
): SelectionContext {
  const requested = Number.isFinite(maxChars)
    ? Math.round(maxChars)
    : DEFAULT_TRANSLATE_CONTEXT_CHARS;
  const limit = Math.max(0, Math.min(MAX_TRANSLATE_CONTEXT_CHARS, requested));
  const startNode = range.startContainer;
  const endNode = range.endContainer;
  const inCodeBlock = hasCodeAncestor(startNode) || hasCodeAncestor(endNode);

  if (limit < MIN_TRANSLATE_CONTEXT_CHARS || range.collapsed) {
    return { before: '', after: '', inCodeBlock };
  }

  const startPre = findPreScope(startNode);
  const endPre = findPreScope(endNode);
  const startScope = findBlockScope(startNode, startPre);
  const endScope = findBlockScope(endNode, endPre);

  const before = startScope
    ? buildBefore(range, startScope, startPre !== null, limit)
    : '';
  const after = endScope
    ? buildAfter(range, endScope, endPre !== null, limit)
    : '';

  return { before, after, inCodeBlock };
}
