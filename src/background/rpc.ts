import { applyConversationPatch } from '../core/conversationSnapshot';
import { verifyApiKey } from '../core/deepseek/client';
import {
  clearConversations,
  deleteConversation,
  getAllConversations,
  getConversation,
  listConversations,
  saveConversation,
  updateConversation,
} from '../core/db';
import {
  clearApiKey,
  getSettings,
  getSettingsStatus,
  saveSettings,
} from '../core/settings';
import type {
  ConversationPatch,
  FloatingGeometryState,
  SettingsSavePatch,
} from '../core/types';
import {
  FLOATING_GEOMETRY_KEY,
  FLOATING_ICON_KEY,
  FLOATING_MAXIMIZED_KEY,
  getUiSettings,
  LAST_CONVERSATION_KEY,
  MAXIMIZED_WIDTH_KEY,
} from '../core/uiSettings';
import { takePendingSelection } from './pending';
import { captureVisibleTabWithHiddenUi, uploadScreenshot } from './screenshot';

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseGeometry(value: unknown): FloatingGeometryState {
  const record =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const fields = ['x', 'y', 'width', 'height'] as const;
  if (fields.some((field) => !isFiniteNumber(record[field]))) {
    throw new Error('无效的浮窗位置');
  }
  return {
    x: record.x as number,
    y: record.y as number,
    width: record.width as number,
    height: record.height as number,
  };
}

export async function handleRpc(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (message.type) {
    case 'settings:get':
      return getSettingsStatus();
    case 'settings:save':
      return saveSettings((message.patch ?? {}) as SettingsSavePatch);
    case 'settings:clear-key':
      return clearApiKey();
    case 'settings:test': {
      const settings = await getSettings();
      if (!settings.apiKey) {
        throw new Error('请先配置 DeepSeek API Key');
      }
      await verifyApiKey(settings.apiKey);
      return { ok: true };
    }
    case 'conversations:list':
      return listConversations();
    case 'conversations:get': {
      const id = typeof message.id === 'string' ? message.id : '';
      return (await getConversation(id)) ?? null;
    }
    case 'conversations:save': {
      if (!message.conversation) {
        throw new Error('缺少会话数据');
      }
      await saveConversation(message.conversation as Parameters<typeof saveConversation>[0]);
      return true;
    }
    case 'conversations:patch': {
      const id = typeof message.id === 'string' ? message.id : '';
      if (!id) {
        throw new Error('缺少会话 ID');
      }
      const patch = (message.patch ?? {}) as ConversationPatch;
      return updateConversation(id, (conversation) =>
        applyConversationPatch(conversation, patch)
      );
    }
    case 'conversations:delete': {
      const id = typeof message.id === 'string' ? message.id : '';
      await deleteConversation(id);
      return true;
    }
    case 'conversations:export-all':
      return getAllConversations();
    case 'conversations:clear':
      await clearConversations();
      return true;
    case 'pending:take':
      return takePendingSelection();
    case 'ui:open-options':
      await chrome.runtime.openOptionsPage();
      return true;
    case 'ui:get-settings':
      return getUiSettings();
    case 'floating:get': {
      const stored = await chrome.storage.local.get([
        FLOATING_GEOMETRY_KEY,
        FLOATING_MAXIMIZED_KEY,
        MAXIMIZED_WIDTH_KEY,
      ]);
      const geometry = stored[FLOATING_GEOMETRY_KEY] as
        | Partial<FloatingGeometryState>
        | undefined;
      const savedWidth = stored[MAXIMIZED_WIDTH_KEY];
      return {
        geometry: geometry ?? null,
        maximized: stored[FLOATING_MAXIMIZED_KEY] === true,
        ...(isFiniteNumber(savedWidth) ? { maximizedWidth: savedWidth } : {}),
      };
    }
    case 'floating:save-geometry': {
      const geometry = parseGeometry(message.geometry);
      await chrome.storage.local.set({ [FLOATING_GEOMETRY_KEY]: geometry });
      return true;
    }
    case 'floating:save-maximized': {
      if (typeof message.maximized !== 'boolean') {
        throw new Error('无效的浮窗状态');
      }
      await chrome.storage.local.set({
        [FLOATING_MAXIMIZED_KEY]: message.maximized,
      });
      return true;
    }
    case 'floating:save-maximized-width': {
      if (!isFiniteNumber(message.width)) {
        throw new Error('无效的侧栏宽度');
      }
      await chrome.storage.local.set({ [MAXIMIZED_WIDTH_KEY]: message.width });
      return true;
    }
    case 'floating-icon:get': {
      const stored = await chrome.storage.local.get(FLOATING_ICON_KEY);
      const value = stored[FLOATING_ICON_KEY] as { y?: unknown } | undefined;
      return value && isFiniteNumber(value.y) ? { y: value.y } : null;
    }
    case 'floating-icon:save': {
      if (!isFiniteNumber(message.y)) {
        throw new Error('无效的悬浮图标位置');
      }
      await chrome.storage.local.set({ [FLOATING_ICON_KEY]: { y: message.y } });
      return true;
    }
    case 'last-conversation:get': {
      const stored = await chrome.storage.local.get(LAST_CONVERSATION_KEY);
      const id = stored[LAST_CONVERSATION_KEY];
      return typeof id === 'string' && id ? id : null;
    }
    case 'last-conversation:set': {
      if (typeof message.id === 'string' && message.id) {
        await chrome.storage.local.set({ [LAST_CONVERSATION_KEY]: message.id });
      } else {
        await chrome.storage.local.remove(LAST_CONVERSATION_KEY);
      }
      return true;
    }
    case 'screenshot:capture':
      return { dataUrl: await captureVisibleTabWithHiddenUi(sender) };
    case 'image:upload': {
      if (typeof message.dataUrl !== 'string' || !message.dataUrl) {
        throw new Error('缺少截图数据');
      }
      return uploadScreenshot(message.dataUrl);
    }
    default:
      throw new Error(`未知请求：${String(message.type)}`);
  }
}
