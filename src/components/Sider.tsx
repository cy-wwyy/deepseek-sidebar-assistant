import { useEffect, useMemo, useRef, useState } from 'react';
import * as rpc from '../core/rpc';
import type {
  ConversationSearchResult,
  ConversationSummary,
} from '../core/types';
import { safeHostname } from '../lib/url';
import { useSidebarStore } from '../ui/store';
import {
  IconClose,
  IconEdit,
  IconGlobe,
  IconPanelLeft,
  IconPin,
  IconPlus,
  IconSettings,
  IconTrash,
} from './icons';

const PICKER_FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function groupConversations(conversations: ConversationSummary[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const day = 24 * 60 * 60 * 1000;
  const pinned = conversations.filter((item) => item.pinned);
  const unpinned = conversations.filter((item) => !item.pinned);
  const groups: { label: string; items: ConversationSummary[] }[] = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '7 天内', items: [] },
    { label: '30 天内', items: [] },
    { label: '更早', items: [] },
  ];

  for (const conversation of unpinned) {
    const time = conversation.updatedAt;
    if (time >= today) groups[0]!.items.push(conversation);
    else if (time >= today - day) groups[1]!.items.push(conversation);
    else if (time >= today - 7 * day) groups[2]!.items.push(conversation);
    else if (time >= today - 30 * day) groups[3]!.items.push(conversation);
    else groups[4]!.items.push(conversation);
  }

  const result: { label: string; items: ConversationSummary[] }[] = [];
  if (pinned.length > 0) {
    result.push({ label: '置顶', items: pinned });
  }
  for (const group of groups) {
    if (group.items.length > 0) result.push(group);
  }
  return result;
}

function pageHint(conversation: ConversationSummary): string | null {
  const pages = conversation.pages ?? [];
  if (pages.length === 0) return null;
  if (pages.length === 1) {
    const page = pages[0]!;
    return page.title || safeHostname(page.url) || page.url;
  }
  return `${pages.length} 个页面`;
}

export function Sider({ onClose }: { onClose: () => void }) {
  const conversations = useSidebarStore((state) => state.conversations);
  const activeId = useSidebarStore((state) => state.activeId);
  const streaming = useSidebarStore((state) => state.streaming);
  const newChat = useSidebarStore((state) => state.newChat);
  const selectConversation = useSidebarStore((state) => state.selectConversation);
  const deleteConversation = useSidebarStore((state) => state.deleteConversation);
  const renameConversation = useSidebarStore((state) => state.renameConversation);
  const setConversationPinned = useSidebarStore(
    (state) => state.setConversationPinned
  );
  const searchConversations = useSidebarStore(
    (state) => state.searchConversations
  );
  const openConversationPages = useSidebarStore(
    (state) => state.openConversationPages
  );
  const showToast = useSidebarStore((state) => state.showToast);
  const groups = useMemo(() => groupConversations(conversations), [conversations]);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ConversationSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const cancelEditRef = useRef(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerReturnFocusRef = useRef<HTMLElement | null>(null);
  const [pendingSelection, setPendingSelection] = useState<{
    conversation: ConversationSummary;
    selected: string[];
  } | null>(null);
  const pickerOpen = pendingSelection !== null;

  useEffect(() => {
    if (!pickerOpen) return;
    const dialog = pickerRef.current;
    if (!dialog) return;
    const previous =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    pickerReturnFocusRef.current = previous;
    const firstFocusable = dialog.querySelector<HTMLElement>(
      PICKER_FOCUSABLE_SELECTOR
    );
    (firstFocusable ?? dialog).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPendingSelection(null);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(PICKER_FOCUSABLE_SELECTOR)
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const target = pickerReturnFocusRef.current;
      pickerReturnFocusRef.current = null;
      if (target?.isConnected) {
        try {
          target.focus({ preventScroll: true });
        } catch {
          target.focus();
        }
      }
    };
  }, [pickerOpen]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchConversations(trimmed).then((list) => {
        if (cancelled) return;
        setResults(list);
        setSearching(false);
      });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, conversations, searchConversations]);

  const chooseConversation = (conversation: ConversationSummary) => {
    if (streaming) return;
    const pages = conversation.pages ?? [];
    if (pages.length === 0) {
      void selectConversation(conversation.id);
      onClose();
      return;
    }
    setPendingSelection({ conversation, selected: [] });
  };

  const confirmSelection = async (urls: string[]) => {
    const pending = pendingSelection;
    if (!pending) return;
    setPendingSelection(null);
    if (urls.length > 0) {
      await openConversationPages(urls);
    }
    await selectConversation(pending.conversation.id);
    onClose();
  };

  const startEdit = (conversation: ConversationSummary) => {
    cancelEditRef.current = false;
    setEditingId(conversation.id);
    setEditTitle(conversation.title);
  };

  const commitEdit = async (conversation: ConversationSummary) => {
    setEditingId(null);
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      return;
    }
    const title = editTitle.trim();
    if (!title) {
      showToast('标题不能为空');
      return;
    }
    if (title === conversation.title) return;
    const result = await renameConversation(conversation.id, title);
    if (!result.ok && result.error) {
      showToast(result.error);
    }
  };

  const renderConversationItem = (
    conversation: ConversationSummary,
    options: { snippet?: string } = {}
  ) => {
    const pages = conversation.pages ?? [];
    const hint = pageHint(conversation);
    const isEditing = editingId === conversation.id;
    return (
      <div
        key={conversation.id}
        className={`ds-session-item${
          conversation.id === activeId ? ' is-active' : ''
        }${conversation.pinned ? ' is-pinned' : ''}`}
      >
        {isEditing ? (
          <input
            className="ds-session-edit-input"
            value={editTitle}
            autoFocus
            maxLength={120}
            aria-label="重命名对话"
            onChange={(event) => setEditTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                cancelEditRef.current = true;
                event.currentTarget.blur();
              }
            }}
            onBlur={() => {
              void commitEdit(conversation);
            }}
          />
        ) : (
          <button
            type="button"
            className="ds-session-main"
            title={conversation.title}
            disabled={streaming}
            onClick={() => chooseConversation(conversation)}
          >
            <span className="ds-session-title">{conversation.title || '新对话'}</span>
            {options.snippet ? (
              <span className="ds-session-snippet">{options.snippet}</span>
            ) : null}
            {hint ? (
              <span
                className="ds-session-pages"
                title={pages.map((page) => page.url).join('\n')}
              >
                <IconGlobe size={10} />
                <span>{hint}</span>
              </span>
            ) : null}
          </button>
        )}
        {!isEditing ? (
          <div className="ds-session-actions">
            <button
              type="button"
              className={`ds-session-action ds-session-pin${
                conversation.pinned ? ' is-active' : ''
              }`}
              title={conversation.pinned ? '取消置顶' : '置顶'}
              aria-label={conversation.pinned ? '取消置顶' : '置顶'}
              aria-pressed={Boolean(conversation.pinned)}
              disabled={streaming}
              onClick={(event) => {
                event.stopPropagation();
                void setConversationPinned(
                  conversation.id,
                  !conversation.pinned
                );
              }}
            >
              <IconPin size={12} />
            </button>
            <button
              type="button"
              className="ds-session-action"
              title="重命名"
              aria-label="重命名对话"
              disabled={streaming}
              onClick={(event) => {
                event.stopPropagation();
                startEdit(conversation);
              }}
            >
              <IconEdit size={12} />
            </button>
            <button
              type="button"
              className="ds-session-action ds-session-delete"
              title="删除对话"
              aria-label="删除对话"
              disabled={streaming}
              onClick={(event) => {
                event.stopPropagation();
                if (window.confirm('永久删除该对话？删除后不可恢复。')) {
                  void deleteConversation(conversation.id);
                }
              }}
            >
              <IconTrash size={12} />
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  const pickerPages = pendingSelection?.conversation.pages ?? [];
  const selectedUrls = pendingSelection?.selected ?? [];
  const allSelected =
    pickerPages.length > 0 && selectedUrls.length === pickerPages.length;

  const togglePage = (url: string) => {
    setPendingSelection((current) => {
      if (!current) return current;
      return {
        ...current,
        selected: current.selected.includes(url)
          ? current.selected.filter((item) => item !== url)
          : [...current.selected, url],
      };
    });
  };

  const toggleAllPages = () => {
    setPendingSelection((current) => {
      if (!current) return current;
      const pages = current.conversation.pages ?? [];
      return {
        ...current,
        selected:
          current.selected.length === pages.length
            ? []
            : pages.map((page) => page.url),
      };
    });
  };

  return (
    <>
      <div className="ds-sider-mask" onClick={onClose} />
      <aside className="ds-sider" aria-label="对话历史">
        <div className="ds-sider-top">
          <div className="ds-app-name">DeepSeek 侧边栏</div>
          <button
            type="button"
            className="ds-icon-button"
            title="收起边栏"
            aria-label="收起边栏"
            onClick={onClose}
          >
            <IconPanelLeft size={14} />
          </button>
        </div>

        <div className="ds-sider-search">
          <input
            className="ds-sider-search-input"
            type="search"
            value={query}
            placeholder="搜索对话…"
            aria-label="搜索历史对话"
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              // 查询变化时立即清空旧结果，避免防抖窗口内展示上一次查询的结果。
              setResults(null);
              setSearching(next.trim().length > 0);
            }}
          />
        </div>

        <button
          type="button"
          className="ds-new-chat"
          disabled={streaming}
          onClick={() => {
            newChat();
            onClose();
          }}
        >
          <IconPlus size={13} />
          <span>开启新对话</span>
        </button>

        <div className="ds-sider-list">
          {query.trim() ? (
            <>
              {searching && results === null ? (
                <div className="ds-sider-empty">搜索中…</div>
              ) : null}
              {results && results.length === 0 ? (
                <div className="ds-sider-empty">没有找到匹配的对话</div>
              ) : null}
              {results?.map((result) =>
                renderConversationItem(result, { snippet: result.snippet })
              )}
            </>
          ) : groups.length === 0 ? (
            <div className="ds-sider-empty">还没有对话</div>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="ds-sider-section">
                <div className="ds-sider-section-title">{group.label}</div>
                {group.items.map((conversation) =>
                  renderConversationItem(conversation)
                )}
              </div>
            ))
          )}
        </div>

        <div className="ds-sider-bottom">
          <button
            type="button"
            className="ds-settings-entry"
            onClick={() => {
              void rpc.openOptionsPage().catch(() => undefined);
              onClose();
            }}
          >
            <IconSettings size={13} />
            <span>设置</span>
          </button>
        </div>
      </aside>

      {pendingSelection ? (
        <div
          className="ds-page-picker-mask"
          onClick={() => setPendingSelection(null)}
        >
          <div
            ref={pickerRef}
            className="ds-page-picker"
            role="dialog"
            aria-modal="true"
            aria-label="选择要打开的关联页面"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="ds-page-picker-head">
              <div className="ds-page-picker-heading">
                <div className="ds-page-picker-title">打开历史会话</div>
                <div
                  className="ds-page-picker-subtitle"
                  title={pendingSelection.conversation.title}
                >
                  {pendingSelection.conversation.title}
                </div>
              </div>
              <button
                type="button"
                className="ds-icon-button"
                title="取消"
                aria-label="取消"
                onClick={() => setPendingSelection(null)}
              >
                <IconClose size={13} />
              </button>
            </div>
            <div className="ds-page-picker-hint">
              选择要同时在新标签页打开的关联页面（{pickerPages.length}）
            </div>
            {pickerPages.length > 1 ? (
              <label className="ds-page-picker-all">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAllPages}
                />
                <span>全选</span>
              </label>
            ) : null}
            <div className="ds-page-picker-list">
              {pickerPages.map((page) => {
                const checked = selectedUrls.includes(page.url);
                const host = safeHostname(page.url) || page.url;
                const single = pickerPages.length === 1;
                return (
                  <label
                    key={page.url}
                    className={`ds-page-picker-item${single ? ' is-single' : ''}`}
                  >
                    {single ? null : (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePage(page.url)}
                      />
                    )}
                    <span className="ds-page-picker-text">
                      <span className="ds-page-picker-page-title">
                        {page.title || host}
                      </span>
                      <span className="ds-page-picker-page-host" title={page.url}>
                        {host}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="ds-page-picker-actions">
              <button
                type="button"
                className="ds-button"
                disabled={streaming}
                onClick={() => void confirmSelection([])}
              >
                仅进入会话
              </button>
              {pickerPages.length === 1 ? (
                <button
                  type="button"
                  className="ds-button ds-button-primary"
                  disabled={streaming}
                  onClick={() =>
                    void confirmSelection([pickerPages[0]!.url])
                  }
                >
                  打开页面并进入
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="ds-button ds-button-primary"
                    disabled={streaming || selectedUrls.length === 0}
                    onClick={() => void confirmSelection(selectedUrls)}
                  >
                    打开所选并进入
                  </button>
                  <button
                    type="button"
                    className="ds-button"
                    disabled={streaming}
                    onClick={() =>
                      void confirmSelection(pickerPages.map((page) => page.url))
                    }
                  >
                    全部打开并进入
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
