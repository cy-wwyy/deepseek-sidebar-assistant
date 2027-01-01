import { useEffect, useRef, useState } from 'react';
import { SETTINGS_KEY } from '../core/settings';
import * as rpc from '../core/rpc';
import { UI_SETTINGS_KEY } from '../core/uiSettings';
import { useSidebarStore } from '../ui/store';
import { Composer } from './Composer';
import {
  IconClose,
  IconMaximize,
  IconMinimize,
  IconPanelLeft,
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
  const clearPageContext = useSidebarStore((state) => state.clearPageContext);
  const takePending = useSidebarStore((state) => state.takePending);
  const [siderOpen, setSiderOpen] = useState(false);
  const setupOpened = useRef(false);

  useEffect(() => {
    // 只有原生侧边栏消费 background 暂存的待处理划词；浮窗使用本地 pending。
    void init({ consumePending: surface === 'sidepanel' });
  }, [init, surface]);

  useEffect(() => {
    const onMessage = (message: { type?: string }) => {
      if (message?.type === 'settings:changed') {
        void refreshSettings();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [refreshSettings]);

  useEffect(() => {
    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (!changes[UI_SETTINGS_KEY] && !changes[SETTINGS_KEY]) return;
      void refreshSettings();
    };
    chrome.storage.onChanged.addListener(onStorageChanged);
    return () => chrome.storage.onChanged.removeListener(onStorageChanged);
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

  useEffect(() => {
    if (surface !== 'sidepanel') return;
    if (!chrome.tabs?.onActivated || !chrome.tabs?.onUpdated) return;
    const onActivated = () => clearPageContext();
    const onUpdated = (
      _tabId: number,
      changeInfo: chrome.tabs.OnUpdatedInfo,
      tab: chrome.tabs.Tab
    ) => {
      if (tab.active && (changeInfo.status === 'complete' || changeInfo.url)) {
        clearPageContext();
      }
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [clearPageContext, surface]);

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
            <MessageList
              key={active?.id ?? 'empty'}
              messages={active?.messages ?? []}
              streaming={streaming}
            />
            <div className="ds-input-container">
              <Composer />
            </div>
          </div>
        </div>
      </main>
      <Toast />
    </div>
  );
}
