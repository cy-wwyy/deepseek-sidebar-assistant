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

export async function listConversations(): Promise<ConversationSummary[]> {
  const db = await database;
  const all = await db.getAllFromIndex('conversations', 'by-updated');
  return all.reverse().map(({ id, title, createdAt, updatedAt }) => ({
    id,
    title,
    createdAt,
    updatedAt,
  }));
}

export async function getConversation(id: string): Promise<ChatConversation | undefined> {
  const db = await database;
  return db.get('conversations', id);
}

export async function saveConversation(conversation: ChatConversation): Promise<void> {
  const db = await database;
  await db.put('conversations', conversation);
}

export async function getAllConversations(): Promise<ChatConversation[]> {
  const db = await database;
  const all = await db.getAll('conversations');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function clearConversations(): Promise<void> {
  const db = await database;
  await db.clear('conversations');
}

export async function deleteConversation(id: string): Promise<void> {
  const db = await database;
  await db.delete('conversations', id);
}
