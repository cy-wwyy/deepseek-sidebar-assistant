import { useMemo } from 'react';
import * as rpc from '../core/rpc';
import type { ConversationSummary } from '../core/types';
import { useSidebarStore } from '../ui/store';
import {
  IconClose,
  IconPanelLeft,
  IconPlus,
  IconSettings,
  IconTrash,
} from './icons';

function groupConversations(conversations: ConversationSummary[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const day = 24 * 60 * 60 * 1000;
  const groups: { label: string; items: ConversationSummary[] }[] = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '7 天内', items: [] },
    { label: '30 天内', items: [] },
    { label: '更早', items: [] },
  ];

  for (const conversation of conversations) {
    const time = conversation.updatedAt;
    if (time >= today) groups[0]!.items.push(conversation);
    else if (time >= today - day) groups[1]!.items.push(conversation);
    else if (time >= today - 7 * day) groups[2]!.items.push(conversation);
    else if (time >= today - 30 * day) groups[3]!.items.push(conversation);
    else groups[4]!.items.push(conversation);
  }

  return groups.filter((group) => group.items.length > 0);
}

export function Sider({ onClose }: { onClose: () => void }) {
  const conversations = useSidebarStore((state) => state.conversations);
  const activeId = useSidebarStore((state) => state.activeId);
  const streaming = useSidebarStore((state) => state.streaming);
  const newChat = useSidebarStore((state) => state.newChat);
  const selectConversation = useSidebarStore((state) => state.selectConversation);
  const deleteConversation = useSidebarStore((state) => state.deleteConversation);
  const groups = useMemo(() => groupConversations(conversations), [conversations]);

  return (
    <>
      <div className="ds-sider-mask" onClick={onClose} />
      <aside className="ds-sider" aria-label="对话历史">
        <div className="ds-sider-top">
          <div className="ds-app-name">DeepSeek 侧边栏</div>
          <button
            type="button"
            className="ds-icon-button"
            title="收起边栏"
            aria-label="收起边栏"
            onClick={onClose}
          >
            <IconPanelLeft size={14} />
          </button>
        </div>

        <button
          type="button"
          className="ds-new-chat"
          disabled={streaming}
          onClick={() => {
            newChat();
            onClose();
          }}
        >
          <IconPlus size={13} />
          <span>开启新对话</span>
        </button>

        <div className="ds-sider-list">
          {groups.length === 0 ? (
            <div className="ds-sider-empty">还没有对话</div>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="ds-sider-section">
                <div className="ds-sider-section-title">{group.label}</div>
                {group.items.map((conversation) => (
                  <div
                    key={conversation.id}
                    className={`ds-session-item ${
                      conversation.id === activeId ? 'is-active' : ''
                    }`}
                  >
                    <button
                      type="button"
                      className="ds-session-main"
                      title={conversation.title}
                      disabled={streaming}
                      onClick={() => {
                        void selectConversation(conversation.id);
                        onClose();
                      }}
                    >
                      {conversation.title}
                    </button>
                    <button
                      type="button"
                      className="ds-session-delete"
                      title="删除对话"
                      aria-label="删除对话"
                      disabled={streaming}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (window.confirm('永久删除该对话？删除后不可恢复。')) {
                          void deleteConversation(conversation.id);
                        }
                      }}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="ds-sider-bottom">
          <button
            type="button"
            className="ds-settings-entry"
            onClick={() => {
              void rpc.openOptionsPage().catch(() => undefined);
              onClose();
            }}
          >
            <IconSettings size={13} />
            <span>设置</span>
          </button>
        </div>
      </aside>
    </>
  );
}
