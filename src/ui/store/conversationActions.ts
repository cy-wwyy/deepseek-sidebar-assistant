import { createBackup, serializeBackup } from '../../core/backup';
import { sortConversationSummaries } from '../../core/conversationList';
import { downloadBytes, downloadText } from '../../core/download';
import { buildDshExport, DSH_MAX_SESSIONS } from '../../core/dshExport';
import {
  conversationToMarkdown,
  safeFilename,
} from '../../core/historyExport';
import * as rpc from '../../core/rpc';
import type { ChatConversation } from '../../core/types';
import {
  readLastConversationId,
  sanitizeConversation,
  writeLastConversationId,
} from './helpers';
import type { SidebarState, StoreContext } from './types';

type ConversationActions = Pick<
  SidebarState,
  | 'init'
  | 'newChat'
  | 'selectConversation'
  | 'deleteConversation'
  | 'renameConversation'
  | 'setConversationPinned'
  | 'searchConversations'
  | 'openConversationPages'
  | 'clearContext'
  | 'setDraft'
  | 'clearQuote'
  | 'refreshConversations'
  | 'exportConversationMarkdown'
  | 'exportBackupJson'
  | 'exportDshZip'
  | 'importBackup'
  | 'clearAllHistory'
>;

export function createConversationActions({
  set,
  get,
}: StoreContext): ConversationActions {
  return {
    init: async (options) => {
      const restoreActive = options?.restoreActive !== false;
      const consumePending = options?.consumePending !== false;
      try {
        const [settings, conversations] = await Promise.all([
          rpc.getSettingsStatus(),
          rpc.listConversations(),
        ]);
        let activeId: string | null = null;
        let active: ChatConversation | null = null;
        const current = get();
        if (
          restoreActive &&
          !current.activeId &&
          !current.active &&
          conversations.length > 0
        ) {
          const lastId = await readLastConversationId();
          if (lastId && conversations.some((item) => item.id === lastId)) {
            try {
              const conversation = await rpc.getConversation(lastId);
              if (conversation) {
                activeId = conversation.id;
                active = sanitizeConversation(conversation);
              }
            } catch {
              // 读取失败时保持空白新对话
            }
          }
          if (!active) {
            void writeLastConversationId(null);
          }
        }
        set({
          settings,
          conversations,
          ready: true,
          ...(active && activeId ? { activeId, active } : {}),
        });
        if (consumePending) {
          void get().takePending();
        }
      } catch (error) {
        set({
          ready: true,
          toast: error instanceof Error ? error.message : '初始化失败',
        });
      }
    },

    newChat: () => {
      if (get().streaming) return;
      set({
        activeId: null,
        active: null,
        draft: '',
        quote: null,
        followUps: [],
        screenshot: null,
        streamBlockIndex: {},
      });
      void writeLastConversationId(null);
    },

    selectConversation: async (id) => {
      if (get().streaming) return;
      try {
        const conversation = await rpc.getConversation(id);
        if (!conversation) {
          get().showToast('对话不存在');
          return;
        }
        set({
          activeId: id,
          active: sanitizeConversation(conversation),
          quote: null,
          followUps: [],
          streamBlockIndex: {},
        });
        void writeLastConversationId(id);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '加载对话失败');
      }
    },

    deleteConversation: async (id) => {
      if (get().streaming) return;
      try {
        await rpc.deleteConversation(id);
        const wasActive = get().activeId === id;
        const conversations = get().conversations.filter((item) => item.id !== id);
        set({
          conversations,
          ...(wasActive
            ? { activeId: null, active: null, followUps: [] }
            : {}),
        });
        if (wasActive) {
          void writeLastConversationId(null);
        }
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '删除对话失败');
      }
    },

    renameConversation: async (id, title) => {
      const cleaned = title.trim().slice(0, 120);
      if (!cleaned) {
        return { ok: false, error: '标题不能为空' };
      }
      try {
        const updated = await rpc.renameConversation(id, cleaned);
        if (!updated) {
          return { ok: false, error: '对话不存在' };
        }
        const state = get();
        set({
          conversations: state.conversations.map((item) =>
            item.id === id ? { ...item, title: cleaned } : item
          ),
          ...(state.activeId === id && state.active
            ? { active: { ...state.active, title: cleaned } }
            : {}),
        });
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : '重命名失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    setConversationPinned: async (id, pinned) => {
      try {
        const updated = await rpc.setConversationPinned(id, pinned);
        if (!updated) {
          return { ok: false, error: '对话不存在' };
        }
        const state = get();
        const conversations = state.conversations.map((item) => {
          if (item.id !== id) return item;
          if (pinned) return { ...item, pinned: true };
          const { pinned: _removed, ...rest } = item;
          return rest;
        });
        let active = state.active;
        if (state.activeId === id && active) {
          if (pinned) {
            active = { ...active, pinned: true };
          } else {
            const { pinned: _removed, ...rest } = active;
            active = rest;
          }
        }
        set({
          conversations: sortConversationSummaries(conversations),
          ...(state.activeId === id ? { active } : {}),
        });
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    searchConversations: async (query) => {
      try {
        return await rpc.searchConversations(query);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '搜索失败');
        return [];
      }
    },

    openConversationPages: async (urls) => {
      try {
        await rpc.openPages(urls);
        return { ok: true };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '打开页面失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    clearContext: async () => {
      const state = get();
      if (state.streaming) return;
      if (!state.activeId) return;
      try {
        await rpc.deleteConversation(state.activeId);
        set({
          conversations: get().conversations.filter(
            (item) => item.id !== state.activeId
          ),
          activeId: null,
          active: null,
          draft: '',
          quote: null,
          followUps: [],
          screenshot: null,
          queuedPending: null,
          streamBlockIndex: {},
        });
        void writeLastConversationId(null);
        get().showToast('已清空上下文并删除当前对话');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '清空上下文失败');
      }
    },

    setDraft: (value) => set({ draft: value }),

    clearQuote: () => set({ quote: null }),

    refreshConversations: async () => {
      try {
        set({ conversations: await rpc.listConversations() });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '读取历史失败');
      }
    },

    exportConversationMarkdown: async (id) => {
      if (!id) {
        get().showToast('请选择要导出的对话');
        return;
      }
      try {
        const conversation = await rpc.getConversation(id);
        if (!conversation) {
          get().showToast('对话不存在');
          return;
        }
        downloadText(
          `${safeFilename(conversation.title)}.md`,
          conversationToMarkdown(conversation),
          'text/markdown;charset=utf-8'
        );
        get().showToast('已导出当前对话（Markdown）');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    exportBackupJson: async () => {
      try {
        const [all, status, excerpts, cards] = await Promise.all([
          rpc.getAllConversations(),
          rpc.getSettingsStatus(),
          rpc.listExcerpts(),
          rpc.listCards(),
        ]);
        const backup = createBackup(all, status, { excerpts, cards });
        const date = new Date().toISOString().slice(0, 10);
        downloadText(
          `deepseek-sidebar-backup-${date}.json`,
          serializeBackup(backup),
          'application/json;charset=utf-8'
        );
        get().showToast(
          `已导出完整备份：${all.length} 个对话、${excerpts.length} 条摘录、${cards.length} 张知识卡片（不含 API Key）`
        );
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    exportDshZip: async () => {
      try {
        const all = await rpc.getAllConversations();
        const result = buildDshExport(all);
        if (result.conversationCount === 0) {
          get().showToast('没有可导出的对话（需要至少一条用户提问）');
          return;
        }
        downloadBytes(result.filename, result.zip, 'application/zip');
        const skipped =
          result.skippedConversations > 0
            ? `，跳过 ${result.skippedConversations} 个无提问对话`
            : '';
        const limit =
          result.conversationCount > DSH_MAX_SESSIONS
            ? `（DSH 单次最多导入最近 ${DSH_MAX_SESSIONS} 个）`
            : '';
        get().showToast(
          `已导出 DSH 兼容包：${result.conversationCount} 个对话${skipped}${limit}`
        );
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    importBackup: async (raw, overwrite) => {
      if (get().streaming) {
        const error = '正在生成回复，请稍后再导入备份';
        get().showToast(error);
        return { ok: false, error };
      }
      try {
        const result = await rpc.restoreBackup(raw, overwrite);
        const [settings, conversations] = await Promise.all([
          rpc.getSettingsStatus(),
          rpc.listConversations(),
        ]);
        const state = get();
        let activeId = state.activeId;
        let active = state.active;
        if (activeId) {
          try {
            const refreshed = await rpc.getConversation(activeId);
            if (refreshed) {
              active = sanitizeConversation(refreshed);
            } else {
              activeId = null;
              active = null;
            }
          } catch {
            activeId = null;
            active = null;
          }
        }
        set({ settings, conversations, activeId, active, followUps: [] });
        const message =
          `已恢复 ${result.imported} 个对话、${result.excerptsImported} 条摘录、${result.cardsImported} 张知识卡片` +
          (result.overwritten > 0 ? `（覆盖 ${result.overwritten} 个）` : '') +
          (result.skippedExisting > 0
            ? `，跳过本机已有 ${result.skippedExisting} 个`
            : '') +
          (result.invalid > 0 ? `，忽略无效 ${result.invalid} 个` : '') +
          (result.excerptsOverwritten > 0
            ? `，覆盖 ${result.excerptsOverwritten} 条摘录`
            : '') +
          (result.excerptsSkippedExisting > 0
            ? `，跳过已有 ${result.excerptsSkippedExisting} 条摘录`
            : '') +
          (result.invalidExcerpts > 0
            ? `，忽略无效 ${result.invalidExcerpts} 条摘录`
            : '') +
          (result.cardsOverwritten > 0
            ? `，覆盖 ${result.cardsOverwritten} 张知识卡片`
            : '') +
          (result.cardsSkippedExisting > 0
            ? `，跳过已有 ${result.cardsSkippedExisting} 张知识卡片`
            : '') +
          (result.invalidCards > 0
            ? `，忽略无效 ${result.invalidCards} 张知识卡片`
            : '') +
          (result.settingsRestored ? '，设置已恢复' : '') +
          '（API Key 未改动）';
        get().showToast(message);
        return { ok: true, message };
      } catch (error) {
        const message = error instanceof Error ? error.message : '导入失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    clearAllHistory: async () => {
      if (get().streaming) {
        get().showToast('正在生成回复，请稍后再清空历史');
        return;
      }
      try {
        await rpc.clearAllConversations();
        set({ conversations: [], activeId: null, active: null, followUps: [] });
        void writeLastConversationId(null);
        get().showToast('已清空本地历史');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '清空失败');
      }
    },
  };
}
