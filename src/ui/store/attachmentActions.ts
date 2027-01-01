import { createId } from '../../core/id';
import * as rpc from '../../core/rpc';
import { openSettingsPage } from './helpers';
import type { SidebarState, StoreContext } from './types';

type AttachmentActions = Pick<SidebarState, 'captureScreenshot' | 'removeScreenshot'>;

async function ensureScreenshotPermission(): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.permissions) {
    return chrome.permissions.request({ origins: ['<all_urls>'] });
  }
  const result = await rpc.ensureScreenshotPermission();
  return result.granted;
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
        const granted = await ensureScreenshotPermission();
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
