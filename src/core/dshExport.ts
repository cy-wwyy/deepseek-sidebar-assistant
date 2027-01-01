import { formatQuoteForApi } from './page';
import type {
  AppMessage,
  ChatConversation,
  ReplyBlock,
  ScreenshotAttachment,
} from './types';
import { createStoredZip, type ZipEntryInput } from './zip';

/** DSH（DeepSeek Harness）“导入 DeepSeek 会话”接受的导出格式版本。 */
export const DSH_EXPORT_FORMAT_VERSION = 3;
/** DSH 单次导入默认最多写入最近更新的会话数。 */
export const DSH_MAX_SESSIONS = 1000;

export type DshExportResult = {
  zip: Uint8Array;
  filename: string;
  conversationCount: number;
  skippedConversations: number;
  imageCount: number;
  syntheticImageCount: number;
};

type DshFileEntry = {
  id: string;
  file_name: string;
  file_size: number;
  is_image: boolean;
  export_path: string | null;
};

type DshUserFragment =
  | { type: 'REQUEST'; content: string }
  | { type: 'FILE'; files: DshFileEntry[] };

type DshAssistantFragment =
  | { type: 'THINK'; content: string }
  | { type: 'RESPONSE'; content: string }
  | { type: 'READ_LINK'; results: Array<{ url: string; title?: string }> };

type DshFragment = DshUserFragment | DshAssistantFragment;

type DshMessage = {
  id: number;
  parent_id: number | null;
  role: 'USER' | 'ASSISTANT';
  status: string;
  inserted_at: string;
  fragments: DshFragment[];
};

type DshSessionFile = {
  id: string;
  title: string | null;
  current_message_id: number;
  inserted_at: string;
  messages: DshMessage[];
};

type DshIndexRow = {
  id: string;
  inserted_at: string;
  updated_at: string;
};

function encoder(): TextEncoder {
  return new TextEncoder();
}

function jsonBytes(value: unknown): Uint8Array {
  return encoder().encode(JSON.stringify(value));
}

function safeTime(value: number, fallback = 0): number {
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Math.round(value), 8_640_000_000_000_000);
}

function isoTime(value: number, fallback = 0): string {
  return new Date(safeTime(value, fallback)).toISOString();
}

function mapAssistantStatus(status: AppMessage['status']): string {
  if (status === 'done' || status === undefined) return 'FINISHED';
  if (status === 'stopped') return 'INCOMPLETE';
  if (status === 'error') return 'FAILED';
  return 'INCOMPLETE';
}

function requestText(message: AppMessage): string {
  if (typeof message.apiContent === 'string' && message.apiContent.trim()) {
    return message.apiContent;
  }
  if (message.quote) {
    return formatQuoteForApi(message.content, message.quote);
  }
  return message.content;
}

function collectCitationLinks(
  blocks: ReplyBlock[]
): Array<{ url: string; title?: string }> {
  const seen = new Set<string>();
  const results: Array<{ url: string; title?: string }> = [];
  for (const block of blocks) {
    if (block.type !== 'text') continue;
    for (const citation of block.citations ?? []) {
      const url = typeof citation.url === 'string' ? citation.url.trim() : '';
      if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      const title =
        typeof citation.title === 'string' ? citation.title.trim() : '';
      results.push(title ? { url, title } : { url });
    }
  }
  return results;
}

function mediaTypeExtension(mediaType: string): string | null {
  switch (mediaType.trim().toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return null;
  }
}

function decodeImageDataUrl(
  value: string
): { bytes: Uint8Array; mediaType: string } | null {
  const match = /^data:([^;]+);base64,([\s\S]+)$/i.exec(value.trim());
  if (!match) return null;
  const mediaType = (match[1] ?? '').trim().toLowerCase();
  const payload = (match[2] ?? '').replace(/\s+/g, '');
  if (!payload) return null;
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return { bytes, mediaType };
  } catch {
    return null;
  }
}

function sanitizeImageName(name: string | undefined, extension: string | null): string {
  const raw = (name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  let base = raw;
  if (extension) {
    base = base.replace(/\.(png|jpe?g|webp|gif)$/i, '');
  }
  base = base.replace(/^\.+/, '').slice(0, 60) || 'image';
  if (extension) return `${base}.${extension}`;
  return raw ? base : 'image';
}

function imageFileId(): string {
  const source = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (source && typeof source.randomUUID === 'function') {
    try {
      return source.randomUUID().toLowerCase();
    } catch {
      // fall back below
    }
  }
  const hex = '0123456789abcdef';
  let value = '';
  for (let index = 0; index < 32; index += 1) {
    value += hex[Math.floor(Math.random() * 16)] ?? '0';
  }
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function buildImageEntries(
  safeConversationId: string,
  images: ScreenshotAttachment[],
  imageEntries: ZipEntryInput[]
): { files: DshFileEntry[]; imageCount: number; syntheticImageCount: number } {
  const files: DshFileEntry[] = [];
  let imageCount = 0;
  let syntheticImageCount = 0;
  for (const image of images) {
    const fileId = imageFileId();
    const decoded = decodeImageDataUrl(image.dataUrl);
    const extension = decoded ? mediaTypeExtension(decoded.mediaType) : null;
    if (decoded && extension) {
      const fileName = sanitizeImageName(image.name, extension);
      const exportPath = `chat_sessions/${safeConversationId}_files/${fileId}_${fileName}`;
      imageEntries.push({ name: exportPath, data: decoded.bytes });
      files.push({
        id: fileId,
        file_name: fileName,
        file_size: decoded.bytes.length,
        is_image: true,
        export_path: exportPath,
      });
      imageCount += 1;
    } else {
      const fileName = sanitizeImageName(
        image.name,
        mediaTypeExtension(decoded?.mediaType ?? image.mediaType)
      );
      files.push({
        id: fileId,
        file_name: fileName,
        file_size: decoded?.bytes.length ?? 0,
        is_image: true,
        export_path: null,
      });
      syntheticImageCount += 1;
    }
  }
  return { files, imageCount, syntheticImageCount };
}

function baseConversationId(id: string, index: number): string {
  const cleaned = id
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || `chat-${index + 1}`;
}

function uniqueConversationId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  const id = `${base}-${suffix}`;
  used.add(id);
  return id;
}

function buildTurnMessages(
  conversation: ChatConversation,
  safeId: string,
  imageEntries: ZipEntryInput[]
): {
  messages: DshMessage[];
  imageCount: number;
  syntheticImageCount: number;
} {
  const messages: DshMessage[] = [];
  let imageCount = 0;
  let syntheticImageCount = 0;
  let lastTime = safeTime(conversation.createdAt, 0);
  const appendMessage = (
    role: 'USER' | 'ASSISTANT',
    status: string,
    insertedAt: number,
    fragments: DshFragment[]
  ) => {
    const id = messages.length;
    const time = Math.max(lastTime, safeTime(insertedAt, lastTime));
    lastTime = time;
    messages.push({
      id,
      parent_id: id === 0 ? null : id - 1,
      role,
      status,
      inserted_at: isoTime(time),
      fragments,
    });
  };

  for (
    let index = 0;
    index < conversation.messages.length;
    index += 1
  ) {
    const message = conversation.messages[index];
    if (!message || message.role !== 'user') continue;
    const next = conversation.messages[index + 1];
    const reply = next?.role === 'assistant' ? next : undefined;
    if (reply) index += 1;

    const userFragments: DshFragment[] = [
      { type: 'REQUEST', content: requestText(message) },
    ];
    if (message.images && message.images.length > 0) {
      const built = buildImageEntries(
        safeId,
        message.images,
        imageEntries
      );
      imageCount += built.imageCount;
      syntheticImageCount += built.syntheticImageCount;
      userFragments.push({ type: 'FILE', files: built.files });
    }
    appendMessage('USER', 'FINISHED', message.createdAt, userFragments);

    if (!reply) continue;
    const assistantFragments: DshFragment[] = [];
    let hasText = false;
    for (const block of reply.blocks ?? []) {
      if (block.type === 'thinking') {
        if (block.thinking) {
          assistantFragments.push({ type: 'THINK', content: block.thinking });
        }
      } else if (block.type === 'text') {
        if (block.text) {
          assistantFragments.push({ type: 'RESPONSE', content: block.text });
          hasText = true;
        }
      }
    }
    if (!hasText && reply.content) {
      assistantFragments.push({ type: 'RESPONSE', content: reply.content });
    }
    const links = collectCitationLinks(reply.blocks ?? []);
    if (links.length > 0) {
      assistantFragments.push({ type: 'READ_LINK', results: links });
    }
    appendMessage(
      'ASSISTANT',
      mapAssistantStatus(reply.status),
      reply.createdAt,
      assistantFragments
    );
  }
  return { messages, imageCount, syntheticImageCount };
}

/**
 * 把插件会话转换为 DSH 官方导入器（deepseek-chat-import）接受的
 * deepseek_data-*.zip（export_format_version 3）。
 *
 * 映射规则：用户提问 -> REQUEST（带引用/页面上下文时使用 apiContent）；
 * 用户截图 -> FILE 片段与 chat_sessions/{id}_files/ 图片条目；
 * 思考 -> THINK；回答文本 -> RESPONSE；引用来源 -> READ_LINK。
 * 页面工具调用过程不会导出，只保留最终可见对话。
 */
export function buildDshExport(
  conversations: ChatConversation[],
  now: Date = new Date()
): DshExportResult {
  const usedIds = new Set<string>();
  const conversationEntries: ZipEntryInput[] = [];
  const imageEntries: ZipEntryInput[] = [];
  const indexRows: DshIndexRow[] = [];
  let conversationCount = 0;
  let skippedConversations = 0;
  let imageCount = 0;
  let syntheticImageCount = 0;

  conversations.forEach((conversation, index) => {
    const safeId = uniqueConversationId(
      baseConversationId(conversation.id, index),
      usedIds
    );
    const {
      messages,
      imageCount: turnImages,
      syntheticImageCount: turnSynthetic,
    } = buildTurnMessages(conversation, safeId, imageEntries);
    if (messages.length === 0) {
      skippedConversations += 1;
      return;
    }
    imageCount += turnImages;
    syntheticImageCount += turnSynthetic;
    const createdAt = safeTime(conversation.createdAt, 0);
    const updatedAt = Math.max(
      createdAt,
      safeTime(conversation.updatedAt, createdAt)
    );
    const title = conversation.title.trim()
      ? conversation.title
      : null;
    const session: DshSessionFile = {
      id: safeId,
      title,
      current_message_id: messages.length - 1,
      inserted_at: isoTime(createdAt),
      messages,
    };
    conversationEntries.push({
      name: `chat_sessions/${safeId}.json`,
      data: jsonBytes(session),
    });
    indexRows.push({
      id: safeId,
      inserted_at: isoTime(createdAt),
      updated_at: isoTime(updatedAt),
    });
    conversationCount += 1;
  });

  const entries: ZipEntryInput[] = [
    {
      name: 'manifest.json',
      data: jsonBytes({ export_format_version: DSH_EXPORT_FORMAT_VERSION }),
    },
    {
      name: 'chat_session_index.json',
      data: jsonBytes(indexRows),
    },
    ...conversationEntries,
    ...imageEntries,
  ];
  const date = now.toISOString().slice(0, 10);
  return {
    zip: createStoredZip(entries, now),
    filename: `deepseek_data-${date}.zip`,
    conversationCount,
    skippedConversations,
    imageCount,
    syntheticImageCount,
  };
}
