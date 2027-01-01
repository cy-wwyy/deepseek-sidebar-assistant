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
}: {
  messages: AppMessage[];
  streaming: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const lastUserIdRef = useRef<string | null>(null);
  const pointerDownRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);
  const [following, setFollowing] = useState(true);
  const retryAssistant = useSidebarStore((state) => state.retryAssistant);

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
    if (smooth) {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    } else {
      element.scrollTop = element.scrollHeight;
    }
  };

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

    element.scrollTop = element.scrollHeight;
  }, [messages, streaming]);

  return (
    <div className="ds-messages-region">
      <div
        className="ds-messages"
        ref={containerRef}
        onScroll={() => {
          const element = containerRef.current;
          if (!element) return;
          const distance =
            element.scrollHeight - element.scrollTop - element.clientHeight;
          if (distance <= AT_BOTTOM_EPSILON_PX) {
            resumeFollow();
          } else if (
            pointerDownRef.current &&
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
        onPointerDown={() => {
          pointerDownRef.current = true;
        }}
        onPointerUp={() => {
          pointerDownRef.current = false;
        }}
        onPointerCancel={() => {
          pointerDownRef.current = false;
        }}
        onPointerLeave={() => {
          pointerDownRef.current = false;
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
          {messages.map((message, index) => (
            <MessageView
              key={message.id}
              message={message}
              streaming={streaming}
              onRetry={
                !streaming &&
                index === messages.length - 1 &&
                message.role === 'assistant' &&
                message.status === 'error'
                  ? () => {
                      void retryAssistant();
                    }
                  : undefined
              }
            />
          ))}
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
