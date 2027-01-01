import { useEffect, useRef, useState } from 'react';
import {
  applyPromptTemplate,
  filterPromptTemplates,
  filterSlashCommands,
  findSlashTrigger,
  SLASH_COMMANDS,
  type PromptTemplate,
  type SlashCommand,
} from '../core/prompts';
import { useSidebarStore } from '../ui/store';
import {
  IconClose,
  IconQuote,
  IconScreenshot,
  IconSend,
  IconStop,
  IconTrash,
} from './icons';

const EMPTY_PROMPT_TEMPLATES: PromptTemplate[] = [];

export function Composer() {
  const draft = useSidebarStore((state) => state.draft);
  const active = useSidebarStore((state) => state.active);
  const quote = useSidebarStore((state) => state.quote);
  const streaming = useSidebarStore((state) => state.streaming);
  const setDraft = useSidebarStore((state) => state.setDraft);
  const newChat = useSidebarStore((state) => state.newChat);
  const clearContext = useSidebarStore((state) => state.clearContext);
  const showToast = useSidebarStore((state) => state.showToast);
  const clearQuote = useSidebarStore((state) => state.clearQuote);
  const send = useSidebarStore((state) => state.send);
  const stop = useSidebarStore((state) => state.stop);
  const focusTick = useSidebarStore((state) => state.focusTick);
  const screenshot = useSidebarStore((state) => state.screenshot);
  const screenshotLoading = useSidebarStore((state) => state.screenshotLoading);
  const captureScreenshot = useSidebarStore((state) => state.captureScreenshot);
  const removeScreenshot = useSidebarStore((state) => state.removeScreenshot);
  const templates = useSidebarStore(
    (state) => state.settings?.promptTemplates ?? EMPTY_PROMPT_TEMPLATES
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const pendingCaretRef = useRef<number | null>(null);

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

  useEffect(() => {
    if (pendingCaretRef.current === null) return;
    const next = pendingCaretRef.current;
    pendingCaretRef.current = null;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(next, next);
    setCaret(next);
  }, [draft]);

  const slashTrigger = menuDismissed
    ? null
    : findSlashTrigger(draft, caret);
  const commandItems = slashTrigger
    ? filterSlashCommands(SLASH_COMMANDS, slashTrigger.query)
    : [];
  const filteredTemplates =
    slashTrigger && templates.length > 0
      ? filterPromptTemplates(templates, slashTrigger.query)
      : [];
  const menuItems: Array<
    | { kind: 'command'; key: string; command: SlashCommand }
    | { kind: 'template'; key: string; template: PromptTemplate }
  > = [
    ...commandItems.map((command) => ({
      kind: 'command' as const,
      key: `command:${command.id}`,
      command,
    })),
    ...filteredTemplates.map((template) => ({
      kind: 'template' as const,
      key: `template:${template.id}`,
      template,
    })),
  ];
  const slashMenuOpen = slashTrigger !== null && menuItems.length > 0;
  const safeActiveIndex = Math.min(
    activeIndex,
    Math.max(0, menuItems.length - 1)
  );

  useEffect(() => {
    if (!slashMenuOpen) return;
    const activeItem = slashMenuRef.current?.querySelector<HTMLElement>(
      `#ds-slash-option-${safeActiveIndex}`
    );
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [slashMenuOpen, safeActiveIndex]);

  const insertTemplate = (template: PromptTemplate) => {
    if (!slashTrigger) return;
    const result = applyPromptTemplate(
      draft,
      slashTrigger.start,
      caret,
      template.content
    );
    pendingCaretRef.current = result.caret;
    setCaret(result.caret);
    setActiveIndex(0);
    setMenuDismissed(false);
    setDraft(result.value);
  };

  const requestClearContext = () => {
    if (streaming) {
      showToast('正在生成回复，请稍后再清空上下文');
      return;
    }
    if (!active) {
      showToast('当前没有可清空的对话');
      return;
    }
    if (
      window.confirm(
        '清空上下文并删除当前对话？\n\n当前对话会从历史记录中移除，其他对话不受影响；输入区草稿、引用和截图也会清空。'
      )
    ) {
      void clearContext();
    }
  };

  const executeCommand = (command: SlashCommand) => {
    if (!slashTrigger) return;
    setActiveIndex(0);
    setMenuDismissed(true);
    if (command.id === 'new') {
      if (streaming) {
        showToast('正在生成回复，请稍后再新建会话');
        return;
      }
      newChat();
      textareaRef.current?.focus();
      return;
    }
    // /clear 复用删除按钮的校验/确认/清空逻辑；成功时由 clearContext 清空草稿，
    // 取消或失败时保留输入框内容，避免丢失用户已写文字。
    requestClearContext();
  };

  const selectMenuItem = (
    item:
      | { kind: 'command'; key: string; command: SlashCommand }
      | { kind: 'template'; key: string; template: PromptTemplate }
  ) => {
    if (item.kind === 'command') {
      executeCommand(item.command);
    } else {
      insertTemplate(item.template);
    }
  };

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
      {slashMenuOpen ? (
        <div
          ref={slashMenuRef}
          id="ds-slash-menu"
          className="ds-slash-menu"
          role="listbox"
          aria-label="指令与模板"
        >
          {menuItems.map((item, index) => (
            <button
              key={item.key}
              id={`ds-slash-option-${index}`}
              type="button"
              role="option"
              aria-selected={index === safeActiveIndex}
              className={`ds-slash-item ${
                index === safeActiveIndex ? 'is-active' : ''
              }`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectMenuItem(item)}
            >
              {item.kind === 'command' ? (
                <>
                  <span className="ds-slash-name">
                    /{item.command.name}
                    <span className="ds-slash-badge">指令</span>
                  </span>
                  <span className="ds-slash-preview">
                    {item.command.description}
                  </span>
                </>
              ) : (
                <>
                  <span className="ds-slash-name">/{item.template.name}</span>
                  <span className="ds-slash-preview">
                    {item.template.content.replace(/\s+/g, ' ').trim()}
                  </span>
                </>
              )}
            </button>
          ))}
          <div className="ds-slash-hint">
            ↑↓ 选择 · Enter 确认 · Esc 关闭
          </div>
        </div>
      ) : null}
      <div className="ds-composer-main">
        <textarea
          ref={textareaRef}
          className="ds-composer-input"
          value={draft}
          rows={1}
          placeholder="请输入消息，输入 / 或 、 使用指令或模板"
          aria-label="消息输入框"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={slashMenuOpen}
          aria-controls={slashMenuOpen ? 'ds-slash-menu' : undefined}
          aria-activedescendant={
            slashMenuOpen ? `ds-slash-option-${safeActiveIndex}` : undefined
          }
          onChange={(event) => {
            const value = event.target.value;
            setDraft(value);
            setCaret(event.target.selectionStart ?? value.length);
            setActiveIndex(0);
            setMenuDismissed(false);
          }}
          onSelect={(event) =>
            setCaret(event.currentTarget.selectionStart ?? 0)
          }
          onFocus={() => setMenuDismissed(false)}
          onBlur={() => setMenuDismissed(true)}
          onKeyDown={(event) => {
            if (slashMenuOpen && !event.nativeEvent.isComposing) {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex((safeActiveIndex + 1) % menuItems.length);
                return;
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex(
                  (safeActiveIndex - 1 + menuItems.length) % menuItems.length
                );
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setMenuDismissed(true);
                return;
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault();
                const item = menuItems[safeActiveIndex] ?? menuItems[0];
                if (item) selectMenuItem(item);
                return;
              }
            }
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
              onClick={requestClearContext}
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
