import { describe, expect, it } from 'vitest';
import {
  excerptHostname,
  excerptsToMarkdown,
  filterExcerpts,
  formatExcerptForCopy,
  groupExcerpts,
  listExcerptPages,
  listExcerptSites,
  MAX_EXCERPT_NOTE_CHARS,
  MAX_EXCERPT_TEXT_CHARS,
  applyExcerptPageMetadata,
  mergeImportedExcerpt,
  normalizeExcerptPage,
  orderExcerptNotes,
  parseExcerptInput,
  parseExcerptNote,
  planExcerptImport,
  sanitizeExcerpt,
  sortExcerpts,
} from '../src/core/excerpts';
import type { Excerpt } from '../src/core/types';

function makeExcerpt(overrides: Partial<Excerpt> = {}): Excerpt {
  return {
    id: 'e1',
    text: '摘录原文',
    notes: [],
    page: { title: '文章 A', url: 'https://a.example.com/post#part' },
    pageKey: 'https://a.example.com/post',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('excerpt input validation', () => {
  it('normalizes pages and rejects non-http URLs', () => {
    expect(
      normalizeExcerptPage({
        title: '  文章   标题 ',
        url: 'https://example.com/a?x=1#top',
      })
    ).toEqual({
      title: '文章 标题',
      url: 'https://example.com/a?x=1#top',
      pageKey: 'https://example.com/a?x=1',
    });
    expect(
      normalizeExcerptPage({ title: '', url: 'https://example.com/a' })?.title
    ).toBe('example.com');
    expect(normalizeExcerptPage({ title: 'x', url: 'javascript:alert(1)' })).toBeNull();
    expect(normalizeExcerptPage(null)).toBeNull();
  });

  it('validates excerpt text and notes', () => {
    const parsed = parseExcerptInput({
      text: '  第一行\r\n第二行  ',
      page: { title: '页面', url: 'https://example.com/a' },
    });
    expect(parsed.text).toBe('第一行\n第二行');
    expect(parsed.page.pageKey).toBe('https://example.com/a');
    expect(() => parseExcerptInput({ text: '  ', page: parsed.page })).toThrow(/不能为空/);
    expect(() =>
      parseExcerptInput({ text: 'x'.repeat(MAX_EXCERPT_TEXT_CHARS + 1), page: parsed.page })
    ).toThrow(/过长/);
    expect(() => parseExcerptInput({ text: 'ok', page: { url: 'file:///a' } })).toThrow(/来源页面无效/);
    expect(parseExcerptNote('  笔记\r\n第二行  ')).toBe('笔记\n第二行');
    expect(() => parseExcerptNote('   ')).toThrow(/不能为空/);
    expect(() => parseExcerptNote('x'.repeat(MAX_EXCERPT_NOTE_CHARS + 1))).toThrow(/过长/);
  });

  it('sanitizes stored excerpts for backup restore', () => {
    const sanitized = sanitizeExcerpt({
      id: ' e1 ',
      text: ' 原文 ',
      page: { title: ' 标题 ', url: 'https://example.com/a#hash' },
      pageKey: 'https://wrong.example',
      createdAt: 100,
      updatedAt: 90,
      notes: [
        { id: 'n1', text: ' 笔记一 ', createdAt: 110 },
        { id: 'n1', text: ' 笔记二 ', createdAt: 120 },
        { id: 'n3', text: '   ', createdAt: 130 },
      ],
    });
    expect(sanitized).toEqual({
      id: 'e1',
      text: '原文',
      notes: [
        { id: 'n1', text: '笔记一', createdAt: 110 },
        { id: 'restored-note-2', text: '笔记二', createdAt: 120 },
      ],
      page: { title: '标题', url: 'https://example.com/a#hash' },
      pageKey: 'https://example.com/a',
      createdAt: 100,
      updatedAt: 100,
    });
    expect(sanitizeExcerpt({ id: 'bad' })).toBeNull();
  });
});

describe('excerpt filtering and grouping', () => {
  const now = new Date(2027, 0, 10, 12, 0, 0).getTime();
  const today = new Date(2027, 0, 10, 9, 0, 0).getTime();
  const recent = new Date(2027, 0, 8, 10, 0, 0).getTime();
  const older = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const excerpts: Excerpt[] = [
    makeExcerpt({
      id: 'today-a',
      text: '今天的摘录',
      page: { title: '文章 A', url: 'https://a.example.com/post' },
      pageKey: 'https://a.example.com/post',
      createdAt: today,
      notes: [{ id: 'n1', text: '重要笔记', createdAt: today }],
    }),
    makeExcerpt({
      id: 'recent-b',
      text: '最近 B 站摘录',
      page: { title: '文章 B', url: 'https://b.example.com/post' },
      pageKey: 'https://b.example.com/post',
      createdAt: recent,
    }),
    makeExcerpt({
      id: 'older-a',
      text: '较早的摘录',
      page: { title: '文章 A', url: 'https://a.example.com/post#old' },
      pageKey: 'https://a.example.com/post',
      createdAt: older,
    }),
  ];

  it('filters by query across text, notes, page title, and URL', () => {
    expect(filterExcerpts(excerpts, { query: '重要笔记', now }).map((e) => e.id)).toEqual([
      'today-a',
    ]);
    expect(filterExcerpts(excerpts, { query: 'B 站', now }).map((e) => e.id)).toEqual([
      'recent-b',
    ]);
    expect(filterExcerpts(excerpts, { query: '文章 A', now }).map((e) => e.id)).toEqual([
      'today-a',
      'older-a',
    ]);
    expect(filterExcerpts(excerpts, { query: 'b.example', now }).map((e) => e.id)).toEqual([
      'recent-b',
    ]);
  });

  it('filters by time range, custom dates, site, and page', () => {
    expect(filterExcerpts(excerpts, { timeRange: 'today', now }).map((e) => e.id)).toEqual([
      'today-a',
    ]);
    expect(filterExcerpts(excerpts, { timeRange: '7d', now }).map((e) => e.id)).toEqual([
      'today-a',
      'recent-b',
    ]);
    expect(filterExcerpts(excerpts, { timeRange: '30d', now }).map((e) => e.id)).toEqual([
      'today-a',
      'recent-b',
      'older-a',
    ]);
    expect(
      filterExcerpts(excerpts, {
        timeRange: 'custom',
        customStart: '2027-01-09',
        customEnd: '2027-01-10',
        now,
      }).map((e) => e.id)
    ).toEqual(['today-a']);
    expect(filterExcerpts(excerpts, { site: 'b.example.com', now }).map((e) => e.id)).toEqual([
      'recent-b',
    ]);
    expect(
      filterExcerpts(excerpts, {
        pageKey: 'https://a.example.com/post',
        now,
      }).map((e) => e.id)
    ).toEqual(['today-a', 'older-a']);
  });

  it('groups by page, site, and date and lists filter options', () => {
    const byPage = groupExcerpts(excerpts, 'page');
    expect(byPage.map((g) => g.key)).toEqual([
      'https://a.example.com/post',
      'https://b.example.com/post',
    ]);
    expect(byPage[0]?.label).toBe('文章 A');
    expect(byPage[0]?.sublabel).toBe('a.example.com');
    expect(byPage[0]?.excerpts.map((e) => e.id)).toEqual(['today-a', 'older-a']);

    const bySite = groupExcerpts(excerpts, 'site');
    expect(bySite.map((g) => g.label)).toEqual(['a.example.com', 'b.example.com']);

    const byDate = groupExcerpts(excerpts, 'date');
    expect(byDate.map((g) => g.label)).toEqual([
      '2027-01-10',
      '2027-01-08',
      '2026-12-20',
    ]);

    expect(listExcerptSites(excerpts)).toEqual(['a.example.com', 'b.example.com']);
    expect(listExcerptPages(excerpts, 'a.example.com')).toEqual([
      {
        pageKey: 'https://a.example.com/post',
        title: '文章 A',
        url: 'https://a.example.com/post',
        site: 'a.example.com',
      },
    ]);
  });

  it('sorts by createdAt descending and exposes hostname', () => {
    expect(sortExcerpts(excerpts).map((e) => e.id)).toEqual([
      'today-a',
      'recent-b',
      'older-a',
    ]);
    expect(excerptHostname(excerpts[0]!)).toBe('a.example.com');
    expect(excerptHostname(makeExcerpt({ page: { title: 'x', url: 'bad' } }))).toBe('');
  });
});

describe('excerpt Markdown and copy formatting', () => {
  const excerpt = makeExcerpt({
    id: 'e1',
    text: '第一行\n第二行',
    notes: [
      { id: 'n1', text: '笔记一', createdAt: 10 },
      { id: 'n2', text: '笔记二\n续行', createdAt: 20 },
    ],
    createdAt: 100,
    updatedAt: 200,
  });

  it('exports grouped Markdown with numbered multiple notes', () => {
    const markdown = excerptsToMarkdown(
      [excerpt, makeExcerpt({ id: 'e2', text: '另一条', notes: [] })],
      new Date('2027-01-01T00:00:00.000Z')
    );
    expect(markdown).toContain('# 摘录与笔记');
    expect(markdown).toContain('## 文章 A');
    expect(markdown).toContain('来源：https://a.example.com/post#part');
    expect(markdown).toContain('> 第一行\n> 第二行');
    expect(markdown).toContain('1. 笔记一');
    expect(markdown).toContain('2. 笔记二\n   续行');
    expect(markdown).toContain('> 另一条');
  });

  it('formats single note without numbering and multiple notes with numbering', () => {
    expect(
      formatExcerptForCopy(makeExcerpt({ notes: [{ id: 'n', text: '唯一笔记', createdAt: 1 }] }))
    ).toBe('摘录原文\n\n笔记：唯一笔记');
    expect(formatExcerptForCopy(excerpt)).toBe(
      '第一行\n第二行\n\n笔记：\n1. 笔记一\n2. 笔记二\n   续行'
    );
    expect(formatExcerptForCopy(makeExcerpt())).toBe('摘录原文');
  });
});

describe('excerpt ordering, metadata, and duplicate merge', () => {
  it('orders notes by createdAt then id across copy and Markdown', () => {
    const notes = [
      { id: 'n3', text: '第三条', createdAt: 30 },
      { id: 'n1', text: '第一条', createdAt: 10 },
      { id: 'n2', text: '第二条', createdAt: 20 },
      { id: 'n2b', text: '同时间', createdAt: 20 },
    ];
    expect(orderExcerptNotes(notes).map((n) => n.id)).toEqual([
      'n1',
      'n2',
      'n2b',
      'n3',
    ]);
    const excerpt = makeExcerpt({ id: 'ordered', notes });
    expect(formatExcerptForCopy(excerpt)).toContain(
      '1. 第一条\n2. 第二条\n3. 同时间\n4. 第三条'
    );
    expect(excerptsToMarkdown([excerpt], new Date('2027-01-01T00:00:00.000Z'))).toContain(
      '1. 第一条\n2. 第二条\n3. 同时间\n4. 第三条'
    );
  });

  it('refreshes page title and URL when duplicate excerpt metadata changes', () => {
    const existing = makeExcerpt();
    expect(
      applyExcerptPageMetadata(existing, {
        title: existing.page.title,
        url: existing.page.url,
      })
    ).toBe(existing);
    expect(
      applyExcerptPageMetadata(existing, {
        title: '新标题',
        url: 'https://a.example.com/post#new',
      })
    ).toMatchObject({
      page: { title: '新标题', url: 'https://a.example.com/post#new' },
      updatedAt: existing.updatedAt,
    });
  });

  it('merges imported duplicate excerpts, dedupes notes, and keeps unique IDs', () => {
    const existing = makeExcerpt({
      id: 'e1',
      notes: [
        { id: 'n1', text: '已有笔记', createdAt: 10 },
        { id: 'n2', text: '重复笔记', createdAt: 30 },
      ],
      updatedAt: 100,
    });
    const incoming = makeExcerpt({
      id: 'e1',
      page: { title: '更新后的标题', url: 'https://a.example.com/post#v2' },
      notes: [
        { id: 'n1', text: '重复笔记', createdAt: 20 },
        { id: 'n2', text: '新笔记', createdAt: 40 },
        { id: 'n2b', text: '另一条新笔记', createdAt: 15 },
      ],
      updatedAt: 200,
    });
    const merged = mergeImportedExcerpt(existing, incoming);
    expect(merged.id).toBe('e1');
    expect(merged.page).toEqual({
      title: '更新后的标题',
      url: 'https://a.example.com/post#v2',
    });
    expect(merged.updatedAt).toBe(200);
    expect(merged.notes.map((n) => [n.id, n.text])).toEqual([
      ['n1', '已有笔记'],
      ['n2b', '另一条新笔记'],
      ['n2', '重复笔记'],
      ['n2-1', '新笔记'],
    ]);
  });

  it('excludes future timestamps from relative time filters', () => {
    const now = new Date(2027, 0, 10, 12, 0, 0).getTime();
    const tomorrow = new Date(2027, 0, 11, 0, 0, 0).getTime();
    const items = [
      makeExcerpt({ id: 'today', createdAt: now, updatedAt: now }),
      makeExcerpt({ id: 'future', createdAt: tomorrow + 1000, updatedAt: tomorrow + 1000 }),
    ];
    expect(
      filterExcerpts(items, { timeRange: '7d', now }).map((e) => e.id)
    ).toEqual(['today']);
    expect(
      filterExcerpts(items, { timeRange: '30d', now }).map((e) => e.id)
    ).toEqual(['today']);
    expect(
      filterExcerpts(items, { timeRange: 'today', now }).map((e) => e.id)
    ).toEqual(['today']);
  });
});

describe('excerpt import planning', () => {
  function applyPlan(
    existing: readonly Excerpt[],
    plan: ReturnType<typeof planExcerptImport>
  ): Map<string, Excerpt> {
    const state = new Map(existing.map((item) => [item.id, item]));
    for (const operation of plan.operations) {
      if (operation.type === 'delete') state.delete(operation.id);
      else state.set(operation.excerpt.id, operation.excerpt);
    }
    return state;
  }

  it('keeps both entries when overwriting an ID with new content and importing old content under a new ID', () => {
    const existing = [
      makeExcerpt({
        id: 'x',
        text: '旧原文',
        page: { title: '文章 A', url: 'https://a.example.com/post' },
        pageKey: 'https://a.example.com/post',
      }),
    ];
    const incoming = [
      makeExcerpt({
        id: 'x',
        text: '新原文',
        page: { title: '文章 A', url: 'https://a.example.com/post' },
        pageKey: 'https://a.example.com/post',
      }),
      makeExcerpt({
        id: 'y',
        text: '旧原文',
        page: { title: '文章 A', url: 'https://a.example.com/post' },
        pageKey: 'https://a.example.com/post',
      }),
    ];
    const plan = planExcerptImport(existing, incoming, true);
    expect(plan.imported).toBe(1);
    expect(plan.overwritten).toBe(1);
    const state = applyPlan(existing, plan);
    expect([...state.values()].map((item) => [item.id, item.text]).sort()).toEqual([
      ['x', '新原文'],
      ['y', '旧原文'],
    ]);
  });

  it('does not delete a newly written record when a later entry matches the old content key', () => {
    const existing = [
      makeExcerpt({
        id: 'x',
        text: '旧原文',
        pageKey: 'https://a.example.com/post',
      }),
    ];
    const incoming = [
      makeExcerpt({
        id: 'y',
        text: '旧原文',
        pageKey: 'https://a.example.com/post',
      }),
      makeExcerpt({
        id: 'x',
        text: '新原文',
        pageKey: 'https://a.example.com/post',
      }),
    ];
    const plan = planExcerptImport(existing, incoming, true);
    expect(plan.imported).toBe(1);
    expect(plan.overwritten).toBe(1);
    const state = applyPlan(existing, plan);
    expect([...state.values()].map((item) => [item.id, item.text]).sort()).toEqual([
      ['x', '新原文'],
      ['y', '旧原文'],
    ]);
  });

  it('merges same-content imports by default and skips conflicting IDs', () => {
    const existing = [
      makeExcerpt({
        id: 'local',
        text: '同一段',
        notes: [{ id: 'n1', text: '本地笔记', createdAt: 1 }],
        pageKey: 'https://a.example.com/post',
        updatedAt: 10,
      }),
      makeExcerpt({
        id: 'same-id',
        text: '本机原文',
        pageKey: 'https://a.example.com/post',
        updatedAt: 10,
      }),
    ];
    const incoming = [
      makeExcerpt({
        id: 'backup',
        text: '同一段',
        notes: [{ id: 'n2', text: '备份笔记', createdAt: 2 }],
        pageKey: 'https://a.example.com/post',
        updatedAt: 20,
      }),
      makeExcerpt({
        id: 'same-id',
        text: '备份中的不同原文',
        pageKey: 'https://a.example.com/post',
        updatedAt: 20,
      }),
    ];
    const plan = planExcerptImport(existing, incoming, false);
    expect(plan.imported).toBe(0);
    expect(plan.overwritten).toBe(0);
    expect(plan.skippedExisting).toBe(2);
    const state = applyPlan(existing, plan);
    expect(state.get('local')?.notes.map((note) => note.text)).toEqual([
      '本地笔记',
      '备份笔记',
    ]);
    expect(state.get('same-id')?.text).toBe('本机原文');
    expect(state.has('backup')).toBe(false);
  });
});
