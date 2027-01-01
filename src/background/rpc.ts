import { verifyApiKey } from '../core/deepseek/client';
import {
  clearConversations,
  deleteConversation,
  getAllConversations,
  getConversation,
  listConversations,
  saveConversation,
} from '../core/db';
import {
  clearApiKey,
  getSettings,
  getSettingsStatus,
  saveSettings,
} from '../core/settings';
import type { SettingsSavePatch } from '../core/types';
import { takePendingSelection } from './pending';
import { captureVisibleTabWithHiddenUi, uploadScreenshot } from './screenshot';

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
