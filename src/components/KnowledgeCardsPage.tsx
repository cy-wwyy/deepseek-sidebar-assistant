import { useEffect, useMemo, useRef, useState } from 'react';
import {
  cardsToMarkdown,
  countDueCards,
  filterCards,
  formatCardForCopy,
  isCardDue,
  listCardPages,
  listCardSites,
  MAX_CARD_ANSWER_CHARS,
  MAX_CARD_POINT_CHARS,
  MAX_CARD_POINTS,
  MAX_CARD_QUESTION_CHARS,
  MAX_CARD_SUMMARY_CHARS,
  MAX_CARD_TITLE_CHARS,
  sortCards,
  type CardSortBy,
  type CardSourceFilter,
  type CardStatusFilter,
} from '../core/cards';
import { downloadText } from '../core/download';
import * as rpc from '../core/rpc';
import type { KnowledgeCard } from '../core/types';
import { copyText } from '../lib/clipboard';
import { safeHttpUrl } from '../lib/url';

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

type EditDraft = {
  title: string;
  summary: string;
  pointsText: string;
  question: string;
  answer: string;
};

type ReviewState = {
  queue: KnowledgeCard[];
  index: number;
  revealed: boolean;
  remembered: number;
  forgot: number;
  finished: boolean;
};

function formatDateTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function KnowledgeCardsPage() {
  const [cards, setCards] = useState<KnowledgeCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] =
    useState<CardSourceFilter>('all');
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>('all');
  const [siteFilter, setSiteFilter] = useState('all');
  const [pageFilter, setPageFilter] = useState('all');
  const [sortBy, setSortBy] = useState<CardSortBy>('updated');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft>({
    title: '',
    summary: '',
    pointsText: '',
    question: '',
    answer: '',
  });
  const [review, setReview] = useState<ReviewState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void rpc
      .listCards()
      .then((list) => {
        if (cancelled) return;
        setCards(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : '加载知识卡片失败，请重试'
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
        .listCards()
        .then((list) => {
          setCards(list);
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

  const sites = useMemo(() => listCardSites(cards), [cards]);
  const pages = useMemo(
    () => listCardPages(cards, siteFilter),
    [cards, siteFilter]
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
      filterCards(
        cards,
        {
          query,
          sourceKind: sourceFilter,
          status: statusFilter,
          site: siteFilter,
          pageKey: pageFilter,
        },
        sortBy
      ),
    [cards, query, sourceFilter, statusFilter, siteFilter, pageFilter, sortBy]
  );
  const dueCount = useMemo(() => countDueCards(cards), [cards]);
  const hasActiveFilters =
    query.trim() !== '' ||
    sourceFilter !== 'all' ||
    statusFilter !== 'all' ||
    siteFilter !== 'all' ||
    pageFilter !== 'all' ||
    sortBy !== 'updated';

  const replaceCard = (updated: KnowledgeCard) => {
    setCards((current) =>
      current.map((item) => (item.id === updated.id ? updated : item))
    );
  };

  const resetFilters = () => {
    setQuery('');
    setSourceFilter('all');
    setStatusFilter('all');
    setSiteFilter('all');
    setPageFilter('all');
    setSortBy('updated');
  };

  const handleCopy = async (card: KnowledgeCard) => {
    const ok = await copyText(formatCardForCopy(card));
    setFeedback(
      ok
        ? { kind: 'ok', text: '已复制知识卡片' }
        : { kind: 'error', text: '复制失败，请检查页面权限后重试' }
    );
  };

  const startEdit = (card: KnowledgeCard) => {
    setEditingId(card.id);
    setEditDraft({
      title: card.title,
      summary: card.summary,
      pointsText: card.points.join('\n'),
      question: card.question,
      answer: card.answer,
    });
    setFeedback(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
  };

  const saveEdit = async () => {
    if (!editingId) return;
    if (busyRef.current) return;
    const title = editDraft.title.trim();
    const summary = editDraft.summary.trim();
    const points = editDraft.pointsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const question = editDraft.question.trim();
    const answer = editDraft.answer.trim();
    if (!title) {
      setFeedback({ kind: 'error', text: '卡片标题不能为空' });
      return;
    }
    if (!summary) {
      setFeedback({ kind: 'error', text: '卡片摘要不能为空' });
      return;
    }
    if (points.length === 0) {
      setFeedback({ kind: 'error', text: '卡片要点不能为空' });
      return;
    }
    if (points.length > MAX_CARD_POINTS) {
      setFeedback({
        kind: 'error',
        text: `卡片要点最多 ${MAX_CARD_POINTS} 条`,
      });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await rpc.updateCard(editingId, {
        title,
        summary,
        points,
        question,
        answer,
      });
      replaceCard(updated);
      setEditingId(null);
      setFeedback({ kind: 'ok', text: '知识卡片已保存' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存知识卡片失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleDelete = async (card: KnowledgeCard) => {
    if (!window.confirm(`删除知识卡片「${card.title}」？`)) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const deleted = await rpc.deleteCard(card.id);
      setCards((current) => current.filter((item) => item.id !== card.id));
      if (editingId === card.id) setEditingId(null);
      setFeedback(
        deleted
          ? { kind: 'ok', text: '已删除知识卡片' }
          : { kind: 'error', text: '知识卡片不存在或已被删除' }
      );
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '删除知识卡片失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleExport = () => {
    if (filtered.length === 0) return;
    const now = new Date();
    const filename = `deepseek-knowledge-cards-${now
      .toISOString()
      .slice(0, 10)}.md`;
    downloadText(
      filename,
      cardsToMarkdown(filtered, now),
      'text/markdown;charset=utf-8'
    );
    setFeedback({
      kind: 'ok',
      text: `已导出 ${filtered.length} 张知识卡片（Markdown）`,
    });
  };

  const startReview = (queue: KnowledgeCard[]) => {
    if (queue.length === 0) {
      setFeedback({
        kind: 'ok',
        text: '今天没有待复习的卡片，可以在卡片列表中点击“自测”单独复习。',
      });
      return;
    }
    setEditingId(null);
    setFeedback(null);
    setReview({
      queue,
      index: 0,
      revealed: false,
      remembered: 0,
      forgot: 0,
      finished: false,
    });
  };

  const startDueReview = () => {
    const due = sortCards(
      cards.filter((card) => isCardDue(card)),
      'due'
    );
    startReview(due);
  };

  const revealReview = () => {
    setReview((current) =>
      current && !current.finished
        ? { ...current, revealed: true }
        : current
    );
  };

  const exitReview = () => {
    if (busyRef.current) return;
    setReview(null);
  };

  const answerReview = async (remembered: boolean) => {
    if (!review || review.finished || busyRef.current) return;
    const currentCard = review.queue[review.index];
    if (!currentCard) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await rpc.reviewCard(currentCard.id, remembered);
      replaceCard(updated);
      const nextIndex = review.index + 1;
      setReview({
        ...review,
        index: nextIndex,
        revealed: false,
        remembered: review.remembered + (remembered ? 1 : 0),
        forgot: review.forgot + (remembered ? 0 : 1),
        finished: nextIndex >= review.queue.length,
      });
      setFeedback({
        kind: 'ok',
        text: remembered
          ? `记住了，下次复习：${formatDateTime(updated.review.dueAt)}`
          : '没记住，稍后会继续出现在待复习中',
      });
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存复习结果失败',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const renderReview = (state: ReviewState) => {
    if (state.finished) {
      return (
        <section className="ds-card-review" aria-label="知识卡片复习">
          <h2 className="ds-card-review-title">本次复习完成</h2>
          <p className="ds-card-review-summary-text">
            记住了 {state.remembered} 张，没记住 {state.forgot} 张。
          </p>
          {state.forgot > 0 ? (
            <p className="ds-settings-hint">
              没记住的卡片会继续保留在待复习中，可以稍后再次复习。
            </p>
          ) : null}
          <div className="ds-card-review-actions">
            <button
              type="button"
              className="ds-button"
              onClick={exitReview}
              disabled={busy}
            >
              返回列表
            </button>
            {dueCount > 0 ? (
              <button
                type="button"
                className="ds-button ds-button-primary"
                onClick={startDueReview}
                disabled={busy}
              >
                继续复习待复习（{dueCount}）
              </button>
            ) : null}
          </div>
        </section>
      );
    }
    const current = state.queue[state.index];
    if (!current) return null;
    const pageUrl = current.source.page
      ? safeHttpUrl(current.source.page.url)
      : null;
    return (
      <section className="ds-card-review" aria-label="知识卡片复习">
        <div className="ds-card-review-progress">
          第 {state.index + 1} / {state.queue.length} 张 · 已记住{' '}
          {state.remembered} · 没记住 {state.forgot}
        </div>
        <div className="ds-card-review-source">
          <span className="ds-card-badge">
            {current.source.kind === 'selection' ? '选中内容' : '对话回复'}
          </span>
          {current.source.page?.title || current.source.conversationTitle ? (
            <span>
              {current.source.page?.title ??
                current.source.conversationTitle}
            </span>
          ) : null}
        </div>
        <h2 className="ds-card-review-title">{current.title}</h2>
        <div className="ds-card-review-block">
          <strong>自测问题</strong>
          <p>{current.question}</p>
        </div>
        {!state.revealed ? (
          <div className="ds-card-review-actions">
            <button
              type="button"
              className="ds-button ds-button-primary"
              onClick={revealReview}
              disabled={busy}
            >
              显示答案
            </button>
          </div>
        ) : (
          <>
            <div className="ds-card-review-block">
              <strong>参考答案</strong>
              <p>{current.answer}</p>
            </div>
            <div className="ds-card-review-block">
              <strong>核心总结</strong>
              <p>{current.summary}</p>
            </div>
            <ol className="ds-card-points">
              {current.points.map((point, index) => (
                <li key={index}>{point}</li>
              ))}
            </ol>
            <details className="ds-card-details">
              <summary>来源片段</summary>
              <blockquote className="ds-card-source-text">
                {current.source.text}
              </blockquote>
              {pageUrl && current.source.page ? (
                <div className="ds-card-source-meta">
                  <a
                    href={pageUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {current.source.page.title || '打开来源页面'}
                  </a>
                </div>
              ) : null}
            </details>
            <div className="ds-card-review-actions">
              <button
                type="button"
                className="ds-button"
                onClick={() => void answerReview(false)}
                disabled={busy}
              >
                没记住
              </button>
              <button
                type="button"
                className="ds-button ds-button-primary"
                onClick={() => void answerReview(true)}
                disabled={busy}
              >
                {busy ? '保存中…' : '记住了'}
              </button>
            </div>
          </>
        )}
      </section>
    );
  };

  const renderEditForm = (card: KnowledgeCard) => (
    <div className="ds-card-edit">
      <label className="ds-card-edit-field">
        <span>标题</span>
        <input
          className="ds-input"
          value={editDraft.title}
          maxLength={MAX_CARD_TITLE_CHARS}
          onChange={(event) =>
            setEditDraft((current) => ({
              ...current,
              title: event.target.value,
            }))
          }
        />
      </label>
      <label className="ds-card-edit-field">
        <span>一句话总结</span>
        <textarea
          className="ds-textarea"
          rows={2}
          maxLength={MAX_CARD_SUMMARY_CHARS}
          value={editDraft.summary}
          onChange={(event) =>
            setEditDraft((current) => ({
              ...current,
              summary: event.target.value,
            }))
          }
        />
      </label>
      <label className="ds-card-edit-field">
        <span>
          核心要点（每行一条，最多 {MAX_CARD_POINTS} 条，每条最多{' '}
          {MAX_CARD_POINT_CHARS} 字）
        </span>
        <textarea
          className="ds-textarea"
          rows={4}
          value={editDraft.pointsText}
          onChange={(event) =>
            setEditDraft((current) => ({
              ...current,
              pointsText: event.target.value,
            }))
          }
        />
      </label>
      <label className="ds-card-edit-field">
        <span>自测问题</span>
        <textarea
          className="ds-textarea"
          rows={2}
          maxLength={MAX_CARD_QUESTION_CHARS}
          value={editDraft.question}
          onChange={(event) =>
            setEditDraft((current) => ({
              ...current,
              question: event.target.value,
            }))
          }
        />
      </label>
      <label className="ds-card-edit-field">
        <span>参考答案</span>
        <textarea
          className="ds-textarea"
          rows={3}
          maxLength={MAX_CARD_ANSWER_CHARS}
          value={editDraft.answer}
          onChange={(event) =>
            setEditDraft((current) => ({
              ...current,
              answer: event.target.value,
            }))
          }
        />
      </label>
      <div className="ds-card-edit-actions">
        <button
          type="button"
          className="ds-button"
          onClick={cancelEdit}
          disabled={busy}
        >
          取消
        </button>
        <button
          type="button"
          className="ds-button ds-button-primary"
          onClick={() => void saveEdit()}
          disabled={busy || !editDraft.title.trim() || !editDraft.summary.trim()}
        >
          {busy ? '保存中…' : '保存修改'}
        </button>
      </div>
      <p className="ds-settings-hint">
        卡片来源：{card.source.kind === 'selection' ? '选中内容' : '对话回复'}
      </p>
    </div>
  );

  return (
    <div className="ds-options-page ds-excerpts-page ds-cards-page">
      <div className="ds-options-card ds-excerpts-card">
        <header className="ds-excerpts-head">
          <div>
            <h1>知识卡片</h1>
            <p>
              共 {cards.length} 张卡片
              {dueCount > 0 ? `，${dueCount} 张待复习` : ''}
              {filtered.length !== cards.length
                ? `，当前筛选显示 ${filtered.length} 张`
                : ''}
            </p>
          </div>
          <div className="ds-cards-head-actions">
            {review ? (
              <button
                type="button"
                className="ds-button"
                disabled={busy}
                onClick={exitReview}
              >
                退出复习
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="ds-button ds-button-primary"
                  disabled={loading || busy || dueCount === 0}
                  title={
                    dueCount > 0
                      ? `开始复习 ${dueCount} 张待复习卡片`
                      : '今天没有待复习的卡片'
                  }
                  onClick={startDueReview}
                >
                  开始复习（{dueCount}）
                </button>
                <button
                  type="button"
                  className="ds-button"
                  disabled={filtered.length === 0}
                  title="按当前筛选结果导出 Markdown"
                  onClick={handleExport}
                >
                  导出 Markdown（{filtered.length}）
                </button>
              </>
            )}
          </div>
        </header>

        {feedback ? (
          <div
            className={`ds-feedback ${feedback.kind === 'error' ? 'is-error' : 'is-ok'}`}
            role="status"
          >
            {feedback.text}
          </div>
        ) : null}

        {review ? (
          renderReview(review)
        ) : (
          <>
            <section
              className="ds-excerpts-controls"
              aria-label="筛选知识卡片"
            >
              <input
                className="ds-input"
                value={query}
                placeholder="搜索卡片标题、摘要、要点、自测问答或来源"
                aria-label="搜索知识卡片"
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="ds-excerpts-filter-row">
                <label className="ds-excerpts-filter">
                  <span>来源</span>
                  <select
                    className="ds-input"
                    value={sourceFilter}
                    onChange={(event) =>
                      setSourceFilter(
                        event.target.value as CardSourceFilter
                      )
                    }
                  >
                    <option value="all">全部来源</option>
                    <option value="selection">选中内容</option>
                    <option value="conversation">对话回复</option>
                  </select>
                </label>
                <label className="ds-excerpts-filter">
                  <span>复习状态</span>
                  <select
                    className="ds-input"
                    value={statusFilter}
                    onChange={(event) =>
                      setStatusFilter(
                        event.target.value as CardStatusFilter
                      )
                    }
                  >
                    <option value="all">全部状态</option>
                    <option value="due">待复习</option>
                    <option value="scheduled">已排期</option>
                  </select>
                </label>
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
                    onChange={(event) =>
                      setPageFilter(event.target.value)
                    }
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
                  <span>排序</span>
                  <select
                    className="ds-input"
                    value={sortBy}
                    onChange={(event) =>
                      setSortBy(event.target.value as CardSortBy)
                    }
                  >
                    <option value="updated">最近更新</option>
                    <option value="due">复习时间</option>
                  </select>
                </label>
              </div>
            </section>

            {loading ? (
              <div className="ds-loading-inline">正在加载知识卡片…</div>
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
            ) : cards.length === 0 ? (
              <div className="ds-excerpts-empty">
                <p>还没有知识卡片。</p>
                <p className="ds-settings-hint">
                  在网页中选中文字后点击划词工具条的“卡片”，或在侧边栏助手回复下方点击“生成卡片”，即可用
                  AI 提炼成可用于回看和自测的知识卡片。
                </p>
              </div>
            ) : filtered.length === 0 ? (
              <div className="ds-excerpts-empty">
                <p>没有符合筛选条件的知识卡片。</p>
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
              <div className="ds-card-list">
                {filtered.map((card) => {
                  if (editingId === card.id) {
                    return (
                      <article
                        key={card.id}
                        className="ds-card-item is-editing"
                      >
                        {renderEditForm(card)}
                      </article>
                    );
                  }
                  const due = isCardDue(card);
                  const pageUrl = card.source.page
                    ? safeHttpUrl(card.source.page.url)
                    : null;
                  return (
                    <article key={card.id} className="ds-card-item">
                      <div className="ds-card-item-head">
                        <h2>{card.title}</h2>
                        <div className="ds-card-badges">
                          <span
                            className={`ds-card-badge ${
                              due ? 'is-due' : 'is-scheduled'
                            }`}
                          >
                            {due ? '待复习' : '已排期'}
                          </span>
                          <span className="ds-card-badge">
                            {card.source.kind === 'selection'
                              ? '选中内容'
                              : '对话回复'}
                          </span>
                        </div>
                      </div>
                      <p className="ds-card-summary">{card.summary}</p>
                      <ol className="ds-card-points">
                        {card.points.map((point, index) => (
                          <li key={index}>{point}</li>
                        ))}
                      </ol>
                      <details className="ds-card-details">
                        <summary>自测问答</summary>
                        <div className="ds-card-qa">
                          <div>
                            <strong>问题</strong>
                            <p>{card.question}</p>
                          </div>
                          <div>
                            <strong>参考答案</strong>
                            <p>{card.answer}</p>
                          </div>
                        </div>
                      </details>
                      <details className="ds-card-details">
                        <summary>来源片段</summary>
                        <blockquote className="ds-card-source-text">
                          {card.source.text}
                        </blockquote>
                        <div className="ds-card-source-meta">
                          {pageUrl && card.source.page ? (
                            <a
                              href={pageUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {card.source.page.title || '打开来源页面'}
                            </a>
                          ) : null}
                          {card.source.conversationTitle ? (
                            <span>
                              来自对话「{card.source.conversationTitle}」
                            </span>
                          ) : null}
                        </div>
                      </details>
                      <div className="ds-card-item-meta">
                        <span>更新于 {formatDateTime(card.updatedAt)}</span>
                        <span>
                          {due
                            ? '现在可复习'
                            : `下次复习：${formatDateTime(card.review.dueAt)}`}
                        </span>
                        {card.review.reviewCount > 0 ? (
                          <span>
                            已复习 {card.review.reviewCount} 次 · 记住{' '}
                            {card.review.rememberedCount} 次
                          </span>
                        ) : null}
                        <div className="ds-card-item-actions">
                          <button
                            type="button"
                            className="ds-button ds-button-small"
                            disabled={busy}
                            onClick={() => startReview([card])}
                          >
                            自测
                          </button>
                          <button
                            type="button"
                            className="ds-button ds-button-small"
                            disabled={busy}
                            onClick={() => void handleCopy(card)}
                          >
                            复制
                          </button>
                          <button
                            type="button"
                            className="ds-button ds-button-small"
                            disabled={busy}
                            onClick={() => startEdit(card)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="ds-button ds-button-small ds-button-danger"
                            disabled={busy}
                            onClick={() => void handleDelete(card)}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
