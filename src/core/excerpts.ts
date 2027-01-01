import { normalizePageUrl, safeHostname, safeHttpUrl } from '../lib/url';
import type { Excerpt, ExcerptNote } from './types';

export const MAX_EXCERPT_TEXT_CHARS = 20000;
export const MAX_EXCERPT_NOTE_CHARS = 4000;
const MAX_PAGE_TITLE_CHARS = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeExcerptPage(value: unknown): {
  title: string;
  url: string;
  pageKey: string;
} | null {
  if (!isRecord(value)) return null;
  const url = safeHttpUrl(value.url);
  const pageKey = normalizePageUrl(url);
  if (!url || !pageKey) return null;
  const rawTitle =
    typeof value.title === 'string'
      ? value.title.replace(/\s+/g, ' ').trim()
      : '';
  const title = (rawTitle || safeHostname(url) || '未命名页面').slice(
    0,
    MAX_PAGE_TITLE_CHARS
  );
  return { title, url, pageKey };
}

export function parseExcerptInput(input: unknown): {
  text: string;
  page: { title: string; url: string; pageKey: string };
} {
  if (!isRecord(input)) throw new Error('无效的摘录内容');
  const rawText = typeof input.text === 'string' ? input.text : '';
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('摘录文字不能为空');
  if (text.length > MAX_EXCERPT_TEXT_CHARS) {
    throw new Error(`摘录文字过长（最多 ${MAX_EXCERPT_TEXT_CHARS} 字）`);
  }
  const page = normalizeExcerptPage(input.page);
  if (!page) throw new Error('摘录来源页面无效');
  return { text, page };
}

export function parseExcerptNote(value: unknown): string {
  const text =
    typeof value === 'string'
      ? value.replace(/\r\n?/g, '\n').trim()
      : '';
  if (!text) throw new Error('笔记内容不能为空');
  if (text.length > MAX_EXCERPT_NOTE_CHARS) {
    throw new Error(`笔记过长（最多 ${MAX_EXCERPT_NOTE_CHARS} 字）`);
  }
  return text;
}

function sanitizeNote(value: unknown, fallbackId: string): ExcerptNote | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null;
  const text = value.text.replace(/\r\n?/g, '\n').trim();
  if (!text || text.length > MAX_EXCERPT_NOTE_CHARS) return null;
  const createdAt =
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    value.createdAt >= 0
      ? value.createdAt
      : 0;
  const id =
    typeof value.id === 'string' && value.id.trim()
      ? value.id.trim().slice(0, 100)
      : fallbackId;
  return { id, text, createdAt };
}

/** 校验并清洗备份中的单条摘录；无效时返回 null。 */
export function sanitizeExcerpt(value: unknown): Excerpt | null {
  if (!isRecord(value)) return null;
  const id =
    typeof value.id === 'string' && value.id.trim()
      ? value.id.trim().slice(0, 200)
      : '';
  if (!id) return null;
  const text = typeof value.text === 'string' ? value.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text || text.length > MAX_EXCERPT_TEXT_CHARS) return null;
  const page = normalizeExcerptPage(value.page);
  if (!page) return null;
  const createdAt =
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    value.createdAt >= 0
      ? value.createdAt
      : null;
  const updatedAt =
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    value.updatedAt >= 0
      ? value.updatedAt
      : createdAt;
  if (createdAt === null || updatedAt === null) return null;
  const notes: ExcerptNote[] = [];
  const noteIds = new Set<string>();
  if (Array.isArray(value.notes)) {
    value.notes.forEach((rawNote, index) => {
      const note = sanitizeNote(rawNote, `restored-note-${index + 1}`);
      if (!note) return;
      let noteId = note.id;
      let suffix = index + 1;
      while (noteIds.has(noteId)) {
        noteId = `restored-note-${suffix}`;
        suffix += 1;
      }
      noteIds.add(noteId);
      notes.push({ ...note, id: noteId });
    });
  }
  return {
    id,
    text,
    notes,
    page: { title: page.title, url: page.url },
    pageKey: page.pageKey,
    createdAt,
    updatedAt: Math.max(createdAt, updatedAt),
  };
}

export function excerptHostname(excerpt: Excerpt): string {
  try {
    return new URL(excerpt.page.url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function excerptMatchesSearch(excerpt: Excerpt, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    excerpt.text,
    excerpt.page.title,
    excerpt.page.url,
    ...excerpt.notes.map((note) => note.text),
  ]
    .join('\n')
    .toLowerCase();
  return haystack.includes(needle);
}

export type ExcerptTimeRange = 'all' | 'today' | '7d' | '30d' | 'custom';

export type ExcerptFilters = {
  query?: string;
  timeRange?: ExcerptTimeRange;
  customStart?: string;
  customEnd?: string;
  site?: string;
  pageKey?: string;
  now?: number;
};

function startOfLocalDay(ms: number): Date {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date;
}

function addLocalDays(date: Date, delta: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + delta);
  return next;
}

function parseDateInput(
  value: string | undefined,
  endExclusive: boolean
): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  if (endExclusive) date.setDate(date.getDate() + 1);
  return date.getTime();
}

export function sortExcerpts(excerpts: readonly Excerpt[]): Excerpt[] {
  return excerpts
    .slice()
    .sort(
      (a, b) =>
        b.createdAt - a.createdAt ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
}

export function filterExcerpts(
  excerpts: readonly Excerpt[],
  filters: ExcerptFilters = {}
): Excerpt[] {
  const now = filters.now ?? Date.now();
  const today = startOfLocalDay(now);
  const range = filters.timeRange ?? 'all';
  let start: number | undefined;
  let end: number | undefined;
  if (range === 'today') {
    start = today.getTime();
    end = addLocalDays(today, 1).getTime();
  } else if (range === '7d') {
    start = addLocalDays(today, -6).getTime();
    end = addLocalDays(today, 1).getTime();
  } else if (range === '30d') {
    start = addLocalDays(today, -29).getTime();
    end = addLocalDays(today, 1).getTime();
  } else if (range === 'custom') {
    start = parseDateInput(filters.customStart, false);
    end = parseDateInput(filters.customEnd, true);
  }
  const site =
    filters.site && filters.site !== 'all'
      ? filters.site.trim().toLowerCase()
      : '';
  const pageKey =
    filters.pageKey && filters.pageKey !== 'all' ? filters.pageKey : '';
  const query = filters.query?.trim().toLowerCase() ?? '';

  return sortExcerpts(
    excerpts.filter((excerpt) => {
      if (start !== undefined && excerpt.createdAt < start) return false;
      if (end !== undefined && excerpt.createdAt >= end) return false;
      if (site && excerptHostname(excerpt) !== site) return false;
      if (pageKey && excerpt.pageKey !== pageKey) return false;
      if (query && !excerptMatchesSearch(excerpt, query)) return false;
      return true;
    })
  );
}

export type ExcerptGroupBy = 'page' | 'site' | 'date';

export type ExcerptGroup = {
  key: string;
  label: string;
  sublabel?: string;
  excerpts: Excerpt[];
};

function localDateKey(ms: number): string {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function groupExcerpts(
  excerpts: readonly Excerpt[],
  groupBy: ExcerptGroupBy
): ExcerptGroup[] {
  const sorted = sortExcerpts(excerpts);
  const groups = new Map<string, ExcerptGroup>();
  const latest = new Map<string, number>();
  for (const excerpt of sorted) {
    let key: string;
    let label: string;
    let sublabel: string | undefined;
    if (groupBy === 'page') {
      key = excerpt.pageKey;
      label = excerpt.page.title || '未命名页面';
      sublabel = excerptHostname(excerpt) || undefined;
    } else if (groupBy === 'site') {
      key = excerptHostname(excerpt) || '未知网站';
      label = key;
    } else {
      key = localDateKey(excerpt.createdAt);
      label = key;
    }
    let group = groups.get(key);
    if (!group) {
      group = { key, label, ...(sublabel ? { sublabel } : {}), excerpts: [] };
      groups.set(key, group);
      latest.set(key, excerpt.createdAt);
    }
    group.excerpts.push(excerpt);
    if (excerpt.createdAt > (latest.get(key) ?? 0)) {
      latest.set(key, excerpt.createdAt);
    }
  }
  return [...groups.values()].sort(
    (a, b) => (latest.get(b.key) ?? 0) - (latest.get(a.key) ?? 0)
  );
}

export function listExcerptSites(excerpts: readonly Excerpt[]): string[] {
  const sites = new Set<string>();
  for (const excerpt of excerpts) {
    const host = excerptHostname(excerpt);
    if (host) sites.add(host);
  }
  return [...sites].sort((a, b) => a.localeCompare(b));
}

export type ExcerptPageOption = {
  pageKey: string;
  title: string;
  url: string;
  site: string;
};

export function listExcerptPages(
  excerpts: readonly Excerpt[],
  site?: string
): ExcerptPageOption[] {
  const sorted = sortExcerpts(excerpts);
  const wantedSite =
    site && site !== 'all' ? site.trim().toLowerCase() : '';
  const pages = new Map<string, ExcerptPageOption>();
  for (const excerpt of sorted) {
    const host = excerptHostname(excerpt);
    if (wantedSite && host !== wantedSite) continue;
    if (!pages.has(excerpt.pageKey)) {
      pages.set(excerpt.pageKey, {
        pageKey: excerpt.pageKey,
        title: excerpt.page.title || excerpt.page.url,
        url: excerpt.page.url,
        site: host,
      });
    }
  }
  return [...pages.values()].sort(
    (a, b) =>
      a.title.localeCompare(b.title) || a.pageKey.localeCompare(b.pageKey)
  );
}

/** 统一按时间顺序排列笔记（展示、复制、导出共用同一顺序）。 */
export function orderExcerptNotes(notes: readonly ExcerptNote[]): ExcerptNote[] {
  return notes
    .slice()
    .sort(
      (a, b) =>
        a.createdAt - b.createdAt ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
}

/** 重复摘录命中时刷新来源页面标题/URL 等元数据，不修改原文与笔记。 */
export function applyExcerptPageMetadata(
  existing: Excerpt,
  page: { title: string; url: string }
): Excerpt {
  const title = page.title || existing.page.title;
  const url = page.url || existing.page.url;
  if (title === existing.page.title && url === existing.page.url) {
    return existing;
  }
  return { ...existing, page: { title, url } };
}

/** 合并导入的重复摘录（同页面同原文）：追加新笔记，按原文去重，刷新页面元数据。 */
export function mergeImportedExcerpt(
  existing: Excerpt,
  incoming: Excerpt
): Excerpt {
  const notes = existing.notes.slice();
  const seenTexts = new Set(notes.map((note) => note.text));
  const ids = new Set(notes.map((note) => note.id));
  for (const note of incoming.notes) {
    if (seenTexts.has(note.text)) continue;
    let id = note.id;
    let suffix = 1;
    while (ids.has(id)) {
      id = `${note.id}-${suffix}`;
      suffix += 1;
    }
    ids.add(id);
    seenTexts.add(note.text);
    notes.push({ ...note, id });
  }
  const preferIncomingPage = incoming.updatedAt >= existing.updatedAt;
  const page = preferIncomingPage
    ? {
        title: incoming.page.title || existing.page.title,
        url: incoming.page.url || existing.page.url,
      }
    : existing.page;
  return {
    ...existing,
    notes: orderExcerptNotes(notes),
    page,
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
  };
}

/** 摘录导入计划中的单个数据库操作。 */
export type ExcerptImportOperation =
  | { type: 'delete'; id: string }
  | { type: 'put'; excerpt: Excerpt };

export type ExcerptImportPlan = {
  operations: ExcerptImportOperation[];
  imported: number;
  overwritten: number;
  skippedExisting: number;
};

function excerptContentKey(excerpt: Pick<Excerpt, 'pageKey' | 'text'>): string {
  return `${excerpt.pageKey}\n${excerpt.text}`;
}

/**
 * 计算摘录导入操作。按 ID 或“同页面 + 同原文”定位已有摘录：
 * - 默认合并：同内容合并笔记并保留本机记录，同 ID 不同内容跳过；
 * - 覆盖：覆盖目标记录并同步清理 ID/内容索引，避免后续条目命中过期映射。
 */
export function planExcerptImport(
  existing: readonly Excerpt[],
  excerpts: readonly Excerpt[],
  overwrite: boolean
): ExcerptImportPlan {
  const byId = new Map(existing.map((item) => [item.id, item]));
  const byKey = new Map(
    existing.map((item) => [excerptContentKey(item), item])
  );
  const operations: ExcerptImportOperation[] = [];
  let imported = 0;
  let overwritten = 0;
  let skippedExisting = 0;

  for (const incoming of excerpts) {
    const key = excerptContentKey(incoming);
    const target = byId.get(incoming.id) ?? byKey.get(key);
    if (!target) {
      operations.push({ type: 'put', excerpt: incoming });
      byId.set(incoming.id, incoming);
      byKey.set(key, incoming);
      imported += 1;
      continue;
    }
    if (overwrite) {
      const targetKey = excerptContentKey(target);
      if (target.id !== incoming.id) {
        operations.push({ type: 'delete', id: target.id });
        byId.delete(target.id);
      }
      if (byKey.get(targetKey)?.id === target.id) {
        byKey.delete(targetKey);
      }
      operations.push({ type: 'put', excerpt: incoming });
      byId.set(incoming.id, incoming);
      byKey.set(key, incoming);
      overwritten += 1;
      continue;
    }
    const sameContent =
      target.pageKey === incoming.pageKey && target.text === incoming.text;
    if (sameContent) {
      const merged = mergeImportedExcerpt(target, incoming);
      if (merged !== target) {
        operations.push({ type: 'put', excerpt: merged });
        byId.set(merged.id, merged);
        byKey.set(key, merged);
      }
    }
    skippedExisting += 1;
  }

  return { operations, imported, overwritten, skippedExisting };
}

function quoteMarkdown(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/** 将摘录与笔记导出为 Markdown（按页面分组，多条笔记按 1. 2. 3. 编号）。 */
export function excerptsToMarkdown(
  excerpts: readonly Excerpt[],
  now: Date = new Date()
): string {
  const groups = groupExcerpts(excerpts, 'page');
  const lines: string[] = [
    '# 摘录与笔记',
    '',
    `导出时间：${now.toISOString()}`,
    '',
  ];
  for (const group of groups) {
    const first = group.excerpts[0];
    if (!first) continue;
    lines.push(`## ${group.label}`, '', `来源：${first.page.url}`, '');
    const ordered = group.excerpts
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const excerpt of ordered) {
      lines.push('### 摘录', '', quoteMarkdown(excerpt.text), '');
      const notes = orderExcerptNotes(excerpt.notes);
      if (notes.length === 1) {
        lines.push(`笔记：${notes[0]?.text ?? ''}`, '');
      } else if (notes.length > 1) {
        lines.push('笔记：', '');
        notes.forEach((note, index) => {
          const [firstLine, ...rest] = note.text.split('\n');
          lines.push(`${index + 1}. ${firstLine ?? ''}`);
          for (const line of rest) lines.push(`   ${line}`);
        });
        lines.push('');
      }
      lines.push(`摘录时间：${new Date(excerpt.createdAt).toISOString()}`, '');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** 生成用于剪贴板复制/展示的摘录文本（含合并后的笔记编号）。 */
export function formatExcerptForCopy(excerpt: Excerpt): string {
  const parts = [excerpt.text];
  const notes = orderExcerptNotes(excerpt.notes);
  if (notes.length === 1) {
    parts.push(`笔记：${notes[0]?.text ?? ''}`);
  } else if (notes.length > 1) {
    parts.push(
      `笔记：\n${notes
        .map((note, index) => {
          const [firstLine, ...rest] = note.text.split('\n');
          return [
            `${index + 1}. ${firstLine ?? ''}`,
            ...rest.map((line) => `   ${line}`),
          ].join('\n');
        })
        .join('\n')}`
    );
  }
  return parts.join('\n\n');
}
