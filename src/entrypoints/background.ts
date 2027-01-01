import { attachChatPort } from '../background/chat';
import {
  applyDisplayMode,
  getCachedDisplayMode,
  toggleInPageWindowInTab,
} from '../background/displayMode';
import { errorText } from '../background/errors';
import { storePendingSelection } from '../background/pending';
import { handleRpc } from '../background/rpc';
import { attachTranslatePort } from '../background/translation';
import { createId } from '../core/id';
import { MAX_SELECTION_TEXT_CHARS } from '../core/page';
import {
  notifyPageAccessChange,
  permissionsAffectPageAccess,
  syncPageContentScript,
} from '../core/pageAccess';
import { SETTINGS_KEY } from '../core/settings';
import type { PendingSelection, PendingSelectionAction } from '../core/types';
import { getUiSettings, UI_SETTINGS_KEY } from '../core/uiSettings';
import { sendMessageToHttpTabs } from '../background/broadcast';

async function syncPageAccess(
  options: { injectOpenTabs?: boolean } = {}
): Promise<void> {
  const result = await syncPageContentScript(options);
  // 已注入脚本的页面不会因权限撤销自动卸载，需要通知它们启用/停用扩展 UI。
  await notifyPageAccessChange(result.granted).catch(() => undefined);
}

export default defineBackground(() => {
  // API Key 保存在 storage.local 中；限制只有扩展页面与后台可访问，
  // content script 需要设置/浮窗状态时统一通过 RPC 获取。
  try {
    const storageLocal = chrome.storage.local as typeof chrome.storage.local & {
      setAccessLevel?: (options: {
        accessLevel: 'TRUSTED_CONTEXTS';
      }) => Promise<void>;
    };
    if (typeof storageLocal.setAccessLevel === 'function') {
      void storageLocal
        .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
        .catch((error) => {
          console.warn('Failed to restrict storage.local access', error);
        });
    }
  } catch (error) {
    console.warn('Failed to restrict storage.local access', error);
  }

  void syncPageAccess().catch((error) => {
    console.warn('Failed to sync page content script', error);
  });

  chrome.runtime.onInstalled.addListener(() => {
    void syncPageAccess().catch(() => undefined);
  });
  chrome.runtime.onStartup.addListener(() => {
    void syncPageAccess().catch(() => undefined);
  });
  chrome.permissions.onAdded.addListener((permissions) => {
    if (permissionsAffectPageAccess(permissions)) {
      // 授权页面访问或截图权限（<all_urls>）后，注册脚本并尝试立即注入已打开的页面。
      void syncPageAccess({ injectOpenTabs: true }).catch(() => undefined);
    }
  });
  chrome.permissions.onRemoved.addListener((permissions) => {
    if (permissionsAffectPageAccess(permissions)) {
      void syncPageAccess().catch(() => undefined);
    }
  });

  void getUiSettings().then((ui) => {
    void applyDisplayMode(ui.displayMode);
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const uiChange = changes[UI_SETTINGS_KEY];
    if (changes[SETTINGS_KEY] || uiChange) {
      // content script 无法直接监听 storage，由后台通知浮窗等页面刷新公开设置。
      void sendMessageToHttpTabs({ type: 'settings:status-changed' });
    }
    if (!uiChange) return;
    const next = uiChange.newValue as
      | { displayMode?: 'sidepanel' | 'floating' }
      | undefined;
    if (next?.displayMode === 'sidepanel' || next?.displayMode === 'floating') {
      void applyDisplayMode(next.displayMode);
    }
    void getUiSettings()
      .then((ui) =>
        sendMessageToHttpTabs({ type: 'ui:settings-changed', settings: ui })
      )
      .catch(() => undefined);
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.windowId === undefined) {
      return;
    }
    if (getCachedDisplayMode() !== 'sidepanel' && tab.id !== undefined) {
      void toggleInPageWindowInTab(tab.id);
      return;
    }
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
      console.error('Failed to open side panel', error);
    });
  });

  chrome.commands.onCommand.addListener((command) => {
    if (command !== 'toggle-floating-window') return;
    chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (!tab?.id) return;
        if (getCachedDisplayMode() !== 'sidepanel') {
          await toggleInPageWindowInTab(tab.id);
          return;
        }
        if (tab.windowId !== undefined) {
          chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
            console.error('Failed to open side panel from shortcut', error);
          });
        }
      })
      .catch((error) => console.error('Failed to resolve active tab', error));
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.tab) {
      // 划词按钮点击：必须先同步调用 sidePanel.open，之后才能处理其他异步操作。
      if (message?.type === 'selection:action') {
        const tab = sender.tab;
        const tabId = tab.id;
        const windowId = tab.windowId;
        if (tabId === undefined || windowId === undefined) {
          sendResponse({ ok: false, error: '无法获取当前标签页' });
          return false;
        }
        const rawAction = typeof message.action === 'string' ? message.action : '';
        const action: PendingSelectionAction | null =
          rawAction === 'explain' || rawAction === 'quote' ? rawAction : null;
        if (!action) {
          sendResponse({ ok: false, error: '未知的划词动作' });
          return false;
        }
        const text = typeof message.text === 'string' ? message.text : '';
        if (!text.trim()) {
          sendResponse({ ok: false, error: '没有可用的选中文字' });
          return false;
        }
        if (text.length > MAX_SELECTION_TEXT_CHARS) {
          sendResponse({
            ok: false,
            error: `选中的文字过长（最多 ${MAX_SELECTION_TEXT_CHARS} 字），请分段后重试`,
          });
          return false;
        }

        chrome.sidePanel.open({ windowId }).catch((error) => {
          console.error('Failed to open side panel from selection', error);
        });

        const page =
          message.page && typeof message.page === 'object'
            ? (message.page as { title?: unknown; url?: unknown })
            : {};
        const pending: PendingSelection = {
          id: createId('pending'),
          action,
          text,
          page: {
            title: typeof page.title === 'string' ? page.title : tab.title ?? '',
            url: typeof page.url === 'string' ? page.url : tab.url ?? '',
          },
          createdAt: Date.now(),
        };
        void storePendingSelection(pending)
          .then(() => sendResponse({ ok: true }))
          .catch((error: unknown) => {
            sendResponse({
              ok: false,
              error:
                error instanceof Error ? error.message : '保存划词请求失败',
            });
          });
        return true;
      }
      // 其余消息（例如浮窗 UI 的 RPC）继续交给下面的统一处理器；API Key
      // 仍然只在 background 内读取，content script 只拿到公开的设置状态。
    }

    void (async () => {
      try {
        const data = await handleRpc(
          (message ?? {}) as Record<string, unknown>,
          sender
        );
        sendResponse({ ok: true, data });
      } catch (error) {
        sendResponse({ ok: false, error: errorText(error) });
      }
    })();
    return true;
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'translate') {
      attachTranslatePort(port);
      return;
    }

    if (port.name !== 'chat') {
      return;
    }
    attachChatPort(port);
  });
});
