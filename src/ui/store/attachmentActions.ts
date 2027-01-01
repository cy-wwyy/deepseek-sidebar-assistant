import { createId } from '../../core/id';
import * as rpc from '../../core/rpc';
import { openSettingsPage } from './helpers';
import type { SidebarState, StoreContext } from './types';

type AttachmentActions = Pick<SidebarState, 'captureScreenshot' | 'removeScreenshot'>;

/** 扩展页面（侧边栏/设置页）可直接申请权限；content script 不具备 permissions API。 */
function canRequestPermissions(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.permissions?.request === 'function'
  );
}

export function createAttachmentActions({
  set,
  get,
}: StoreContext): AttachmentActions {
  return {
    captureScreenshot: async () => {
      const state = get();
      if (state.screenshotLoading) return;
      if (!state.settings?.configured) {
        openSettingsPage(get);
        get().showToast('请先配置 DeepSeek API Key');
        return;
      }
      set({ screenshotLoading: true });
      try {
        if (!canRequestPermissions()) {
          // 浮窗运行在 content script 中，Chrome 只允许扩展页面在用户手势中申请权限。
          openSettingsPage(get);
          get().showToast('请在设置页的“截图权限”中授权后重试');
          return;
        }
        const granted = await chrome.permissions.request({
          origins: ['<all_urls>'],
        });
        if (!granted) {
          get().showToast(
            '需要授权截图访问才能使用截图提问，可在设置页的“截图权限”中授权'
          );
          return;
        }
        // 后台会在截图前通知当前页面的 content script 隐藏扩展自身的页面内 UI。
        const dataUrl = (await rpc.captureScreenshot()).dataUrl;
        const uploaded = await rpc.uploadScreenshot(dataUrl);
        set({
          screenshot: {
            id: createId('screenshot'),
            fileId: uploaded.fileId,
            dataUrl,
            mediaType: uploaded.mediaType,
            name: uploaded.mediaType.includes('png')
              ? 'screenshot.png'
              : 'screenshot.jpg',
            createdAt: Date.now(),
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : '截图失败';
        get().showToast(
          /user gesture/i.test(message)
            ? '请到设置页的“截图权限”中授权后重试'
            : message
        );
      } finally {
        set({ screenshotLoading: false });
      }
    },

    removeScreenshot: () => set({ screenshot: null }),
  };
}
