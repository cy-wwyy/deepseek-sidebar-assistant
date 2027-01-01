import { useEffect, useRef, useState } from 'react';
import type { AppMessage } from '../core/types';
import { useSidebarStore } from '../ui/store';
import { IconChevronDown } from './icons';
import { MessageView } from './MessageView';

/** 只有真正回到底部（而不是“接近底部”）才恢复自动跟随。 */
const AT_BOTTOM_EPSILON_PX = 8;

export function MessageList({
  messages,
  streaming,
  highlightedMessageId,
}: {
  messages: AppMessage[];
  streaming: boolean;
  highlightedMessageId?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const lastUserIdRef = useRef<string | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const programmaticUntilRef = useRef(0);
  const wasStreamingRef = useRef(streaming);
  const [following, setFollowing] = useState(true);
  const retryAssistant = useSidebarStore((state) => state.retryAssistant);
  const regenerateMessage = useSidebarStore((state) => state.regenerateMessage);
  const editUserMessageAndResend = useSidebarStore(
    (state) => state.editUserMessageAndResend
  );
  const rollbackToMessage = useSidebarStore((state) => state.rollbackToMessage);
  const generateKnowledgeCardFromMessage = useSidebarStore(
    (state) => state.generateKnowledgeCardFromMessage
  );

  const pauseFollow = () => {
    if (!followingRef.current) return;
    followingRef.current = false;
    setFollowing(false);
  };

  const resumeFollow = () => {
    if (followingRef.current) return;
    followingRef.current = true;
    setFollowing(true);
  };

  const scrollToBottom = (smooth = false) => {
    const element = containerRef.current;
    if (!element) return;
    // 程序化滚动期间忽略由动画触发的 scroll 事件，避免误判为用户上滑。
    programmaticUntilRef.current = Date.now() + (smooth ? 600 : 100);
    if (smooth) {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    } else {
      element.scrollTop = element.scrollHeight;
    }
  };

  useEffect(() => {
    // 新一轮生成（发送或重试）开始时恢复跟随最新内容。
    if (streaming && !wasStreamingRef.current) {
      followingRef.current = true;
      setFollowing(true);
    }
    wasStreamingRef.current = streaming;
  }, [streaming]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    // 新发出一条用户消息时，无论之前是否暂停，都回到“跟随最新”。
    const lastUserMessage = [...messages]
      .reverse()
      .find((message) => message.role === 'user');
    const lastUserId = lastUserMessage?.id ?? null;
    if (lastUserIdRef.current !== lastUserId) {
      lastUserIdRef.current = lastUserId;
      followingRef.current = true;
      setFollowing(true);
    }

    if (!followingRef.current) return;

    // 用户正在选中消息内容准备复制时，不要把选区拉走。
    const selection = window.getSelection();
    if (
      selection &&
      !selection.isCollapsed &&
      selection.toString().trim() &&
      selection.anchorNode &&
      element.contains(selection.anchorNode)
    ) {
      pauseFollow();
      return;
    }

    programmaticUntilRef.current = Date.now() + 100;
    element.scrollTop = element.scrollHeight;
  }, [messages, streaming]);

  useEffect(() => {
    if (!highlightedMessageId) return;
    const container = containerRef.current;
    if (!container) return;
    const target = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-id]')
    ).find((element) => element.dataset.messageId === highlightedMessageId);
    if (!target) return;
    followingRef.current = false;
    setFollowing(false);
    programmaticUntilRef.current = Date.now() + 600;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop =
      container.scrollTop +
      (targetRect.top - containerRect.top) -
      Math.max(12, (container.clientHeight - targetRect.height) / 2);
    container.scrollTo({
      top: Math.max(0, nextTop),
      behavior: 'smooth',
    });
  }, [highlightedMessageId]);

  return (
    <div className="ds-messages-region">
      <div
        className="ds-messages"
        ref={containerRef}
        tabIndex={0}
        role="log"
        aria-label="对话消息"
        onKeyDown={(event) => {
          if (
            ['PageUp', 'ArrowUp', 'Home', 'ArrowLeft'].includes(event.key) &&
            containerRef.current &&
            containerRef.current.scrollHeight > containerRef.current.clientHeight + 1
          ) {
            pauseFollow();
          }
        }}
        onScroll={() => {
          const element = containerRef.current;
          if (!element) return;
          const distance =
            element.scrollHeight - element.scrollTop - element.clientHeight;
          if (distance <= AT_BOTTOM_EPSILON_PX) {
            resumeFollow();
            return;
          }
          // 键盘翻页、拖动滚动条等任何用户造成的滚动都会触发这里，
          // 程序化滚动（自动跟随 / 回到底部动画）由时间窗口豁免。
          if (
            Date.now() > programmaticUntilRef.current &&
            element.scrollHeight > element.clientHeight + 1
          ) {
            pauseFollow();
          }
        }}
        onWheel={(event) => {
          const element = containerRef.current;
          if (
            element &&
            event.deltaY < 0 &&
            element.scrollHeight > element.clientHeight + 1
          ) {
            pauseFollow();
          }
        }}
        onTouchStart={(event) => {
          touchStartYRef.current = event.touches[0]?.clientY ?? null;
        }}
        onTouchMove={(event) => {
          const element = containerRef.current;
          const startY = touchStartYRef.current;
          const currentY = event.touches[0]?.clientY;
          if (
            element &&
            startY !== null &&
            currentY !== undefined &&
            currentY > startY + 4 &&
            element.scrollHeight > element.clientHeight + 1
          ) {
            pauseFollow();
          }
        }}
        onTouchEnd={() => {
          touchStartYRef.current = null;
        }}
      >
        <div className="ds-messages-inner">
          {messages.map((message, index) => {
            const isLast = index === messages.length - 1;
            const trailing = messages.length - 1 - index;
            const canRollback = !streaming && !isLast;
            const canRegenerate =
              !streaming &&
              message.role === 'assistant' &&
              message.status !== 'error' &&
              index > 0 &&
              messages[index - 1]?.role === 'user';
            const isUser = message.role === 'user';
            return (
              <MessageView
                key={message.id}
                message={message}
                streaming={streaming}
                searchHighlighted={message.id === highlightedMessageId}
                canRollback={canRollback}
                canRegenerate={canRegenerate}
                onRetry={
                  !streaming &&
                  isLast &&
                  message.role === 'assistant' &&
                  message.status === 'error'
                    ? () => {
                        void retryAssistant();
                      }
                    : undefined
                }
                onEditMessage={
                  isUser && !streaming
                    ? (content) => {
                        if (!isLast) {
                          if (
                            !window.confirm(
                              `编辑并重新发送将删除其后的 ${trailing} 条消息，继续？`
                            )
                          ) {
                            return Promise.resolve(false);
                          }
                        }
                        return editUserMessageAndResend(message.id, content);
                      }
                    : undefined
                }
                onRegenerate={
                  canRegenerate
                    ? () => {
                        if (!isLast) {
                          if (
                            !window.confirm(
                              `重新生成将删除此回复之后的 ${trailing} 条消息，继续？`
                            )
                          ) {
                            return;
                          }
                        }
                        void regenerateMessage(message.id);
                      }
                    : undefined
                }
                onRollback={
                  canRollback
                    ? () => {
                        if (
                          !window.confirm(
                            `回退到这条消息？\n\n将删除其后的 ${trailing} 条消息，此操作不可撤销。`
                          )
                        ) {
                          return;
                        }
                        void rollbackToMessage(message.id);
                      }
                    : undefined
                }
                onCreateCard={
                  !streaming &&
                  !isUser &&
                  message.status !== 'error' &&
                  message.content.trim().length > 0
                    ? async () =>
                        Boolean(
                          await generateKnowledgeCardFromMessage(message.id)
                        )
                    : undefined
                }
              />
            );
          })}
        </div>
      </div>
      {!following ? (
        <button
          type="button"
          className="ds-follow-button"
          title={streaming ? '继续跟随最新内容' : '回到底部'}
          aria-label={streaming ? '继续跟随最新内容' : '回到底部'}
          onClick={() => {
            followingRef.current = true;
            setFollowing(true);
            scrollToBottom(true);
          }}
        >
          <IconChevronDown size={13} />
          <span>{streaming ? '继续跟随' : '回到底部'}</span>
        </button>
      ) : null}
    </div>
  );
}
