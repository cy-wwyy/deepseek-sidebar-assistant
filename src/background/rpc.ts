import { parseBackupFile, type BackupRestoreResult } from '../core/backup';
import {
  parseKnowledgeCardFields,
  parseKnowledgeCardGenerateInput,
} from '../core/cards';
import {
  parseExcerptInput,
  parseExcerptNote,
} from '../core/excerpts';
import { createId } from '../core/id';
import { searchConversations } from '../core/conversationList';
import { applyConversationPatch } from '../core/conversationSnapshot';
import { verifyApiKey } from '../core/deepseek/client';
import { MAX_LOCATE_TEXT_CHARS } from '../core/page';
import {
  clearConversations,
  deleteConversation,
  addExcerpt,
  addExcerptNote,
  deleteCard,
  deleteExcerpt,
  deleteExcerptNote,
  getAllConversations,
  getConversation,
  importCards,
  importConversations,
  importExcerpts,
  listCards,
  listConversations,
  listExcerpts,
  reviewCard,
  saveConversation,
  updateCard,
  updateConversation,
  updateExcerptNote,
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
import { uniqueHttpUrls } from '../lib/url';
import { locateTextInTab, scrollToPageSectionInTab } from './pageTools';
import { takePendingSelection } from './pending';
import { captureVisibleTabWithHiddenUi, uploadScreenshot } from './screenshot';
import { generateKnowledgeCard } from './cards';
import { generateFollowUpQuestions } from './suggestions';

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

async function resolveTargetTabId(
  sender: chrome.runtime.MessageSender
): Promise<number> {
  let tabId: number | undefined = sender.tab?.id;
  if (typeof tabId !== 'number') {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    tabId = tab?.id;
  }
  if (typeof tabId !== 'number') {
    throw new Error('没有可定位的页面');
  }
  return tabId;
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
    case 'excerpts:list':
      return listExcerpts();
    case 'excerpts:add': {
      const parsed = parseExcerptInput({
        text: message.text,
        page: message.page,
      });
      return addExcerpt({
        id: createId('excerpt'),
        text: parsed.text,
        page: parsed.page,
        now: Date.now(),
      });
    }
    case 'excerpts:add-note': {
      const excerptId =
        typeof message.excerptId === 'string' ? message.excerptId : '';
      if (!excerptId) throw new Error('缺少摘录 ID');
      const text = parseExcerptNote(message.text);
      const excerpt = await addExcerptNote(excerptId, {
        id: createId('note'),
        text,
        now: Date.now(),
      });
      if (!excerpt) throw new Error('摘录不存在');
      return excerpt;
    }
    case 'excerpts:update-note': {
      const excerptId =
        typeof message.excerptId === 'string' ? message.excerptId : '';
      const noteId = typeof message.noteId === 'string' ? message.noteId : '';
      if (!excerptId || !noteId) throw new Error('缺少摘录或笔记 ID');
      const text = parseExcerptNote(message.text);
      const excerpt = await updateExcerptNote(
        excerptId,
        noteId,
        text,
        Date.now()
      );
      if (!excerpt) throw new Error('摘录或笔记不存在');
      return excerpt;
    }
    case 'excerpts:delete-note': {
      const excerptId =
        typeof message.excerptId === 'string' ? message.excerptId : '';
      const noteId = typeof message.noteId === 'string' ? message.noteId : '';
      if (!excerptId || !noteId) throw new Error('缺少摘录或笔记 ID');
      const excerpt = await deleteExcerptNote(excerptId, noteId, Date.now());
      if (!excerpt) throw new Error('摘录不存在');
      return excerpt;
    }
    case 'excerpts:delete': {
      const id = typeof message.id === 'string' ? message.id : '';
      if (!id) throw new Error('缺少摘录 ID');
      return deleteExcerpt(id);
    }
    case 'cards:list':
      return listCards();
    case 'cards:generate': {
      const input = parseKnowledgeCardGenerateInput(message.source);
      return generateKnowledgeCard(input);
    }
    case 'cards:update': {
      const id = typeof message.id === 'string' ? message.id.trim() : '';
      if (!id) throw new Error('缺少卡片 ID');
      const fields = parseKnowledgeCardFields(message);
      const updated = await updateCard(id, (card) => ({
        ...card,
        ...fields,
        updatedAt: Math.max(card.updatedAt, Date.now()),
      }));
      if (!updated) throw new Error('知识卡片不存在');
      return updated;
    }
    case 'cards:delete': {
      const id = typeof message.id === 'string' ? message.id.trim() : '';
      if (!id) throw new Error('缺少卡片 ID');
      return deleteCard(id);
    }
    case 'cards:review': {
      const id = typeof message.id === 'string' ? message.id.trim() : '';
      if (!id) throw new Error('缺少卡片 ID');
      if (typeof message.remembered !== 'boolean') {
        throw new Error('无效的复习结果');
      }
      const updated = await reviewCard(id, message.remembered, Date.now());
      if (!updated) throw new Error('知识卡片不存在');
      return updated;
    }
    case 'followups:generate': {
      const conversationId =
        typeof message.conversationId === 'string'
          ? message.conversationId
          : '';
      if (!conversationId) throw new Error('缺少会话 ID');
      const assistantMessageId =
        typeof message.assistantMessageId === 'string' &&
        message.assistantMessageId
          ? message.assistantMessageId
          : undefined;
      return generateFollowUpQuestions(conversationId, assistantMessageId);
    }
    case 'conversations:search': {
      const query = typeof message.query === 'string' ? message.query : '';
      if (!query.trim()) return [];
      return searchConversations(await getAllConversations(), query);
    }
    case 'conversations:rename': {
      const id = typeof message.id === 'string' ? message.id : '';
      const rawTitle = typeof message.title === 'string' ? message.title.trim() : '';
      if (!id) throw new Error('缺少会话 ID');
      if (!rawTitle) throw new Error('标题不能为空');
      const title = rawTitle.slice(0, 120);
      return updateConversation(id, (conversation) => ({
        ...conversation,
        title,
      }));
    }
    case 'conversations:pin': {
      const id = typeof message.id === 'string' ? message.id : '';
      if (!id) throw new Error('缺少会话 ID');
      if (typeof message.pinned !== 'boolean') {
        throw new Error('无效的置顶状态');
      }
      const pinned = message.pinned;
      return updateConversation(id, (conversation) => {
        const { pinned: _previous, ...rest } = conversation;
        return pinned ? { ...rest, pinned: true } : rest;
      });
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
    case 'backup:restore': {
      if (typeof message.raw !== 'string' || !message.raw) {
        throw new Error('缺少备份文件内容');
      }
      const parsed = parseBackupFile(message.raw);
      const overwrite = message.overwrite === true;
      const imported = await importConversations(
        parsed.conversations,
        overwrite
      );
      const importedExcerpts = await importExcerpts(
        parsed.excerpts,
        overwrite
      );
      const importedCards = await importCards(parsed.cards, overwrite);
      if (parsed.settings) {
        await saveSettings(parsed.settings);
      }
      const result: BackupRestoreResult = {
        imported: imported.imported,
        overwritten: imported.overwritten,
        skippedExisting: imported.skippedExisting,
        invalid: parsed.invalidConversations,
        settingsRestored: Boolean(parsed.settings),
        excerptsImported: importedExcerpts.imported,
        excerptsOverwritten: importedExcerpts.overwritten,
        excerptsSkippedExisting: importedExcerpts.skippedExisting,
        invalidExcerpts: parsed.invalidExcerpts,
        cardsImported: importedCards.imported,
        cardsOverwritten: importedCards.overwritten,
        cardsSkippedExisting: importedCards.skippedExisting,
        invalidCards: parsed.invalidCards,
      };
      return result;
    }
    case 'conversations:clear':
      await clearConversations();
      return true;
    case 'pending:take':
      return takePendingSelection();
    case 'ui:open-options':
      await chrome.runtime.openOptionsPage();
      return true;
    case 'ui:open-excerpts':
      await chrome.tabs.create({
        url: chrome.runtime.getURL('excerpts.html'),
      });
      return true;
    case 'ui:open-cards':
      await chrome.tabs.create({
        url: chrome.runtime.getURL('cards.html'),
      });
      return true;
    case 'pages:open': {
      const urls = uniqueHttpUrls(message.urls, 10);
      if (urls.length === 0) {
        throw new Error('没有可打开的页面');
      }
      for (const url of urls) {
        await chrome.tabs.create({ url });
      }
      return { opened: urls.length };
    }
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
    case 'page:locate': {
      const text = typeof message.text === 'string' ? message.text.trim() : '';
      if (!text) throw new Error('缺少要定位的文字');
      if (text.length > MAX_LOCATE_TEXT_CHARS) {
        throw new Error(`要定位的文字过长（最多 ${MAX_LOCATE_TEXT_CHARS} 字）`);
      }
      const tabId = await resolveTargetTabId(sender);
      return locateTextInTab(tabId, text);
    }
    case 'page:scroll-section': {
      const index =
        typeof message.index === 'number'
          ? message.index
          : typeof message.index === 'string'
            ? Number(message.index)
            : Number.NaN;
      const text = typeof message.text === 'string' ? message.text.trim() : '';
      if (!Number.isInteger(index) || index < 1) {
        throw new Error('无效的章节编号');
      }
      if (!text) {
        throw new Error('缺少章节标题');
      }
      const expectedUrl =
        typeof message.expectedUrl === 'string'
          ? message.expectedUrl.trim()
          : '';
      const tabId = await resolveTargetTabId(sender);
      return scrollToPageSectionInTab(
        tabId,
        index,
        text,
        expectedUrl || undefined
      );
    }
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
