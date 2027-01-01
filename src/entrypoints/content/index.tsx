import { createRoot } from 'react-dom/client';
import { ContentOverlay } from '../../components/ContentOverlay';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { PageSearchValidationError } from '../../core/page';
import {
  extractPageFromDocument,
  searchPageFromDocument,
} from '../../lib/extractPage';
import '../../styles/app.css';
import '../../styles/content.css';

const HOST_TAG = 'deepseek-selection-host';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  // 页面访问是可选权限：不写入 manifest 的静态 content_scripts，
  // 由 background 在用户授权后通过 chrome.scripting 动态注册。
  registration: 'runtime',
  runAt: 'document_idle',
  cssInjectionMode: 'ui',
  async main(ctx) {
    const scope = globalThis as typeof globalThis & {
      __deepseekSidebarContentLoaded?: boolean;
    };
    if (scope.__deepseekSidebarContentLoaded) {
      return;
    }
    scope.__deepseekSidebarContentLoaded = true;

    let uiHidden = false;
    const applyUiHidden = () => {
      const host = document.querySelector(HOST_TAG) as HTMLElement | null;
      if (host) {
        host.style.display = uiHidden ? 'none' : '';
      }
    };

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'page:extract') {
        try {
          sendResponse({
            ok: true,
            data: extractPageFromDocument({
              offset:
                typeof message.offset === 'number' ? message.offset : undefined,
              limit:
                typeof message.limit === 'number' ? message.limit : undefined,
            }),
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '页面读取失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:search') {
        try {
          sendResponse({
            ok: true,
            data: searchPageFromDocument({
              query:
                typeof message.query === 'string' ? message.query : '',
              maxResults:
                typeof message.maxResults === 'number'
                  ? message.maxResults
                  : undefined,
            }),
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '页内搜索失败',
            ...(error instanceof PageSearchValidationError
              ? { code: 'validation' }
              : {}),
          });
        }
        return false;
      }
      if (message?.type === 'page:set-access') {
        // 页面访问权限被撤销/恢复后立即停用/启用扩展的页面内 UI。
        uiHidden = message.granted === false;
        applyUiHidden();
        sendResponse({ ok: true });
        return false;
      }
      if (message?.type === 'page:set-ui-hidden') {
        const host = document.querySelector(HOST_TAG) as HTMLElement | null;
        if (message.hidden) {
          if (host) {
            host.style.visibility = 'hidden';
          }
          // 等两帧 + 少量延迟，确保隐藏已在页面上渲染后再让后台截图。
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.setTimeout(() => sendResponse({ ok: true }), 40);
            });
          });
          return true;
        }
        if (host) {
          host.style.visibility = '';
        }
        sendResponse({ ok: true });
        return false;
      }
      return false;
    });

    const ui = await createShadowRootUi(ctx, {
      name: HOST_TAG,
      position: 'overlay',
      zIndex: 2147483647,
      anchor: 'body',
      onMount(container) {
        const root = createRoot(container);
        root.render(
          <ErrorBoundary>
            <ContentOverlay />
          </ErrorBoundary>
        );
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
    applyUiHidden();
  },
});
