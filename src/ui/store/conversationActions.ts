import { downloadText } from '../../core/download';
import {
  conversationsToJson,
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
  | 'clearContext'
  | 'setDraft'
  | 'clearQuote'
  | 'refreshConversations'
  | 'exportConversationMarkdown'
  | 'exportAllJson'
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
          ...(wasActive ? { activeId: null, active: null } : {}),
        });
        if (wasActive) {
          void writeLastConversationId(null);
        }
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '删除对话失败');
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

    exportAllJson: async () => {
      try {
        const all = await rpc.getAllConversations();
        const date = new Date().toISOString().slice(0, 10);
        downloadText(
          `deepseek-sidebar-history-${date}.json`,
          conversationsToJson(all),
          'application/json;charset=utf-8'
        );
        get().showToast(`已导出 ${all.length} 个对话（JSON）`);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '导出失败');
      }
    },

    clearAllHistory: async () => {
      if (get().streaming) {
        get().showToast('正在生成回复，请稍后再清空历史');
        return;
      }
      try {
        await rpc.clearAllConversations();
        set({ conversations: [], activeId: null, active: null });
        void writeLastConversationId(null);
        get().showToast('已清空本地历史');
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '清空失败');
      }
    },
  };
}
