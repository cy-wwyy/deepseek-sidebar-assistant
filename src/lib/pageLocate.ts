import { IGNORED_TEXT_SELECTOR, isElementVisible } from './pageStructure';

const HIGHLIGHT_NAME = 'ds-locate';
const HIGHLIGHT_STYLE =
  '::highlight(ds-locate) { background-color: rgba(255, 214, 102, 0.65); color: inherit; }';

type MappedChar = {
  node: Text;
  start: number;
  end: number;
};

type HighlightCtor = new (...ranges: Range[]) => unknown;

type HighlightScope = {
  CSS?: {
    highlights?: {
      set: (name: string, value: unknown) => void;
      delete: (name: string) => void;
    };
  };
  Highlight?: HighlightCtor;
  CSSStyleSheet?: typeof CSSStyleSheet;
};

function buildNormalizedText(doc: Document): {
  text: string;
  map: MappedChar[];
} {
  const root = doc.body ?? doc.documentElement;
  if (!root) return { text: '', map: [] };
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let text = '';
  const map: MappedChar[] = [];
  let node = walker.nextNode();
  while (node) {
    const textNode = node as Text;
    const parent = textNode.parentElement;
    if (
      parent &&
      !parent.closest(IGNORED_TEXT_SELECTOR) &&
      isElementVisible(parent)
    ) {
      const data = textNode.data;
      let index = 0;
      while (index < data.length) {
        const char = data[index] ?? '';
        if (/\s/.test(char)) {
          let end = index + 1;
          while (end < data.length && /\s/.test(data[end] ?? '')) {
            end += 1;
          }
          if (text.length > 0 && !text.endsWith(' ')) {
            text += ' ';
            map.push({ node: textNode, start: index, end });
          }
          index = end;
        } else {
          const lowered = char.toLowerCase();
          for (let part = 0; part < lowered.length; part += 1) {
            text += lowered[part] ?? '';
            map.push({ node: textNode, start: index, end: index + 1 });
          }
          index += 1;
        }
      }
    }
    node = walker.nextNode();
  }
  return { text, map };
}

/**
 * 在页面正文中查找连续文字片段（忽略大小写与多余空白，可跨行内节点），
 * 返回对应的 DOM Range；找不到时返回 null。
 */
export function findTextRange(doc: Document, query: string): Range | null {
  const needle = query.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!needle) return null;
  const { text, map } = buildNormalizedText(doc);
  if (!text) return null;
  let from = 0;
  while (from <= text.length - needle.length) {
    const index = text.indexOf(needle, from);
    if (index < 0) return null;
    const start = map[index];
    const end = map[index + needle.length - 1];
    if (start && end) {
      try {
        const range = doc.createRange();
        range.setStart(start.node, start.start);
        range.setEnd(end.node, end.end);
        return range;
      } catch {
        // 尝试下一处匹配
      }
    }
    from = index + 1;
  }
  return null;
}

function getHighlightScope(doc: Document): HighlightScope {
  return (doc.defaultView ?? globalThis) as unknown as HighlightScope;
}

const styledDocuments = new WeakSet<Document>();

function ensureHighlightStyle(doc: Document): void {
  if (styledDocuments.has(doc)) return;
  try {
    if (doc.querySelector('style[data-ds-locate-style]')) {
      styledDocuments.add(doc);
      return;
    }
    const scope = getHighlightScope(doc);
    if (scope.CSSStyleSheet && 'adoptedStyleSheets' in doc) {
      try {
        const sheet = new scope.CSSStyleSheet();
        sheet.replaceSync(HIGHLIGHT_STYLE);
        const target = doc as Document & { adoptedStyleSheets: CSSStyleSheet[] };
        target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
        styledDocuments.add(doc);
        return;
      } catch {
        // 回退到 style 标签
      }
    }
  } catch {
    // 忽略样式注入异常
  }
  try {
    const style = doc.createElement('style');
    style.setAttribute('data-ds-locate-style', '');
    style.textContent = HIGHLIGHT_STYLE;
    (doc.head ?? doc.documentElement).appendChild(style);
    styledDocuments.add(doc);
  } catch {
    // 无法注入样式时仍然滚动到位置
  }
}

function applyHighlight(doc: Document, range: Range): void {
  const scope = getHighlightScope(doc);
  const registry = scope.CSS?.highlights;
  const HighlightCtor = scope.Highlight;
  // 浏览器不支持 CSS Custom Highlight 时不要注入任何样式，只保留滚动定位。
  if (!registry || !HighlightCtor) return;
  ensureHighlightStyle(doc);
  try {
    registry.delete(HIGHLIGHT_NAME);
    registry.set(HIGHLIGHT_NAME, new HighlightCtor(range));
  } catch {
    // 高亮注册失败时只保留滚动定位
  }
}

function scrollRangeIntoView(range: Range): void {
  const startParent = range.startContainer.parentElement;
  const commonParent =
    range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const target = startParent ?? commonParent;
  if (!target) return;
  try {
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  } catch {
    target.scrollIntoView();
  }
}

/** 高亮某个元素（如目录标题）并滚动到视口中央，用于页内目录跳转。 */
export function revealElementInDocument(
  doc: Document,
  element: Element
): void {
  try {
    const range = doc.createRange();
    range.selectNodeContents(element);
    applyHighlight(doc, range);
  } catch {
    // 无法构造高亮范围时至少完成滚动定位
  }
  try {
    element.scrollIntoView({
      block: 'center',
      inline: 'nearest',
      behavior: 'smooth',
    });
  } catch {
    try {
      element.scrollIntoView();
    } catch {
      // 无法滚动时忽略
    }
  }
}

/** 高亮页面中的文字片段并滚动到可见位置。 */
export function locateTextInDocument(
  doc: Document,
  query: string
): { found: boolean } {
  const range = findTextRange(doc, query);
  if (!range) return { found: false };
  applyHighlight(doc, range);
  scrollRangeIntoView(range);
  return { found: true };
}
