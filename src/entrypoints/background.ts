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
import {
  notifyPageAccessChange,
  permissionsAffectPageAccess,
  syncPageContentScript,
} from '../core/pageAccess';
import type { PendingSelection, PendingSelectionAction } from '../core/types';
import { getUiSettings, UI_SETTINGS_KEY } from '../core/uiSettings';

async function syncPageAccess(
  options: { injectOpenTabs?: boolean } = {}
): Promise<void> {
  const result = await syncPageContentScript(options);
  // 已注入脚本的页面不会因权限撤销自动卸载，需要通知它们启用/停用扩展 UI。
  await notifyPageAccessChange(result.granted).catch(() => undefined);
}

export default defineBackground(() => {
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
    if (!changes[UI_SETTINGS_KEY]) return;
    const next = changes[UI_SETTINGS_KEY].newValue as
      | { displayMode?: 'sidepanel' | 'floating' }
      | undefined;
    if (next?.displayMode === 'sidepanel' || next?.displayMode === 'floating') {
      void applyDisplayMode(next.displayMode);
    }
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
    if (message?.type === 'screenshot:ensure-permission') {
      // 必须在用户手势链中同步调用，不能先 await 再申请。
      chrome.permissions.request({ origins: ['<all_urls>'] }, (granted) => {
        const error = chrome.runtime.lastError;
        if (error) {
          sendResponse({ ok: false, error: error.message });
          return;
        }
        sendResponse({ ok: true, data: { granted } });
      });
      return true;
    }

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
          text: typeof message.text === 'string' ? message.text : '',
          page: {
            title: typeof page.title === 'string' ? page.title : tab.title ?? '',
            url: typeof page.url === 'string' ? page.url : tab.url ?? '',
          },
          createdAt: Date.now(),
        };
        void storePendingSelection(pending).catch(() => undefined);
        sendResponse({ ok: true });
        return false;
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
