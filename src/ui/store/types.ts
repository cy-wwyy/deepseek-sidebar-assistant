import type {
  ChatConversation,
  ChatPortResponse,
  ConversationSearchResult,
  ConversationSummary,
  DisplayMode,
  KnowledgeCard,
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
  /** 最近一次助手回复后生成的推荐追问（最多 3 条）。 */
  followUps: string[];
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
  renameConversation: (
    id: string,
    title: string
  ) => Promise<{ ok: boolean; error?: string }>;
  setConversationPinned: (
    id: string,
    pinned: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  searchConversations: (query: string) => Promise<ConversationSearchResult[]>;
  openConversationPages: (
    urls: string[]
  ) => Promise<{ ok: boolean; error?: string }>;
  clearContext: () => Promise<void>;
  setDraft: (value: string) => void;
  clearQuote: () => void;
  send: () => Promise<void>;
  sendFollowUp: (question: string) => Promise<void>;
  retryAssistant: () => Promise<void>;
  regenerateMessage: (assistantMessageId: string) => Promise<boolean>;
  editUserMessageAndResend: (
    userMessageId: string,
    content: string
  ) => Promise<boolean>;
  rollbackToMessage: (messageId: string) => Promise<boolean>;
  generateKnowledgeCardFromMessage: (
    assistantMessageId: string
  ) => Promise<KnowledgeCard | null>;
  stop: () => void;
  setThinking: (value: boolean) => Promise<void>;
  setSearch: (value: boolean) => Promise<void>;
  setLocalTools: (value: boolean) => Promise<void>;
  setFollowUpSuggestions: (value: boolean) => Promise<void>;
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
  exportBackupJson: () => Promise<void>;
  exportDshZip: () => Promise<void>;
  importBackup: (
    raw: string,
    overwrite: boolean
  ) => Promise<{ ok: boolean; error?: string; message?: string }>;
  clearAllHistory: () => Promise<void>;
  showToast: (message: string) => void;
};

export type StoreGet = () => SidebarState;
export type StoreSet = (partial: Partial<SidebarState>) => void;
export type StoreContext = { get: StoreGet; set: StoreSet };
