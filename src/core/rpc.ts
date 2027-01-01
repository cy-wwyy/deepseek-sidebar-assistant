import type {
  AppMessage,
  ChatConversation,
  ChatPortMessage,
  ChatPortResponse,
  ConversationSummary,
  PendingSelection,
  PageContext,
  SettingsSavePatch,
  SettingsStatus,
} from './types';
import type { PageAccessSyncResult } from './pageAccess';

export type RpcResponse<T> = { ok: true; data: T } | { ok: false; error: string };

/** 把浏览器底层错误翻译成用户可操作的中文提示。 */
export function friendlyRpcError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const message = raw.trim();
  if (/extension context invalidated/i.test(message)) {
    return '扩展已更新或重新加载，请刷新当前网页后重试';
  }
  if (/receiving end does not exist|could not establish connection/i.test(message)) {
    return '扩展后台暂无响应，请刷新当前网页后重试';
  }
  return message || '请求失败，请重试';
}

export async function sendRpc<T>(message: Record<string, unknown>): Promise<T> {
  let response: RpcResponse<T> | undefined;
  try {
    response = (await chrome.runtime.sendMessage(message)) as
      | RpcResponse<T>
      | undefined;
  } catch (error) {
    // 扩展被重新加载后，旧页面中的 content script 会失去扩展上下文；
    // 此时只能提示用户刷新网页，浏览器不接受重新连接。
    throw new Error(friendlyRpcError(error));
  }
  if (!response) {
    throw new Error('扩展后台没有响应');
  }
  if (!response.ok) {
    throw new Error(response.error);
  }
  return response.data;
}

export function getSettingsStatus(): Promise<SettingsStatus> {
  return sendRpc<SettingsStatus>({ type: 'settings:get' });
}

export function saveSettings(patch: SettingsSavePatch): Promise<SettingsStatus> {
  return sendRpc<SettingsStatus>({ type: 'settings:save', patch });
}

export function clearApiKey(): Promise<SettingsStatus> {
  return sendRpc<SettingsStatus>({ type: 'settings:clear-key' });
}

export function testConnection(): Promise<{ ok: boolean; error?: string }> {
  return sendRpc<{ ok: boolean; error?: string }>({ type: 'settings:test' });
}

export function listConversations(): Promise<ConversationSummary[]> {
  return sendRpc<ConversationSummary[]>({ type: 'conversations:list' });
}

export function getConversation(id: string): Promise<ChatConversation | null> {
  return sendRpc<ChatConversation | null>({ type: 'conversations:get', id });
}

export function saveConversation(conversation: ChatConversation): Promise<boolean> {
  return sendRpc<boolean>({ type: 'conversations:save', conversation });
}

export function deleteConversation(id: string): Promise<boolean> {
  return sendRpc<boolean>({ type: 'conversations:delete', id });
}

export function getAllConversations(): Promise<ChatConversation[]> {
  return sendRpc<ChatConversation[]>({ type: 'conversations:export-all' });
}

export function clearAllConversations(): Promise<boolean> {
  return sendRpc<boolean>({ type: 'conversations:clear' });
}

export function extractPageContext(tabId: number): Promise<PageContext> {
  return sendRpc<PageContext>({ type: 'page:extract', tabId });
}

/** 授权变化后同步动态内容脚本的注册状态，并尝试注入已打开的网页。 */
export function syncPageAccess(): Promise<PageAccessSyncResult> {
  return sendRpc<PageAccessSyncResult>({ type: 'page:sync-access' });
}

export function takePendingSelection(): Promise<PendingSelection | null> {
  return sendRpc<PendingSelection | null>({ type: 'pending:take' });
}

export function openOptionsPage(): Promise<boolean> {
  return sendRpc<boolean>({ type: 'ui:open-options' });
}

export function captureScreenshot(): Promise<{ dataUrl: string }> {
  return sendRpc<{ dataUrl: string }>({ type: 'screenshot:capture' });
}

export function ensureScreenshotPermission(): Promise<{ granted: boolean }> {
  return sendRpc<{ granted: boolean }>({
    type: 'screenshot:ensure-permission',
  });
}

export function uploadScreenshot(
  dataUrl: string
): Promise<{ fileId: string; mediaType: string }> {
  return sendRpc<{ fileId: string; mediaType: string }>({
    type: 'image:upload',
    dataUrl,
  });
}

export function translateSelection(
  text: string,
  context: { before?: string; after?: string; isCodeBlock?: boolean } = {}
): Promise<{
  text: string;
  target: string;
  codeDirect: boolean;
  usedContext: boolean;
}> {
  return sendRpc<{
    text: string;
    target: string;
    codeDirect: boolean;
    usedContext: boolean;
  }>({
    type: 'selection:translate',
    text,
    ...(context.before ? { contextBefore: context.before } : {}),
    ...(context.after ? { contextAfter: context.after } : {}),
    ...(context.isCodeBlock ? { selectionInCodeBlock: true } : {}),
  });
}

export function connectChatPort(
  onMessage: (message: ChatPortResponse) => void,
  onDisconnect?: () => void
): {
  post: (message: ChatPortMessage) => void;
  close: () => void;
} {
  let port: chrome.runtime.Port | null = null;
  let closing = false;

  const attach = () => {
    const next = chrome.runtime.connect({ name: 'chat' });
    next.onMessage.addListener((message: ChatPortResponse) => onMessage(message));
    next.onDisconnect.addListener(() => {
      const wasCurrent = port === next;
      if (wasCurrent) {
        port = null;
      }
      // 主动 close 或已被新端口替换的旧端口断开时，不通知调用方。
      if (wasCurrent && !closing) {
        onDisconnect?.();
      }
    });
    port = next;
    return next;
  };

  attach();

  return {
    post(message) {
      try {
        (port ?? attach()).postMessage(message);
      } catch {
        port = null;
        attach().postMessage(message);
      }
    },
    close() {
      closing = true;
      port?.disconnect();
      port = null;
    },
  };
}

export type { AppMessage };
