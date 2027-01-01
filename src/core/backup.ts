import { sanitizeKnowledgeCard } from './cards';
import { sanitizeExcerpt } from './excerpts';
import type {
  AppMessage,
  ChatConversation,
  Excerpt,
  KnowledgeCard,
  Citation,
  LocalToolUseBlock,
  MessageStatus,
  QuoteAttachment,
  ReplyBlock,
  ScreenshotAttachment,
  ServerToolResultError,
  ServerToolUseBlock,
  SettingsSavePatch,
  SettingsStatus,
  WebFetchToolResultBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from './types';
import {
  sanitizeCustomInstructions,
  sanitizePromptTemplates,
  type PromptTemplate,
} from './prompts';
import type { UiSettings } from './uiSettings';
import { normalizeUsage } from './usage';

export const BACKUP_FORMAT = 'deepseek-sidebar-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_APP_NAME = 'DeepSeek 侧边栏助手';
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export type BackupSettings = {
  thinking: boolean;
  search: boolean;
  localTools: boolean;
  followUpSuggestions: boolean;
  customInstructions: string;
  promptTemplates: PromptTemplate[];
  translateTarget: string;
  ui: UiSettings;
};

export type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  app: typeof BACKUP_APP_NAME;
  settings: BackupSettings;
  conversations: ChatConversation[];
  excerpts: Excerpt[];
  cards: KnowledgeCard[];
};

export type ParsedBackup = {
  conversations: ChatConversation[];
  settings: SettingsSavePatch | null;
  excerpts: Excerpt[];
  cards: KnowledgeCard[];
  invalidConversations: number;
  invalidExcerpts: number;
  invalidCards: number;
  legacy: boolean;
};

export type CreateBackupOptions = {
  excerpts?: Excerpt[];
  cards?: KnowledgeCard[];
  now?: Date;
};

export type ConversationImportPlan = {
  toSave: ChatConversation[];
  overwritten: number;
  skippedExisting: number;
};

export type BackupRestoreResult = {
  imported: number;
  overwritten: number;
  skippedExisting: number;
  invalid: number;
  settingsRestored: boolean;
  excerptsImported: number;
  excerptsOverwritten: number;
  excerptsSkippedExisting: number;
  invalidExcerpts: number;
  cardsImported: number;
  cardsOverwritten: number;
  cardsSkippedExisting: number;
  invalidCards: number;
};

const MESSAGE_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'streaming',
  'done',
  'stopped',
  'error',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/**
 * 生成完整备份（对话 + 非敏感设置）。只读取公开的 SettingsStatus，
 * API Key 不在这份数据里，也不会被写入备份。
 */
export function createBackup(
  conversations: ChatConversation[],
  status: SettingsStatus,
  options: CreateBackupOptions = {}
): BackupFile {
  const now = options.now ?? new Date();
  const excerpts = (options.excerpts ?? [])
    .map((item) => sanitizeExcerpt(item))
    .filter((item): item is Excerpt => item !== null);
  const cards = (options.cards ?? [])
    .map((item) => sanitizeKnowledgeCard(item))
    .filter((item): item is KnowledgeCard => item !== null);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    app: BACKUP_APP_NAME,
    settings: {
      thinking: status.thinking,
      search: status.search,
      localTools: status.localTools !== false,
      followUpSuggestions: status.followUpSuggestions !== false,
      customInstructions: sanitizeCustomInstructions(
        status.customInstructions
      ),
      promptTemplates: sanitizePromptTemplates(status.promptTemplates),
      translateTarget: status.translateTarget,
      ui: {
        displayMode: status.displayMode,
        selectionToolbar: status.selectionToolbar,
        floatingIcon: status.floatingIcon,
        translateCode: status.translateCode,
        translateContext: status.translateContext,
        translateContextChars: status.translateContextChars,
      },
    },
    conversations: conversations.map((conversation) => {
      const { pages: _pages, ...rest } = conversation;
      return rest;
    }),
    excerpts,
    cards,
  };
}

export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2);
}

function sanitizeCitation(value: unknown): Citation | null {
  if (!isRecord(value) || typeof value.url !== 'string' || !value.url.trim()) {
    return null;
  }
  const citation: Citation = {
    type: typeof value.type === 'string' ? value.type : 'citation',
    url: value.url,
    title: typeof value.title === 'string' ? value.title : null,
    cited_text: typeof value.cited_text === 'string' ? value.cited_text : '',
  };
  if (typeof value.encrypted_index === 'string') {
    citation.encrypted_index = value.encrypted_index;
  }
  return citation;
}

function sanitizeSearchItem(
  value: unknown
): WebSearchResult | ServerToolResultError | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  if (value.type === 'web_search_result') {
    if (
      typeof value.url !== 'string' ||
      typeof value.title !== 'string' ||
      typeof value.snippet !== 'string'
    ) {
      return null;
    }
    const result: WebSearchResult = {
      type: 'web_search_result',
      url: value.url,
      title: value.title,
      snippet: value.snippet,
    };
    if (typeof value.site_name === 'string' || value.site_name === null) {
      result.site_name = value.site_name;
    }
    if (typeof value.site_icon === 'string' || value.site_icon === null) {
      result.site_icon = value.site_icon;
    }
    if (typeof value.page_age === 'string' || value.page_age === null) {
      result.page_age = value.page_age;
    }
    if (typeof value.image_url === 'string') {
      result.image_url = value.image_url;
    }
    return result;
  }
  return {
    type: value.type,
    ...(typeof value.error_code === 'string'
      ? { error_code: value.error_code }
      : {}),
  };
}

function sanitizeBlock(value: unknown): ReplyBlock | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  switch (value.type) {
    case 'thinking':
      if (typeof value.thinking !== 'string') return null;
      return {
        type: 'thinking',
        thinking: value.thinking,
        ...(typeof value.signature === 'string'
          ? { signature: value.signature }
          : {}),
      };
    case 'text': {
      if (typeof value.text !== 'string') return null;
      const citations = Array.isArray(value.citations)
        ? value.citations
            .map(sanitizeCitation)
            .filter((item): item is Citation => item !== null)
        : [];
      return citations.length > 0
        ? { type: 'text', text: value.text, citations }
        : { type: 'text', text: value.text };
    }
    case 'server_tool_use': {
      if (
        typeof value.id !== 'string' ||
        !value.id ||
        typeof value.name !== 'string' ||
        !value.name
      ) {
        return null;
      }
      const block: ServerToolUseBlock = {
        type: 'server_tool_use',
        id: value.id,
        name: value.name,
        input: value.input ?? {},
      };
      if (typeof value.kind === 'string') block.kind = value.kind;
      if (value.caller !== undefined) block.caller = value.caller;
      return block;
    }
    case 'tool_use': {
      if (
        typeof value.id !== 'string' ||
        !value.id ||
        typeof value.name !== 'string' ||
        !value.name
      ) {
        return null;
      }
      const block: LocalToolUseBlock = {
        type: 'tool_use',
        id: value.id,
        name: value.name,
        input: value.input ?? {},
      };
      if (typeof value.result === 'string') block.result = value.result;
      if (typeof value.error === 'string') block.error = value.error;
      if (isRecord(value.resultMeta)) {
        block.resultMeta =
          value.resultMeta as LocalToolUseBlock['resultMeta'];
      }
      return block;
    }
    case 'web_search_tool_result': {
      if (
        typeof value.tool_use_id !== 'string' ||
        !Array.isArray(value.content)
      ) {
        return null;
      }
      const content = value.content
        .map(sanitizeSearchItem)
        .filter(
          (item): item is WebSearchResult | ServerToolResultError =>
            item !== null
        );
      const block: WebSearchToolResultBlock = {
        type: 'web_search_tool_result',
        tool_use_id: value.tool_use_id,
        content,
      };
      if (typeof value.kind === 'string') block.kind = value.kind;
      return block;
    }
    case 'web_fetch_tool_result': {
      if (
        typeof value.tool_use_id !== 'string' ||
        !isRecord(value.content) ||
        typeof value.content.type !== 'string'
      ) {
        return null;
      }
      const block: WebFetchToolResultBlock = {
        type: 'web_fetch_tool_result',
        tool_use_id: value.tool_use_id,
        content:
          value.content as unknown as WebFetchToolResultBlock['content'],
      };
      if (typeof value.kind === 'string') block.kind = value.kind;
      if (typeof value.signature === 'string') {
        block.signature = value.signature;
      }
      return block;
    }
    default:
      return null;
  }
}

function sanitizeQuote(value: unknown): QuoteAttachment | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null;
  const page =
    isRecord(value.page) &&
    typeof value.page.title === 'string' &&
    typeof value.page.url === 'string' &&
    value.page.url.trim()
      ? { title: value.page.title, url: value.page.url }
      : undefined;
  return page ? { text: value.text, page } : { text: value.text };
}

function sanitizeScreenshot(value: unknown): ScreenshotAttachment | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.fileId !== 'string' ||
    typeof value.dataUrl !== 'string' ||
    !value.dataUrl.startsWith('data:') ||
    typeof value.mediaType !== 'string' ||
    !value.mediaType ||
    typeof value.name !== 'string'
  ) {
    return null;
  }
  const createdAt = toTimestamp(value.createdAt);
  if (createdAt === null) return null;
  return {
    id: value.id,
    fileId: value.fileId,
    dataUrl: value.dataUrl,
    mediaType: value.mediaType,
    name: value.name,
    createdAt,
  };
}

function sanitizeMeta(value: unknown): AppMessage['meta'] | undefined {
  if (!isRecord(value)) return undefined;
  const meta: NonNullable<AppMessage['meta']> = {};
  if (typeof value.model === 'string') meta.model = value.model;
  if (typeof value.thinking === 'boolean') meta.thinking = value.thinking;
  if (typeof value.search === 'boolean') meta.search = value.search;
  if (typeof value.stopReason === 'string') meta.stopReason = value.stopReason;
  const usage = normalizeUsage(value.usage);
  if (usage) meta.usage = usage;
  if (
    typeof value.toolRounds === 'number' &&
    Number.isInteger(value.toolRounds) &&
    value.toolRounds >= 0
  ) {
    meta.toolRounds = value.toolRounds;
  }
  if (
    typeof value.toolCalls === 'number' &&
    Number.isInteger(value.toolCalls) &&
    value.toolCalls >= 0
  ) {
    meta.toolCalls = value.toolCalls;
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function sanitizeMessage(value: unknown): AppMessage | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    !value.id ||
    value.id.length > 200 ||
    (value.role !== 'user' && value.role !== 'assistant') ||
    typeof value.content !== 'string'
  ) {
    return null;
  }
  const createdAt = toTimestamp(value.createdAt);
  if (createdAt === null) return null;

  const blocks = Array.isArray(value.blocks)
    ? value.blocks
        .map(sanitizeBlock)
        .filter((block): block is ReplyBlock => block !== null)
    : [];
  const message: AppMessage = {
    id: value.id,
    role: value.role,
    content: value.content,
    blocks,
    createdAt,
  };
  if (typeof value.apiContent === 'string') {
    message.apiContent = value.apiContent;
  }
  const quote = sanitizeQuote(value.quote);
  if (quote) message.quote = quote;
  if (Array.isArray(value.images)) {
    const images = value.images
      .map(sanitizeScreenshot)
      .filter((image): image is ScreenshotAttachment => image !== null);
    if (images.length > 0) message.images = images;
  }
  if (typeof value.status === 'string' && MESSAGE_STATUSES.has(value.status)) {
    message.status = value.status as MessageStatus;
  }
  if (typeof value.error === 'string' && value.error) {
    message.error = value.error;
  }
  const meta = sanitizeMeta(value.meta);
  if (meta) message.meta = meta;
  return message;
}

function sanitizeConversation(value: unknown): ChatConversation | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    value.id.length > 200 ||
    typeof value.title !== 'string' ||
    !Array.isArray(value.messages)
  ) {
    return null;
  }
  const createdAt = toTimestamp(value.createdAt);
  const updatedAt = toTimestamp(value.updatedAt);
  if (createdAt === null || updatedAt === null) return null;

  const messages: AppMessage[] = [];
  const messageIds = new Set<string>();
  for (const rawMessage of value.messages) {
    const message = sanitizeMessage(rawMessage);
    if (!message || messageIds.has(message.id)) return null;
    messageIds.add(message.id);
    messages.push(message);
  }
  return {
    id: value.id,
    title: value.title,
    createdAt,
    updatedAt,
    messages,
    ...(value.pinned === true ? { pinned: true } : {}),
  };
}

function parseSettingsPatch(value: unknown): SettingsSavePatch | null {
  if (!isRecord(value)) return null;
  const patch: SettingsSavePatch = {};
  if (typeof value.thinking === 'boolean') patch.thinking = value.thinking;
  if (typeof value.search === 'boolean') patch.search = value.search;
  if (typeof value.localTools === 'boolean') {
    patch.localTools = value.localTools;
  }
  if (typeof value.followUpSuggestions === 'boolean') {
    patch.followUpSuggestions = value.followUpSuggestions;
  }
  if (typeof value.customInstructions === 'string') {
    patch.customInstructions = sanitizeCustomInstructions(
      value.customInstructions
    );
  }
  if (Array.isArray(value.promptTemplates)) {
    patch.promptTemplates = sanitizePromptTemplates(value.promptTemplates);
  }
  if (typeof value.translateTarget === 'string') {
    const target = value.translateTarget.trim();
    if (target) patch.translateTarget = target;
  }
  if (isRecord(value.ui)) {
    const ui = value.ui;
    if (ui.displayMode === 'sidepanel' || ui.displayMode === 'floating') {
      patch.displayMode = ui.displayMode;
    }
    if (typeof ui.selectionToolbar === 'boolean') {
      patch.selectionToolbar = ui.selectionToolbar;
    }
    if (typeof ui.floatingIcon === 'boolean') {
      patch.floatingIcon = ui.floatingIcon;
    }
    if (typeof ui.translateCode === 'boolean') {
      patch.translateCode = ui.translateCode;
    }
    if (typeof ui.translateContext === 'boolean') {
      patch.translateContext = ui.translateContext;
    }
    if (
      typeof ui.translateContextChars === 'number' &&
      Number.isFinite(ui.translateContextChars)
    ) {
      patch.translateContextChars = ui.translateContextChars;
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * 解析并校验备份文件。支持当前完整备份格式，也兼容旧版“导出全部（JSON）”
 * 产生的只有 conversations 的文件。无效会话会被跳过并计数，顶层结构错误直接抛出。
 * 备份里的 apiKey 等未知字段一律忽略，不会进入可恢复设置。
 */
export function parseBackupFile(
  raw: string,
  maxBytes: number = MAX_BACKUP_BYTES
): ParsedBackup {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('备份文件为空');
  }
  if (
    raw.length > maxBytes ||
    new TextEncoder().encode(raw).byteLength > maxBytes
  ) {
    throw new Error(
      `备份文件过大（最大 ${Math.max(1, Math.floor(maxBytes / 1024 / 1024))} MB）`
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!isRecord(parsed)) {
    throw new Error('备份文件格式无效');
  }

  const hasFormat = 'format' in parsed;
  if (hasFormat) {
    if (parsed.format !== BACKUP_FORMAT) {
      throw new Error('不是本扩展的备份文件');
    }
    if (parsed.version !== BACKUP_VERSION) {
      throw new Error('不支持的备份版本');
    }
  } else if (
    parsed.app !== BACKUP_APP_NAME ||
    !Array.isArray(parsed.conversations)
  ) {
    throw new Error('不是本扩展的备份文件');
  }

  if (!Array.isArray(parsed.conversations)) {
    throw new Error('备份文件缺少对话列表');
  }
  const settings = hasFormat ? parseSettingsPatch(parsed.settings) : null;
  const conversations: ChatConversation[] = [];
  const seenIds = new Set<string>();
  let invalidConversations = 0;
  for (const item of parsed.conversations) {
    const conversation = sanitizeConversation(item);
    if (!conversation || seenIds.has(conversation.id)) {
      invalidConversations += 1;
      continue;
    }
    seenIds.add(conversation.id);
    conversations.push(conversation);
  }
  const excerpts: Excerpt[] = [];
  const seenExcerptIds = new Set<string>();
  let invalidExcerpts = 0;
  if (Array.isArray(parsed.excerpts)) {
    for (const item of parsed.excerpts) {
      const excerpt = sanitizeExcerpt(item);
      if (!excerpt || seenExcerptIds.has(excerpt.id)) {
        invalidExcerpts += 1;
        continue;
      }
      seenExcerptIds.add(excerpt.id);
      excerpts.push(excerpt);
    }
  } else if (parsed.excerpts !== undefined) {
    invalidExcerpts += 1;
  }
  const cards: KnowledgeCard[] = [];
  const seenCardIds = new Set<string>();
  let invalidCards = 0;
  if (Array.isArray(parsed.cards)) {
    for (const item of parsed.cards) {
      const card = sanitizeKnowledgeCard(item);
      if (!card || seenCardIds.has(card.id)) {
        invalidCards += 1;
        continue;
      }
      seenCardIds.add(card.id);
      cards.push(card);
    }
  } else if (parsed.cards !== undefined) {
    invalidCards += 1;
  }
  if (
    conversations.length === 0 &&
    excerpts.length === 0 &&
    cards.length === 0 &&
    settings === null
  ) {
    throw new Error('备份文件中没有可导入的对话、摘录、知识卡片或设置');
  }
  return {
    conversations,
    settings,
    excerpts,
    cards,
    invalidConversations,
    invalidExcerpts,
    invalidCards,
    legacy: !hasFormat,
  };
}

/** 根据本机已有会话 ID 决定导入哪些会话：默认保留本机同 ID 会话。 */
export function planConversationImport(
  conversations: ChatConversation[],
  existingIds: ReadonlySet<string>,
  overwrite: boolean
): ConversationImportPlan {
  const toSave: ChatConversation[] = [];
  let overwritten = 0;
  let skippedExisting = 0;
  for (const conversation of conversations) {
    if (existingIds.has(conversation.id)) {
      if (!overwrite) {
        skippedExisting += 1;
        continue;
      }
      overwritten += 1;
    }
    toSave.push(conversation);
  }
  return { toSave, overwritten, skippedExisting };
}
