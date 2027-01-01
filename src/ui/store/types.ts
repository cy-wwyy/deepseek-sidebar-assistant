import type {
  ChatConversation,
  ChatPortResponse,
  ConversationSummary,
  DisplayMode,
  PendingSelection,
  QuoteAttachment,
  ScreenshotAttachment,
  SettingsSavePatch,
  SettingsStatus,
} from '../../core/types';

export type SidebarState = {
  ready: boolean;
  settings: SettingsStatus | null;
  conversations: ConversationSummary[];
  activeId: string | null;
  active: ChatConversation | null;
  draft: string;
  quote: QuoteAttachment | null;
  streaming: boolean;
  requestId: string | null;
  streamConversationId: string | null;
  streamBlockIndex: Record<number, number>;
  toast: string | null;
  screenshot: ScreenshotAttachment | null;
  screenshotLoading: boolean;
  queuedPending: PendingSelection | null;
  focusTick: number;
  handleChatEvent: (message: ChatPortResponse) => Promise<void>;
  handleChatDisconnected: () => Promise<void>;
  init: (options?: {
    restoreActive?: boolean;
    consumePending?: boolean;
  }) => Promise<void>;
  refreshSettings: () => Promise<void>;
  saveSettings: (patch: SettingsSavePatch) => Promise<{ ok: boolean; error?: string }>;
  clearKey: () => Promise<{ ok: boolean; error?: string }>;
  testKey: () => Promise<{ ok: boolean; error?: string }>;
  newChat: () => void;
  selectConversation: (id: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  clearContext: () => Promise<void>;
  setDraft: (value: string) => void;
  clearQuote: () => void;
  send: () => Promise<void>;
  retryAssistant: () => Promise<void>;
  stop: () => void;
  setThinking: (value: boolean) => Promise<void>;
  setSearch: (value: boolean) => Promise<void>;
  setTranslateTarget: (value: string) => Promise<void>;
  setDisplayMode: (value: DisplayMode) => Promise<void>;
  setSelectionToolbar: (value: boolean) => Promise<void>;
  setFloatingIcon: (value: boolean) => Promise<void>;
  setTranslateCode: (value: boolean) => Promise<void>;
  setTranslateContext: (value: boolean) => Promise<void>;
  setTranslateContextChars: (value: number) => Promise<void>;
  takePending: () => Promise<void>;
  applyPending: (pending: PendingSelection) => Promise<void>;
  captureScreenshot: () => Promise<void>;
  removeScreenshot: () => void;
  refreshConversations: () => Promise<void>;
  exportConversationMarkdown: (id: string) => Promise<void>;
  exportAllJson: () => Promise<void>;
  clearAllHistory: () => Promise<void>;
  showToast: (message: string) => void;
};

export type StoreGet = () => SidebarState;
export type StoreSet = (partial: Partial<SidebarState>) => void;
export type StoreContext = { get: StoreGet; set: StoreSet };
