import { createRoot } from 'react-dom/client';
import { ContentOverlay } from '../../components/ContentOverlay';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import {
  MAX_LOCATE_TEXT_CHARS,
  PageSearchValidationError,
} from '../../core/page';
import {
  extractPageFromDocument,
  searchPageFromDocument,
} from '../../lib/extractPage';
import {
  extractPageImages,
  findPageImage,
  resolveInlineImageDataUrl,
} from '../../lib/pageImages';
import {
  locateTextInDocument,
  revealElementInDocument,
} from '../../lib/pageLocate';
import {
  extractPageOutline,
  extractVisiblePageContext,
  findOutlineHeading,
  sectionOutlineError,
  type OutlineSnapshot,
} from '../../lib/pageStructure';
import { isSamePageUrl } from '../../lib/url';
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
    let lastOutline: OutlineSnapshot | null = null;
    const applyUiHidden = () => {
      const host = document.querySelector(HOST_TAG) as HTMLElement | null;
      if (host) {
        host.style.display = uiHidden ? 'none' : '';
      }
    };

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'page:extract') {
        try {
          const section =
            typeof message.section === 'number'
              ? message.section
              : undefined;
          if (
            section !== undefined &&
            Number.isInteger(section) &&
            section >= 1 &&
            lastOutline
          ) {
            const stale = sectionOutlineError(
              document,
              location.href,
              section,
              lastOutline
            );
            if (stale) throw new Error(stale);
          }
          sendResponse({
            ok: true,
            data: extractPageFromDocument({
              ...(section !== undefined ? { section } : {}),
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
      if (message?.type === 'page:outline') {
        try {
          const outline = extractPageOutline(document, location.href);
          lastOutline = { url: location.href, headings: outline.headings };
          sendResponse({
            ok: true,
            data: outline,
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '读取页面结构失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:visible-context') {
        try {
          sendResponse({
            ok: true,
            data: extractVisiblePageContext(document, location.href),
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error:
              error instanceof Error ? error.message : '读取当前阅读位置失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:locate') {
        const text = typeof message.text === 'string' ? message.text.trim() : '';
        if (!text) {
          sendResponse({ ok: false, error: '缺少要定位的文字' });
          return false;
        }
        if (text.length > MAX_LOCATE_TEXT_CHARS) {
          sendResponse({
            ok: false,
            error: `要定位的文字过长（最多 ${MAX_LOCATE_TEXT_CHARS} 字）`,
          });
          return false;
        }
        try {
          sendResponse({
            ok: true,
            data: {
              ...locateTextInDocument(document, text),
              title: document.title,
              url: location.href,
            },
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '定位页面文字失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:scroll-section') {
        const rawIndex =
          typeof message.index === 'number' ? message.index : Number.NaN;
        const text =
          typeof message.text === 'string' ? message.text.trim() : '';
        if (!Number.isInteger(rawIndex) || rawIndex < 1 || !text) {
          sendResponse({ ok: false, error: '无效的章节定位参数' });
          return false;
        }
        try {
          const expectedUrl =
            typeof message.expectedUrl === 'string'
              ? message.expectedUrl.trim()
              : '';
          if (
            expectedUrl &&
            !isSamePageUrl(location.href, expectedUrl)
          ) {
            sendResponse({
              ok: true,
              data: {
                found: false,
                title: document.title,
                url: location.href,
              },
            });
            return false;
          }
          const heading = findOutlineHeading(document, rawIndex, text);
          if (!heading) {
            sendResponse({
              ok: true,
              data: {
                found: false,
                title: document.title,
                url: location.href,
              },
            });
            return false;
          }
          revealElementInDocument(document, heading);
          sendResponse({
            ok: true,
            data: {
              found: true,
              title: document.title,
              url: location.href,
            },
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '目录定位失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:images') {
        try {
          sendResponse({
            ok: true,
            data: extractPageImages(document, location.href),
          });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : '扫描页面图片失败',
          });
        }
        return false;
      }
      if (message?.type === 'page:read-image') {
        const rawIndex =
          typeof message.index === 'number'
            ? message.index
            : typeof message.index === 'string'
              ? Number(message.index)
              : Number.NaN;
        const index =
          Number.isInteger(rawIndex) && rawIndex >= 1 ? rawIndex : undefined;
        const url =
          typeof message.url === 'string' && message.url.trim()
            ? message.url.trim()
            : undefined;
        if (index === undefined && !url) {
          sendResponse({
            ok: false,
            error: '需要提供图片序号（index）或图片 URL',
          });
          return false;
        }
        const info = findPageImage(document, location.href, { index, url });
        if (!info) {
          sendResponse({
            ok: false,
            error:
              '未在当前页面找到指定图片，请重新调用 list_page_images 获取最新图片列表',
          });
          return false;
        }
        void (async () => {
          try {
            const dataUrl = await resolveInlineImageDataUrl(info.url);
            sendResponse({
              ok: true,
              data: {
                info,
                pageTitle: document.title,
                pageUrl: location.href,
                ...(dataUrl ? { dataUrl } : {}),
              },
            });
          } catch (error) {
            sendResponse({
              ok: false,
              error: error instanceof Error ? error.message : '读取图片失败',
            });
          }
        })();
        return true;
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
