import type { DisplayMode } from '../core/types';

let cachedDisplayMode: DisplayMode = 'sidepanel';

export function getCachedDisplayMode(): DisplayMode {
  return cachedDisplayMode;
}

export async function applyDisplayMode(mode: DisplayMode): Promise<void> {
  cachedDisplayMode = mode;
  try {
    if (mode !== 'sidepanel') {
      // 浮窗模式下关闭原生侧边栏入口，避免两种形态同时出现。
      await chrome.sidePanel.setOptions({ enabled: false });
    } else {
      await chrome.sidePanel.setOptions({
        enabled: true,
        path: 'sidepanel.html',
      });
    }
  } catch (error) {
    console.warn('Failed to apply display mode to side panel', error);
  }
}

export async function toggleInPageWindowInTab(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'floating:toggle' });
  } catch {
    // 页面脚本未注入（未授权或需要刷新）；刷新页面后再试。
  }
}
