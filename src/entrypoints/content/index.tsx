import { createRoot } from 'react-dom/client';
import { ContentOverlay } from '../../components/ContentOverlay';
import * as rpc from '../../core/rpc';
import {
  extractPageFromDocument,
  searchPageFromDocument,
} from '../../lib/extractPage';
import {
  setPageContextLoader,
  setScreenshotCaptureLoader,
} from '../../ui/store';
import '../../styles/app.css';
import '../../styles/content.css';

const HOST_TAG = 'deepseek-selection-host';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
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

    setPageContextLoader(async () => ({
      ...extractPageFromDocument(),
      tabId: 0,
    }));
    setScreenshotCaptureLoader(async () => {
      const host = document.querySelector(HOST_TAG) as HTMLElement | null;
      const previousVisibility = host?.style.visibility ?? '';
      if (host) {
        host.style.visibility = 'hidden';
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.setTimeout(resolve, 40);
          });
        });
      });
      try {
        return (await rpc.captureScreenshot()).dataUrl;
      } finally {
        if (host) {
          host.style.visibility = previousVisibility;
        }
      }
    });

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
          });
        }
        return false;
      }
      if (message?.type === 'page:ping') {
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
        root.render(<ContentOverlay />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
  },
});
