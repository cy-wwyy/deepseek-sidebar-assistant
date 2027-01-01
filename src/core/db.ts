import { openDB, type DBSchema } from 'idb';
import type { ChatConversation, ConversationSummary } from './types';

interface SidebarDatabase extends DBSchema {
  conversations: {
    key: string;
    value: ChatConversation;
    indexes: { 'by-updated': number };
  };
}

const database = openDB<SidebarDatabase>('deepseek-sidebar-db', 1, {
  upgrade(db) {
    const store = db.createObjectStore('conversations', { keyPath: 'id' });
    store.createIndex('by-updated', 'updatedAt');
  },
});

/** 所有写操作按顺序串行执行，避免全量保存与消息补丁互相覆盖。 */
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(operation, operation);
  writeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function waitForWrites(): Promise<void> {
  await writeQueue;
}

export async function listConversations(): Promise<ConversationSummary[]> {
  await waitForWrites();
  const db = await database;
  const all = await db.getAllFromIndex('conversations', 'by-updated');
  return all.reverse().map(({ id, title, createdAt, updatedAt }) => ({
    id,
    title,
    createdAt,
    updatedAt,
  }));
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
