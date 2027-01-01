import { openDB, type DBSchema } from 'idb';
import { planConversationImport } from './backup';
import { applyCardReview, planCardImport, sortCards } from './cards';
import {
  sortConversationSummaries,
  toConversationSummary,
} from './conversationList';
import {
  applyExcerptPageMetadata,
  planExcerptImport,
  sortExcerpts,
} from './excerpts';
import { createSerialQueue } from './serialQueue';
import type {
  ChatConversation,
  ConversationSummary,
  Excerpt,
  ExcerptAddResult,
  KnowledgeCard,
} from './types';

interface SidebarDatabase extends DBSchema {
  conversations: {
    key: string;
    value: ChatConversation;
    indexes: { 'by-updated': number };
  };
  excerpts: {
    key: string;
    value: Excerpt;
    indexes: { 'by-page': string };
  };
  cards: {
    key: string;
    value: KnowledgeCard;
  };
}

const database = openDB<SidebarDatabase>('deepseek-sidebar-db', 3, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      const store = db.createObjectStore('conversations', { keyPath: 'id' });
      store.createIndex('by-updated', 'updatedAt');
    }
    if (oldVersion < 2) {
      const excerpts = db.createObjectStore('excerpts', { keyPath: 'id' });
      excerpts.createIndex('by-page', 'pageKey');
    }
    if (oldVersion < 3) {
      db.createObjectStore('cards', { keyPath: 'id' });
    }
  },
});

/** 所有写操作按顺序串行执行，避免全量保存与消息补丁互相覆盖。 */
const writes = createSerialQueue();

const enqueue = writes.enqueue;
const waitForWrites = writes.idle;

export async function listConversations(): Promise<ConversationSummary[]> {
  await waitForWrites();
  const db = await database;
  const all = await db.getAllFromIndex('conversations', 'by-updated');
  return sortConversationSummaries(all.map(toConversationSummary));
}

export async function getConversation(
  id: string
): Promise<ChatConversation | undefined> {
  await waitForWrites();
  const db = await database;
  return db.get('conversations', id);
}

export function saveConversation(conversation: ChatConversation): Promise<void> {
  return enqueue(async () => {
    const db = await database;
    await db.put('conversations', conversation);
  });
}

/** 读取-修改-写回单个会话；会话不存在时返回 false。 */
export function updateConversation(
  id: string,
  updater: (conversation: ChatConversation) => ChatConversation
): Promise<boolean> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('conversations', id);
    if (!current) return false;
    const next = updater(current);
    await db.put('conversations', next);
    return true;
  });
}

export async function getAllConversations(): Promise<ChatConversation[]> {
  await waitForWrites();
  const db = await database;
  const all = await db.getAll('conversations');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 批量导入会话；默认与已有历史合并（跳过同 ID 会话），overwrite 为 true 时覆盖。
 * 作为一个串行操作执行，避免与正在进行的保存/补丁写互相覆盖。
 */
export function importConversations(
  conversations: ChatConversation[],
  overwrite: boolean
): Promise<{
  imported: number;
  overwritten: number;
  skippedExisting: number;
}> {
  return enqueue(async () => {
    const db = await database;
    const existingIds = new Set(await db.getAllKeys('conversations'));
    const plan = planConversationImport(conversations, existingIds, overwrite);
    for (const conversation of plan.toSave) {
      await db.put('conversations', conversation);
    }
    return {
      imported: plan.toSave.length,
      overwritten: plan.overwritten,
      skippedExisting: plan.skippedExisting,
    };
  });
}

export function clearConversations(): Promise<void> {
  return enqueue(async () => {
    const db = await database;
    await db.clear('conversations');
  });
}

export function deleteConversation(id: string): Promise<void> {
  return enqueue(async () => {
    const db = await database;
    await db.delete('conversations', id);
  });
}

export async function listExcerpts(): Promise<Excerpt[]> {
  await waitForWrites();
  const db = await database;
  const all = await db.getAll('excerpts');
  return sortExcerpts(all);
}

export type AddExcerptInput = {
  id: string;
  text: string;
  page: { title: string; url: string; pageKey: string };
  now: number;
};

/**
 * 新增摘录；同页面（pageKey）且原文完全相同的摘录直接复用已有记录，
 * 不重复写入。后续笔记会追加到这条记录的 notes 列表中。
 */
export function addExcerpt(input: AddExcerptInput): Promise<ExcerptAddResult> {
  return enqueue(async () => {
    const db = await database;
    const candidates = await db.getAllFromIndex(
      'excerpts',
      'by-page',
      input.page.pageKey
    );
    const existing = candidates.find((item) => item.text === input.text);
    if (existing) {
      const refreshed = applyExcerptPageMetadata(existing, input.page);
      if (refreshed !== existing) {
        const updated: Excerpt = {
          ...refreshed,
          updatedAt: Math.max(existing.updatedAt, input.now),
        };
        await db.put('excerpts', updated);
        return { excerpt: updated, created: false };
      }
      return { excerpt: existing, created: false };
    }
    const excerpt: Excerpt = {
      id: input.id,
      text: input.text,
      notes: [],
      page: { title: input.page.title, url: input.page.url },
      pageKey: input.page.pageKey,
      createdAt: input.now,
      updatedAt: input.now,
    };
    await db.put('excerpts', excerpt);
    return { excerpt, created: true };
  });
}

export function addExcerptNote(
  excerptId: string,
  note: { id: string; text: string; now: number }
): Promise<Excerpt | null> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('excerpts', excerptId);
    if (!current) return null;
    const next: Excerpt = {
      ...current,
      notes: [
        ...current.notes,
        { id: note.id, text: note.text, createdAt: note.now },
      ],
      updatedAt: Math.max(current.updatedAt, note.now),
    };
    await db.put('excerpts', next);
    return next;
  });
}

export function updateExcerptNote(
  excerptId: string,
  noteId: string,
  text: string,
  now: number
): Promise<Excerpt | null> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('excerpts', excerptId);
    if (!current) return null;
    if (!current.notes.some((note) => note.id === noteId)) return null;
    const next: Excerpt = {
      ...current,
      notes: current.notes.map((note) =>
        note.id === noteId ? { ...note, text } : note
      ),
      updatedAt: Math.max(current.updatedAt, now),
    };
    await db.put('excerpts', next);
    return next;
  });
}

export function deleteExcerptNote(
  excerptId: string,
  noteId: string,
  now: number
): Promise<Excerpt | null> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('excerpts', excerptId);
    if (!current) return null;
    if (!current.notes.some((note) => note.id === noteId)) {
      return current;
    }
    const next: Excerpt = {
      ...current,
      notes: current.notes.filter((note) => note.id !== noteId),
      updatedAt: Math.max(current.updatedAt, now),
    };
    await db.put('excerpts', next);
    return next;
  });
}

export function deleteExcerpt(id: string): Promise<boolean> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('excerpts', id);
    if (!current) return false;
    await db.delete('excerpts', id);
    return true;
  });
}

export function importExcerpts(
  excerpts: Excerpt[],
  overwrite: boolean
): Promise<{
  imported: number;
  overwritten: number;
  skippedExisting: number;
}> {
  return enqueue(async () => {
    const db = await database;
    const existing = await db.getAll('excerpts');
    const plan = planExcerptImport(existing, excerpts, overwrite);
    for (const operation of plan.operations) {
      if (operation.type === 'delete') {
        await db.delete('excerpts', operation.id);
      } else {
        await db.put('excerpts', operation.excerpt);
      }
    }
    return {
      imported: plan.imported,
      overwritten: plan.overwritten,
      skippedExisting: plan.skippedExisting,
    };
  });
}


export async function listCards(): Promise<KnowledgeCard[]> {
  await waitForWrites();
  const db = await database;
  const all = await db.getAll('cards');
  return sortCards(all, 'updated');
}

export function addCard(card: KnowledgeCard): Promise<void> {
  return enqueue(async () => {
    const db = await database;
    await db.put('cards', card);
  });
}

export function updateCard(
  id: string,
  updater: (card: KnowledgeCard) => KnowledgeCard
): Promise<KnowledgeCard | null> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('cards', id);
    if (!current) return null;
    const next = updater(current);
    await db.put('cards', next);
    return next;
  });
}

export function reviewCard(
  id: string,
  remembered: boolean,
  now: number
): Promise<KnowledgeCard | null> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('cards', id);
    if (!current) return null;
    const next = applyCardReview(current, remembered, now);
    await db.put('cards', next);
    return next;
  });
}

export function deleteCard(id: string): Promise<boolean> {
  return enqueue(async () => {
    const db = await database;
    const current = await db.get('cards', id);
    if (!current) return false;
    await db.delete('cards', id);
    return true;
  });
}

export function importCards(
  cards: KnowledgeCard[],
  overwrite: boolean
): Promise<{
  imported: number;
  overwritten: number;
  skippedExisting: number;
}> {
  return enqueue(async () => {
    const db = await database;
    const existing = await db.getAll('cards');
    const plan = planCardImport(existing, cards, overwrite);
    for (const operation of plan.operations) {
      await db.put('cards', operation.card);
    }
    return {
      imported: plan.imported,
      overwritten: plan.overwritten,
      skippedExisting: plan.skippedExisting,
    };
  });
}
