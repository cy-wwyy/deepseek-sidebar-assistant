import { parseApiErrorMessage } from '../core/deepseek/client';
import { getSettings } from '../core/settings';
import { DEEPSEEK_ORIGIN } from '../core/types';

const SCREENSHOT_HIDE_TIMEOUT_MS = 400;
const UPLOAD_TIMEOUT_MS = 30000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function captureVisibleTab(windowId?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('截图超时，请确认当前页面可见后重试'));
    }, 5000);
    const onCaptured = (dataUrl: string) => {
      clearTimeout(timer);
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message || '截图失败'));
        return;
      }
      if (!dataUrl) {
        reject(new Error('截图失败：没有拿到图片数据'));
        return;
      }
      resolve(dataUrl);
    };
    if (typeof windowId === 'number') {
      chrome.tabs.captureVisibleTab(
        windowId,
        { format: 'jpeg', quality: 85 },
        onCaptured
      );
    } else {
      chrome.tabs.captureVisibleTab(
        { format: 'jpeg', quality: 85 },
        onCaptured
      );
    }
  });
}

async function setPageUiHidden(tabId: number, hidden: boolean): Promise<void> {
  try {
    await withTimeout(
      chrome.tabs.sendMessage(tabId, { type: 'page:set-ui-hidden', hidden }),
      SCREENSHOT_HIDE_TIMEOUT_MS
    );
  } catch {
    // 页面没有注入脚本（chrome://、未授权、已刷新失效）或响应超时：直接继续截图。
  }
}

/**
 * 截图前先让目标标签页隐藏扩展自己的页面内 UI（划词工具条、浮窗、悬浮图标），
 * 截完后再恢复；无论浮窗还是原生侧边栏模式都走这一条路径。
 */
export async function captureVisibleTabWithHiddenUi(
  sender: chrome.runtime.MessageSender
): Promise<string> {
  let tab: chrome.tabs.Tab | undefined;
  if (sender.tab?.id !== undefined) {
    tab = sender.tab;
  } else {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (tab?.id === undefined) {
    return captureVisibleTab();
  }
  const tabId = tab.id;
  await setPageUiHidden(tabId, true);
  try {
    return await captureVisibleTab(tab.windowId);
  } finally {
    await setPageUiHidden(tabId, false);
  }
}

export function parseImageDataUrl(dataUrl: string): {
  bytes: Uint8Array;
  mediaType: string;
} {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('图片数据格式无效');
  }
  const mediaType = match[1] ?? 'image/jpeg';
  const base64 = match[2] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return { bytes, mediaType };
}

function imageExtension(mediaType: string): string {
  if (mediaType.includes('png')) return 'png';
  if (mediaType.includes('gif')) return 'gif';
  if (mediaType.includes('webp')) return 'webp';
  return 'jpg';
}

export async function uploadImageBytes(
  bytes: Uint8Array,
  mediaType: string,
  label = '上传图片'
): Promise<{ fileId: string; mediaType: string }> {
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new Error('请先配置 DeepSeek API Key');
  }
  const extension = imageExtension(mediaType);
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(bytes)], { type: mediaType }),
    `image.${extension}`
  );

  let response: Response;
  try {
    response = await fetch(`${DEEPSEEK_ORIGIN}/anthropic/v1/files`, {
      method: 'POST',
      headers: {
        'x-api-key': settings.apiKey,
        'anthropic-beta': 'files-api-2025-04-14',
      },
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error(`${label}超时，请重试`);
    }
    throw new Error(
      error instanceof Error ? `${label}失败：${error.message}` : `${label}失败`
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let message = text || response.statusText || `${label}失败`;
    try {
      const body: unknown = JSON.parse(text);
      message = parseApiErrorMessage(body) ?? message;
    } catch {
      // 非 JSON 错误体
    }
    throw new Error(`${label}失败：${message}`);
  }

  const body = (await response.json()) as { id?: unknown };
  if (typeof body.id !== 'string' || !body.id) {
    throw new Error(`${label}失败：服务端没有返回 file_id`);
  }
  return { fileId: body.id, mediaType };
}

export async function uploadScreenshot(
  dataUrl: string
): Promise<{ fileId: string; mediaType: string }> {
  let parsed: { bytes: Uint8Array; mediaType: string };
  try {
    parsed = parseImageDataUrl(dataUrl);
  } catch {
    throw new Error('截图数据格式无效');
  }
  return uploadImageBytes(parsed.bytes, parsed.mediaType, '上传截图');
}
