import { create } from 'zustand';
import { createAttachmentActions } from './store/attachmentActions';
import { createChatActions } from './store/chatActions';
import { createConversationActions } from './store/conversationActions';
import { createSettingsActions } from './store/settingsActions';
import type { SidebarState } from './store/types';

export type { SidebarState } from './store/types';

export const useSidebarStore = create<SidebarState>((set, get) => {
  const context = { set, get };
  return {
    ready: false,
    settings: null,
    conversations: [],
    activeId: null,
    active: null,
    draft: '',
    quote: null,
    streaming: false,
    requestId: null,
    streamConversationId: null,
    streamBlockIndex: {},
    toast: null,
    followUps: [],
    screenshot: null,
    screenshotLoading: false,
    queuedPending: null,
    focusTick: 0,
    ...createChatActions(context),
    ...createConversationActions(context),
    ...createSettingsActions(context),
    ...createAttachmentActions(context),
    showToast: (message) => {
      set({ toast: message });
      window.setTimeout(() => {
        if (get().toast === message) {
          set({ toast: null });
        }
      }, 2800);
    },
  };
});
