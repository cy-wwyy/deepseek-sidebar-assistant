import { useEffect, useRef } from 'react';
import { useSidebarStore } from '../ui/store';
import {
  IconClose,
  IconQuote,
  IconScreenshot,
  IconSend,
  IconStop,
  IconTrash,
} from './icons';

export function Composer() {
  const draft = useSidebarStore((state) => state.draft);
  const active = useSidebarStore((state) => state.active);
  const quote = useSidebarStore((state) => state.quote);
  const streaming = useSidebarStore((state) => state.streaming);
  const setDraft = useSidebarStore((state) => state.setDraft);
  const clearContext = useSidebarStore((state) => state.clearContext);
  const clearQuote = useSidebarStore((state) => state.clearQuote);
  const send = useSidebarStore((state) => state.send);
  const stop = useSidebarStore((state) => state.stop);
  const focusTick = useSidebarStore((state) => state.focusTick);
  const screenshot = useSidebarStore((state) => state.screenshot);
  const screenshotLoading = useSidebarStore((state) => state.screenshotLoading);
  const captureScreenshot = useSidebarStore((state) => state.captureScreenshot);
  const removeScreenshot = useSidebarStore((state) => state.removeScreenshot);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const resizeTextarea = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (!textarea.value) {
      // 空输入交给 CSS 的 min-height，避免侧边栏首帧宽度尚未确定时
      // 占位文字被拆行后算出过高的固定高度并一直保留。
      textarea.style.height = '';
      return;
    }
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };

  useEffect(() => {
    resizeTextarea();
  }, [draft]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    let lastWidth = textarea.clientWidth;
    const onWidthChange = () => {
      const width = textarea.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      resizeTextarea();
    };
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', onWidthChange);
      return () => window.removeEventListener('resize', onWidthChange);
    }
    const observer = new ResizeObserver(onWidthChange);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (focusTick > 0) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, [focusTick]);

  const canSend = draft.trim().length > 0 || Boolean(screenshot) || Boolean(quote);

  const submit = () => {
    if (streaming) {
      stop();
      return;
    }
    if (!canSend) return;
    void send();
  };

  return (
    <div className="ds-composer">
      {quote ? (
        <div className="ds-composer-quote">
          <span className="ds-composer-quote-mark" aria-hidden="true">
            <IconQuote size={13} />
          </span>
          <span className="ds-composer-quote-text" title={quote.text}>
            {quote.text.replace(/\s+/g, ' ').trim()}
          </span>
          <button
            type="button"
            className="ds-composer-quote-remove"
            title="移除引用"
            aria-label="移除引用"
            onClick={clearQuote}
          >
            <IconClose size={12} />
          </button>
        </div>
      ) : null}
      {screenshot ? (
        <div className="ds-composer-attachment">
          <img src={screenshot.dataUrl} alt="待发送的截图" />
          <button
            type="button"
            className="ds-composer-attachment-remove"
            title="移除截图"
            aria-label="移除截图"
            onClick={removeScreenshot}
          >
            <IconClose size={11} />
          </button>
        </div>
      ) : null}
      <div className="ds-composer-main">
        <textarea
          ref={textareaRef}
          className="ds-composer-input"
          value={draft}
          rows={1}
          placeholder="请输入消息"
          aria-label="消息输入框"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="ds-composer-actions">
          {active ? (
            <button
              type="button"
              className="ds-icon-button ds-composer-clear"
              title="清空上下文"
              aria-label="清空上下文"
              disabled={streaming}
              onClick={() => {
                if (
                  window.confirm(
                    '清空上下文并删除当前对话？\n\n当前对话会从历史记录中移除，其他对话不受影响；输入区草稿、引用和截图也会清空。'
                  )
                ) {
                  void clearContext();
                }
              }}
            >
              <IconTrash size={14} />
            </button>
          ) : null}
          <button
            type="button"
            className="ds-icon-button ds-composer-screenshot"
            title="截图当前标签页可见区域并提问"
            aria-label="截图提问"
            disabled={screenshotLoading || streaming}
            onClick={() => void captureScreenshot()}
          >
            <IconScreenshot size={15} />
          </button>
          <button
            type="button"
            className={`ds-send-button ${!streaming && !canSend ? 'is-disabled' : ''}`}
            onClick={submit}
            disabled={!streaming && !canSend}
            title={streaming ? '停止生成' : '发送'}
            aria-label={streaming ? '停止生成' : '发送'}
          >
            {streaming ? <IconStop size={13} /> : <IconSend size={13} />}
          </button>
        </div>
      </div>
    </div>
  );
}
