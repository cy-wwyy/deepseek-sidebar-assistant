import type {
  ChatConversation,
  ChatPortMessage,
  ChatPortResponse,
  ConversationPatch,
  ConversationSummary,
  FloatingGeometryState,
  FloatingUiState,
  PendingSelection,
  SettingsSavePatch,
  SettingsStatus,
} from './types';
import type { UiSettings } from './uiSettings';

type RpcResponse<T> = { ok: true; data: T } | { ok: false; error: string };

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

async function sendRpc<T>(message: Record<string, unknown>): Promise<T> {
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

export function patchConversation(
  id: string,
  patch: ConversationPatch
): Promise<boolean> {
  return sendRpc<boolean>({ type: 'conversations:patch', id, patch });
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

export function takePendingSelection(): Promise<PendingSelection | null> {
  return sendRpc<PendingSelection | null>({ type: 'pending:take' });
}

export function openOptionsPage(): Promise<boolean> {
  return sendRpc<boolean>({ type: 'ui:open-options' });
}

export function captureScreenshot(): Promise<{ dataUrl: string }> {
  return sendRpc<{ dataUrl: string }>({ type: 'screenshot:capture' });
}

export function getUiSettings(): Promise<UiSettings> {
  return sendRpc<UiSettings>({ type: 'ui:get-settings' });
}

export function getFloatingState(): Promise<FloatingUiState> {
  return sendRpc<FloatingUiState>({ type: 'floating:get' });
}

export function saveFloatingGeometry(
  geometry: FloatingGeometryState
): Promise<boolean> {
  return sendRpc<boolean>({ type: 'floating:save-geometry', geometry });
}

export function saveFloatingMaximized(maximized: boolean): Promise<boolean> {
  return sendRpc<boolean>({ type: 'floating:save-maximized', maximized });
}

export function saveMaximizedWidth(width: number): Promise<boolean> {
  return sendRpc<boolean>({ type: 'floating:save-maximized-width', width });
}

export function getFloatingIconPosition(): Promise<{ y?: number } | null> {
  return sendRpc<{ y?: number } | null>({ type: 'floating-icon:get' });
}

export function saveFloatingIconPosition(y: number): Promise<boolean> {
  return sendRpc<boolean>({ type: 'floating-icon:save', y });
}

export function getLastConversationId(): Promise<string | null> {
  return sendRpc<string | null>({ type: 'last-conversation:get' });
}

export function setLastConversationId(id: string | null): Promise<boolean> {
  return sendRpc<boolean>({ type: 'last-conversation:set', id });
}

export function uploadScreenshot(
  dataUrl: string
): Promise<{ fileId: string; mediaType: string }> {
  return sendRpc<{ fileId: string; mediaType: string }>({
    type: 'image:upload',
    dataUrl,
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
      if (!port) {
        attach().postMessage(message);
        return;
      }
      try {
        port.postMessage(message);
      } catch {
        // 当前端口已失效：主动通知一次断开，避免界面停在生成态；
        // 旧端口稍后派发的 onDisconnect 因已被替换不会再重复通知。
        port = null;
        if (!closing) {
          onDisconnect?.();
        }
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
