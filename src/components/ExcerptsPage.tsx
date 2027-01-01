import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadText } from '../core/download';
import {
  excerptsToMarkdown,
  filterExcerpts,
  formatExcerptForCopy,
  groupExcerpts,
  listExcerptPages,
  listExcerptSites,
  MAX_EXCERPT_NOTE_CHARS,
  orderExcerptNotes,
  sortExcerpts,
  type ExcerptGroupBy,
  type ExcerptTimeRange,
} from '../core/excerpts';
import * as rpc from '../core/rpc';
import type { Excerpt, ExcerptNote } from '../core/types';
import { copyText } from '../lib/clipboard';
import { safeHttpUrl } from '../lib/url';

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

type EditingNote = { excerptId: string; noteId: string } | null;

function formatDateTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function ExcerptsPage() {
  const [excerpts, setExcerpts] = useState<Excerpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [timeRange, setTimeRange] = useState<ExcerptTimeRange>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [siteFilter, setSiteFilter] = useState('all');
  const [pageFilter, setPageFilter] = useState('all');
  const [groupBy, setGroupBy] = useState<ExcerptGroupBy>('page');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);
  const [editingNote, setEditingNote] = useState<EditingNote>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [addingNoteFor, setAddingNoteFor] = useState<string | null>(null);
  const [newNoteDraft, setNewNoteDraft] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void rpc
      .listExcerpts()
      .then((list) => {
        if (cancelled) return;
        setExcerpts(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : '加载摘录失败，请重试'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void rpc
        .listExcerpts()
        .then((list) => {
          setExcerpts(list);
          setLoadError(null);
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const sites = useMemo(() => listExcerptSites(excerpts), [excerpts]);
  const pages = useMemo(
    () => listExcerptPages(excerpts, siteFilter),
    [excerpts, siteFilter]
  );

  useEffect(() => {
    if (siteFilter !== 'all' && !sites.includes(siteFilter)) {
      setSiteFilter('all');
      setPageFilter('all');
    }
  }, [sites, siteFilter]);

  useEffect(() => {
    if (
      pageFilter !== 'all' &&
      !pages.some((page) => page.pageKey === pageFilter)
    ) {
      setPageFilter('all');
    }
  }, [pages, pageFilter]);

  const filtered = useMemo(
    () =>
      filterExcerpts(excerpts, {
        query,
        timeRange,
        customStart,
        customEnd,
        site: siteFilter,
        pageKey: pageFilter,
      }),
    [excerpts, query, timeRange, customStart, customEnd, siteFilter, pageFilter]
  );
  const groups = useMemo(
    () => groupExcerpts(filtered, groupBy),
    [filtered, groupBy]
  );
  const hasActiveFilters =
    query.trim() !== '' ||
    timeRange !== 'all' ||
    siteFilter !== 'all' ||
    pageFilter !== 'all' ||
    groupBy !== 'page';

  const replaceExcerpt = (updated: Excerpt) => {
    setExcerpts((current) =>
      sortExcerpts(
        current.map((item) => (item.id === updated.id ? updated : item))
      )
    );
  };

  const resetFilters = () => {
    setQuery('');
    setTimeRange('all');
    setCustomStart('');
    setCustomEnd('');
    setSiteFilter('all');
    setPageFilter('all');
  };

  const handleCopy = async (excerpt: Excerpt) => {
    const ok = await copyText(formatExcerptForCopy(excerpt));
    setFeedback(
      ok
        ? { kind: 'ok', text: '已复制摘录内容' }
        : { kind: 'error', text: '复制失败，请检查页面权限后重试' }
    );
  };

  const handleDeleteExcerpt = async (excerpt: Excerpt) => {
    if (
      !window.confirm(
        excerpt.notes.length > 0
          ? `删除这条摘录及其 ${excerpt.notes.length} 条笔记？`
          : '删除这条摘录？'
      )
    ) {
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const deleted = await rpc.deleteExcerpt(excerpt.id);
      setExcerpts((current) => current.filter((item) => item.id !== excerpt.id));
      if (editingNote?.excerptId === excerpt.id) {
        setEditingNote(null);
        setNoteDraft('');
      }
      if (addingNoteFor === excerpt.id) {
        setAddingNoteFor(null);
        setNewNoteDraft('');
      }
      setFeedback(
        deleted
          ? { kind: 'ok', text: '已删除摘录' }
          : { kind: 'error', text: '摘录不存在或已被删除' }
      );
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '删除摘录失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const startEditNote = (excerptId: string, note: ExcerptNote) => {
    setAddingNoteFor(null);
    setNewNoteDraft('');
    setEditingNote({ excerptId, noteId: note.id });
    setNoteDraft(note.text);
    setFeedback(null);
  };

  const cancelEditNote = () => {
    setEditingNote(null);
    setNoteDraft('');
  };

  const saveEditNote = async () => {
    if (!editingNote) return;
    const text = noteDraft.trim();
    if (!text) {
      setFeedback({ kind: 'error', text: '笔记内容不能为空' });
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await rpc.updateExcerptNote(
        editingNote.excerptId,
        editingNote.noteId,
        text
      );
      replaceExcerpt(updated);
      cancelEditNote();
      setFeedback({ kind: 'ok', text: '笔记已保存' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存笔记失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleDeleteNote = async (excerptId: string, noteId: string) => {
    if (!window.confirm('删除这条笔记？')) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await rpc.deleteExcerptNote(excerptId, noteId);
      replaceExcerpt(updated);
      if (
        editingNote?.excerptId === excerptId &&
        editingNote.noteId === noteId
      ) {
        cancelEditNote();
      }
      setFeedback({ kind: 'ok', text: '笔记已删除' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '删除笔记失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const startAddNote = (excerptId: string) => {
    setEditingNote(null);
    setNoteDraft('');
    setAddingNoteFor(excerptId);
    setNewNoteDraft('');
    setFeedback(null);
  };

  const cancelAddNote = () => {
    setAddingNoteFor(null);
    setNewNoteDraft('');
  };

  const saveNewNote = async (excerptId: string) => {
    const text = newNoteDraft.trim();
    if (!text) {
      setFeedback({ kind: 'error', text: '笔记内容不能为空' });
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await rpc.addExcerptNote(excerptId, text);
      replaceExcerpt(updated);
      cancelAddNote();
      setFeedback({ kind: 'ok', text: '笔记已添加' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '添加笔记失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleExport = () => {
    if (filtered.length === 0) return;
    const now = new Date();
    const filename = `deepseek-excerpts-${now.toISOString().slice(0, 10)}.md`;
    downloadText(
      filename,
      excerptsToMarkdown(filtered, now),
      'text/markdown;charset=utf-8'
    );
    setFeedback({
      kind: 'ok',
      text: `已导出 ${filtered.length} 条摘录（Markdown）`,
    });
  };

  const renderNote = (excerpt: Excerpt, note: ExcerptNote) => {
    const editing =
      editingNote?.excerptId === excerpt.id &&
      editingNote.noteId === note.id;
    return (
      <div key={note.id} className="ds-excerpt-note">
        {editing ? (
          <div className="ds-excerpt-note-editor">
            <textarea
              className="ds-textarea ds-excerpt-note-textarea"
              rows={3}
              maxLength={MAX_EXCERPT_NOTE_CHARS}
              value={noteDraft}
              autoFocus
              aria-label="编辑笔记"
              onChange={(event) => setNoteDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (
                  event.key === 'Enter' &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault();
                  void saveEditNote();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelEditNote();
                }
              }}
            />
            <div className="ds-excerpt-note-actions">
              <button
                type="button"
                className="ds-button ds-button-small"
                disabled={busy}
                onClick={cancelEditNote}
              >
                取消
              </button>
              <button
                type="button"
                className="ds-button ds-button-small ds-button-primary"
                disabled={busy || !noteDraft.trim()}
                onClick={() => void saveEditNote()}
              >
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="ds-excerpt-note-text">{note.text}</p>
            <div className="ds-excerpt-note-actions">
              <button
                type="button"
                className="ds-button ds-button-small"
                disabled={busy}
                onClick={() => startEditNote(excerpt.id, note)}
              >
                编辑
              </button>
              <button
                type="button"
                className="ds-button ds-button-small ds-button-danger"
                disabled={busy}
                onClick={() => void handleDeleteNote(excerpt.id, note.id)}
              >
                删除
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderExcerpt = (excerpt: Excerpt, showSource: boolean) => {
    const sourceUrl = safeHttpUrl(excerpt.page.url);
    const adding = addingNoteFor === excerpt.id;
    const singleNote = excerpt.notes.length === 1 ? excerpt.notes[0] : undefined;
    const orderedNotes = orderExcerptNotes(excerpt.notes);
    return (
      <article key={excerpt.id} className="ds-excerpt-item">
        {showSource ? (
          <div className="ds-excerpt-source-row">
            <span className="ds-excerpt-source-host">
              {excerpt.page.title || excerpt.page.url}
            </span>
            {sourceUrl ? (
              <a
                className="ds-excerpt-source-link"
                href={sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                打开页面
              </a>
            ) : null}
          </div>
        ) : null}
        <blockquote className="ds-excerpt-text">{excerpt.text}</blockquote>
        <div className="ds-excerpt-item-meta">
          <span>摘录于 {formatDateTime(excerpt.createdAt)}</span>
          {excerpt.updatedAt > excerpt.createdAt ? (
            <span>更新于 {formatDateTime(excerpt.updatedAt)}</span>
          ) : null}
          <div className="ds-excerpt-item-actions">
            <button
              type="button"
              className="ds-button ds-button-small"
              disabled={busy}
              onClick={() => void handleCopy(excerpt)}
            >
              {excerpt.notes.length > 0 ? '复制原文和笔记' : '复制摘录'}
            </button>
            <button
              type="button"
              className="ds-button ds-button-small ds-button-danger"
              disabled={busy}
              onClick={() => void handleDeleteExcerpt(excerpt)}
            >
              删除
            </button>
          </div>
        </div>
        <div className="ds-excerpt-notes">
          {singleNote ? (
            renderNote(excerpt, singleNote)
          ) : orderedNotes.length > 1 ? (
            <ol className="ds-excerpt-note-list">
              {orderedNotes.map((note) => (
                <li key={note.id} className="ds-excerpt-note-list-item">
                  {renderNote(excerpt, note)}
                </li>
              ))}
            </ol>
          ) : null}
          {adding ? (
            <div className="ds-excerpt-note-editor">
              <textarea
                className="ds-textarea ds-excerpt-note-textarea"
                rows={3}
                maxLength={MAX_EXCERPT_NOTE_CHARS}
                value={newNoteDraft}
                autoFocus
                placeholder="写下你的笔记"
                aria-label="添加笔记"
                onChange={(event) => setNewNoteDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    void saveNewNote(excerpt.id);
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelAddNote();
                  }
                }}
              />
              <div className="ds-excerpt-note-actions">
                <button
                  type="button"
                  className="ds-button ds-button-small"
                  disabled={busy}
                  onClick={cancelAddNote}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ds-button ds-button-small ds-button-primary"
                  disabled={busy || !newNoteDraft.trim()}
                  onClick={() => void saveNewNote(excerpt.id)}
                >
                  {busy ? '保存中…' : '保存笔记'}
                </button>
              </div>
            </div>
          ) : (
            <div className="ds-excerpt-note-toolbar">
              {excerpt.notes.length === 0 ? (
                <span className="ds-excerpt-no-note">暂无笔记</span>
              ) : null}
              <button
                type="button"
                className="ds-button ds-button-small"
                disabled={busy}
                onClick={() => startAddNote(excerpt.id)}
              >
                添加笔记
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="ds-options-page ds-excerpts-page">
      <div className="ds-options-card ds-excerpts-card">
        <header className="ds-excerpts-head">
          <div>
            <h1>摘录与笔记</h1>
            <p>
              共 {excerpts.length} 条摘录
              {filtered.length !== excerpts.length
                ? `，当前筛选显示 ${filtered.length} 条`
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="ds-button"
            disabled={filtered.length === 0}
            title="按当前筛选结果导出 Markdown"
            onClick={handleExport}
          >
            导出 Markdown（{filtered.length}）
          </button>
        </header>

        <section className="ds-excerpts-controls" aria-label="筛选摘录">
          <input
            className="ds-input"
            value={query}
            placeholder="搜索摘录原文、笔记、页面标题或网址"
            aria-label="搜索摘录"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="ds-excerpts-filter-row">
            <label className="ds-excerpts-filter">
              <span>时间</span>
              <select
                className="ds-input"
                value={timeRange}
                onChange={(event) =>
                  setTimeRange(event.target.value as ExcerptTimeRange)
                }
              >
                <option value="all">全部时间</option>
                <option value="today">今天</option>
                <option value="7d">最近 7 天</option>
                <option value="30d">最近 30 天</option>
                <option value="custom">自定义日期</option>
              </select>
            </label>
            {timeRange === 'custom' ? (
              <div className="ds-excerpts-date-range">
                <input
                  className="ds-input"
                  type="date"
                  aria-label="开始日期"
                  value={customStart}
                  onChange={(event) => setCustomStart(event.target.value)}
                />
                <span>至</span>
                <input
                  className="ds-input"
                  type="date"
                  aria-label="结束日期"
                  value={customEnd}
                  onChange={(event) => setCustomEnd(event.target.value)}
                />
              </div>
            ) : null}
            <label className="ds-excerpts-filter">
              <span>网站</span>
              <select
                className="ds-input"
                value={siteFilter}
                onChange={(event) => {
                  setSiteFilter(event.target.value);
                  setPageFilter('all');
                }}
              >
                <option value="all">全部网站</option>
                {sites.map((site) => (
                  <option key={site} value={site}>
                    {site}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-excerpts-filter">
              <span>网页</span>
              <select
                className="ds-input"
                value={pageFilter}
                onChange={(event) => setPageFilter(event.target.value)}
              >
                <option value="all">全部页面</option>
                {pages.map((page) => (
                  <option key={page.pageKey} value={page.pageKey}>
                    {page.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-excerpts-filter">
              <span>分组</span>
              <select
                className="ds-input"
                value={groupBy}
                onChange={(event) =>
                  setGroupBy(event.target.value as ExcerptGroupBy)
                }
              >
                <option value="page">按页面</option>
                <option value="site">按网站</option>
                <option value="date">按日期</option>
              </select>
            </label>
          </div>
        </section>

        {feedback ? (
          <div
            className={`ds-feedback ${feedback.kind === 'error' ? 'is-error' : 'is-ok'}`}
            role="status"
          >
            {feedback.text}
          </div>
        ) : null}

        {loading ? (
          <div className="ds-loading-inline">正在加载摘录…</div>
        ) : loadError ? (
          <div className="ds-excerpts-empty">
            <p>{loadError}</p>
            <button
              type="button"
              className="ds-button"
              onClick={() => setReloadTick((tick) => tick + 1)}
            >
              重新加载
            </button>
          </div>
        ) : excerpts.length === 0 ? (
          <div className="ds-excerpts-empty">
            <p>还没有摘录。</p>
            <p className="ds-settings-hint">
              在网页中选中文字后点击划词工具条的“摘录”，即可把原文保存到这里，并可随时添加笔记。
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="ds-excerpts-empty">
            <p>没有符合筛选条件的摘录。</p>
            {hasActiveFilters ? (
              <button
                type="button"
                className="ds-button"
                onClick={resetFilters}
              >
                重置筛选
              </button>
            ) : null}
          </div>
        ) : (
          <div className="ds-excerpts-groups">
            {groups.map((group) => {
              const first = group.excerpts[0];
              const sourceUrl = first ? safeHttpUrl(first.page.url) : null;
              return (
                <section key={group.key} className="ds-excerpt-group">
                  <div className="ds-excerpt-group-head">
                    <div className="ds-excerpt-group-title">
                      <h2>
                        {groupBy === 'page' && sourceUrl ? (
                          <a
                            href={sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {group.label}
                          </a>
                        ) : (
                          group.label
                        )}
                      </h2>
                      {group.sublabel && groupBy === 'page' ? (
                        <span className="ds-excerpt-group-sub">
                          {group.sublabel}
                        </span>
                      ) : null}
                    </div>
                    <span className="ds-excerpt-group-count">
                      {group.excerpts.length} 条
                    </span>
                  </div>
                  <div className="ds-excerpt-list">
                    {group.excerpts.map((excerpt) =>
                      renderExcerpt(excerpt, groupBy !== 'page')
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
