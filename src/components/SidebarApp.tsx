import { useEffect, useMemo, useRef, useState } from 'react';
import { searchMessages } from '../core/messageSearch';
import { SETTINGS_KEY } from '../core/settings';
import * as rpc from '../core/rpc';
import { UI_SETTINGS_KEY } from '../core/uiSettings';
import { useSidebarStore } from '../ui/store';
import { Composer } from './Composer';
import { FollowUpSuggestions } from './FollowUpSuggestions';
import {
  IconBookmark,
  IconCards,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconMaximize,
  IconMinimize,
  IconPanelLeft,
  IconSearch,
  IconSettings,
} from './icons';
import { MessageList } from './MessageList';
import { Sider } from './Sider';
import { Toast } from './Toast';

export function SidebarApp({
  surface = 'sidepanel',
  onClose,
  maximized = false,
  onToggleMaximize,
}: {
  surface?: 'sidepanel' | 'floating';
  onClose?: () => void;
  maximized?: boolean;
  onToggleMaximize?: () => void;
}) {
  const ready = useSidebarStore((state) => state.ready);
  const init = useSidebarStore((state) => state.init);
  const active = useSidebarStore((state) => state.active);
  const streaming = useSidebarStore((state) => state.streaming);
  const settings = useSidebarStore((state) => state.settings);
  const refreshSettings = useSidebarStore((state) => state.refreshSettings);
  const showToast = useSidebarStore((state) => state.showToast);
  const takePending = useSidebarStore((state) => state.takePending);
  const [siderOpen, setSiderOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const setupOpened = useRef(false);
  const searchMatches = useMemo(
    () => searchMessages(active?.messages ?? [], searchQuery),
    [active?.messages, searchQuery]
  );
  const activeSearchMatch =
    searchMatches.length > 0
      ? searchMatches[Math.min(searchIndex, searchMatches.length - 1)]
      : undefined;
  const highlightedMessageId = searchOpen
    ? activeSearchMatch?.messageId
    : undefined;

  useEffect(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchIndex(0);
  }, [active?.id]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const moveSearchMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    setSearchIndex((current) => {
      const safe = Math.min(current, searchMatches.length - 1);
      return (safe + delta + searchMatches.length) % searchMatches.length;
    });
  };

  useEffect(() => {
    // 只有原生侧边栏消费 background 暂存的待处理划词；浮窗使用本地 pending。
    void init({ consumePending: surface === 'sidepanel' });
  }, [init, surface]);

  useEffect(() => {
    // 扩展页面（侧边栏）可以直接监听 storage；浮窗运行在 content script 中，
    // 无法读取 storage.local，改由 background 广播公开设置变更。
    const isExtensionPage =
      typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (!changes[UI_SETTINGS_KEY] && !changes[SETTINGS_KEY]) return;
      void refreshSettings();
    };
    if (isExtensionPage) {
      chrome.storage.onChanged.addListener(onStorageChanged);
    }
    const onMessage = (message: { type?: string }) => {
      if (message?.type === 'settings:status-changed') {
        void refreshSettings();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      if (isExtensionPage) {
        chrome.storage.onChanged.removeListener(onStorageChanged);
      }
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [refreshSettings]);

  useEffect(() => {
    if (!ready || !settings || settings.configured || setupOpened.current) return;
    setupOpened.current = true;
    void rpc.openOptionsPage().catch(() => undefined);
    showToast('请先在设置页配置 DeepSeek API Key');
  }, [ready, settings, showToast]);

  useEffect(() => {
    if (surface !== 'sidepanel') return;
    if (!settings || settings.displayMode === 'sidepanel') return;
    window.close();
  }, [surface, settings?.displayMode]);

  useEffect(() => {
    if (surface !== 'sidepanel') return;
    const onMessage = (message: { type?: string }) => {
      if (message?.type === 'pending:available') {
        void takePending();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [takePending, surface]);

  if (!ready) {
    return (
      <div className="ds-frame">
        <div className="ds-loading">正在加载…</div>
      </div>
    );
  }

  return (
    <div className="ds-frame">
      {siderOpen ? <Sider onClose={() => setSiderOpen(false)} /> : null}
      <main className="ds-main">
        <header className="ds-header">
          <button
            type="button"
            className="ds-icon-button"
            title="打开边栏"
            aria-label="打开边栏"
            onClick={() => setSiderOpen(true)}
          >
            <IconPanelLeft size={14} />
          </button>
          <div className="ds-header-title" title={active?.title ?? ''}>
            {active?.title ?? ''}
          </div>
          <button
            type="button"
            className="ds-icon-button"
            title="在对话中搜索"
            aria-label="在对话中搜索"
            onClick={() => {
              setSearchOpen((open) => {
                if (open) {
                  setSearchQuery('');
                  setSearchIndex(0);
                }
                return !open;
              });
            }}
          >
            <IconSearch size={14} />
          </button>
          <button
            type="button"
            className="ds-icon-button"
            title="摘录与笔记"
            aria-label="摘录与笔记"
            onClick={() => {
              void rpc.openExcerptsPage().catch(() => undefined);
            }}
          >
            <IconBookmark size={14} />
          </button>
          <button
            type="button"
            className="ds-icon-button"
            title="知识卡片"
            aria-label="知识卡片"
            onClick={() => {
              void rpc.openCardsPage().catch(() => undefined);
            }}
          >
            <IconCards size={14} />
          </button>
          <button
            type="button"
            className="ds-icon-button"
            title="设置"
            aria-label="设置"
            onClick={() => {
              void rpc.openOptionsPage().catch(() => undefined);
            }}
          >
            <IconSettings size={14} />
          </button>
          {onToggleMaximize ? (
            <button
              type="button"
              className="ds-icon-button"
              title={maximized ? '恢复浮窗' : '最大化到侧边栏'}
              aria-label={maximized ? '恢复浮窗' : '最大化到侧边栏'}
              onClick={onToggleMaximize}
            >
              {maximized ? <IconMinimize size={14} /> : <IconMaximize size={14} />}
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              className="ds-icon-button"
              title="关闭"
              aria-label="关闭"
              onClick={onClose}
            >
              <IconClose size={14} />
            </button>
          ) : null}
        </header>

        <div className="ds-content">
          <div className="ds-view">
            {searchOpen ? (
              <div className="ds-message-search" role="search">
                <span className="ds-message-search-icon" aria-hidden="true">
                  <IconSearch size={13} />
                </span>
                <input
                  ref={searchInputRef}
                  className="ds-message-search-input"
                  value={searchQuery}
                  placeholder="在当前对话中搜索"
                  aria-label="在当前对话中搜索"
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setSearchIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      moveSearchMatch(event.shiftKey ? -1 : 1);
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      setSearchOpen(false);
                      setSearchQuery('');
                      setSearchIndex(0);
                    }
                  }}
                />
                <span className="ds-message-search-count" aria-live="polite">
                  {searchQuery.trim()
                    ? searchMatches.length > 0
                      ? `${Math.min(searchIndex, searchMatches.length - 1) + 1}/${searchMatches.length}`
                      : '无匹配'
                    : ''}
                </span>
                <button
                  type="button"
                  className="ds-message-search-nav"
                  title="上一条匹配"
                  aria-label="上一条匹配"
                  disabled={searchMatches.length === 0}
                  onClick={() => moveSearchMatch(-1)}
                >
                  <IconChevronUp size={13} />
                </button>
                <button
                  type="button"
                  className="ds-message-search-nav"
                  title="下一条匹配"
                  aria-label="下一条匹配"
                  disabled={searchMatches.length === 0}
                  onClick={() => moveSearchMatch(1)}
                >
                  <IconChevronDown size={13} />
                </button>
                <button
                  type="button"
                  className="ds-message-search-nav"
                  title="关闭搜索"
                  aria-label="关闭搜索"
                  onClick={() => {
                    setSearchOpen(false);
                    setSearchQuery('');
                    setSearchIndex(0);
                  }}
                >
                  <IconClose size={13} />
                </button>
              </div>
            ) : null}
            <MessageList
              key={active?.id ?? 'empty'}
              messages={active?.messages ?? []}
              streaming={streaming}
              highlightedMessageId={highlightedMessageId}
            />
            <div className="ds-input-container">
              <FollowUpSuggestions />
              <Composer />
            </div>
          </div>
        </div>
      </main>
      <Toast />
    </div>
  );
}
