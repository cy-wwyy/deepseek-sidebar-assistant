import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as rpc from '../core/rpc';
import type {
  PendingSelectionAction,
  SelectionAction,
  TranslatePortResponse,
} from '../core/types';
import { DEFAULT_TRANSLATE_CONTEXT_CHARS } from '../core/uiSettings';
import { copyText } from '../lib/clipboard';
import { extractSelectionContext } from '../lib/selectionContext';
import {
  IconBookmark,
  IconCards,
  IconCheck,
  IconClose,
  IconCopy,
  IconGlobe,
  IconQuote,
  IconSparkle,
} from './icons';

/** 工具条 + 译文卡片的最大宽度，用于在视口内水平居中/夹紧。 */
const ANCHOR_WIDTH = 420;
const TOOLBAR_HEIGHT = 42;
const EDGE = 8;
const GAP_BELOW_SELECTION = 10;
const MIN_PANEL_HEIGHT = 120;
const MAX_PANEL_HEIGHT = 320;

function isInsideToolbar(event: Event): boolean {
  // 工具条、浮窗与悬浮图标共用同一个 Shadow DOM host，不能按 host 标签判断；
  // 只认工具条根节点上的标记属性。
  return event
    .composedPath()
    .some(
      (node) =>
        node instanceof HTMLElement &&
        node.hasAttribute('data-ds-selection-ui')
    );
}

type SelectionInfo = {
  left: number;
  rect: { top: number; bottom: number };
};

type TranslationBase = {
  usedContext: boolean;
  label: string;
};

type TranslationState = TranslationBase &
  (
    | { status: 'loading' }
    | { status: 'streaming'; text: string }
    | { status: 'done'; text: string }
    | { status: 'error'; message: string }
  );

type SelectionTranslateOptions = {
  codeDirect: boolean;
  useContext: boolean;
  contextChars: number;
};

const DEFAULT_TRANSLATE_OPTIONS: SelectionTranslateOptions = {
  codeDirect: true,
  useContext: true,
  contextChars: DEFAULT_TRANSLATE_CONTEXT_CHARS,
};

/**
 * 计算浮层位置：工具栏与译文卡片不同时显示。
 * 优先放在选区下方；下方空间不足时放到选区上方，避免超出视口。
 */
function computeLayout(
  selection: SelectionInfo,
  mode: 'toolbar' | 'result',
  viewportHeight: number
): { style: CSSProperties; panelMaxHeight: number } {
  const { left, rect } = selection;

  if (mode === 'toolbar') {
    const above =
      rect.bottom + TOOLBAR_HEIGHT + GAP_BELOW_SELECTION + 4 > viewportHeight;
    const top = above
      ? Math.max(EDGE, rect.top - TOOLBAR_HEIGHT - GAP_BELOW_SELECTION)
      : Math.min(
          rect.bottom + GAP_BELOW_SELECTION,
          Math.max(EDGE, viewportHeight - EDGE - TOOLBAR_HEIGHT)
        );
    return { style: { left, top }, panelMaxHeight: 0 };
  }

  const roomBelow =
    viewportHeight - (rect.bottom + GAP_BELOW_SELECTION) - EDGE;
  const roomAbove = rect.top - GAP_BELOW_SELECTION - EDGE;
  const placeBelow =
    roomBelow >= MIN_PANEL_HEIGHT || roomBelow >= roomAbove;

  if (placeBelow) {
    const top = Math.max(EDGE, rect.bottom + GAP_BELOW_SELECTION);
    const panelMaxHeight = Math.max(
      64,
      Math.min(MAX_PANEL_HEIGHT, Math.max(0, roomBelow))
    );
    return { style: { left, top }, panelMaxHeight };
  }

  const bottom = Math.max(
    EDGE,
    viewportHeight - (rect.top - GAP_BELOW_SELECTION)
  );
  const panelMaxHeight = Math.max(
    64,
    Math.min(MAX_PANEL_HEIGHT, Math.max(0, roomAbove))
  );
  return { style: { left, bottom }, panelMaxHeight };
}

export function SelectionToolbar({
  enabled = true,
  onAction,
  onExcerpt,
  onCreateCard,
  translateOptions = DEFAULT_TRANSLATE_OPTIONS,
}: {
  enabled?: boolean;
  onAction: (
    action: PendingSelectionAction,
    text: string,
    page: { title: string; url: string }
  ) => void;
  onExcerpt?: (text: string, page: { title: string; url: string }) => void;
  onCreateCard?: (text: string, page: { title: string; url: string }) => void;
  translateOptions?: SelectionTranslateOptions;
}) {
  const [visible, setVisible] = useState(false);
  const [text, setText] = useState('');
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [translation, setTranslation] = useState<TranslationState | null>(null);
  const [copied, setCopied] = useState(false);
  const requestSeq = useRef(0);
  const copiedTimer = useRef<number | null>(null);
  const rangeRef = useRef<Range | null>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);

  const closePort = () => {
    const port = portRef.current;
    portRef.current = null;
    if (port) {
      try {
        port.disconnect();
      } catch {
        // 端口已断开
      }
    }
  };

  useEffect(() => {
    if (!enabled) {
      // 关闭划词工具条时立即收起已有工具条/译文卡片并清理监听。
      requestSeq.current += 1;
      closePort();
      setVisible(false);
      setTranslation(null);
      rangeRef.current = null;
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = null;
      }
      setCopied(false);
      return;
    }

    const clearCopied = () => {
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = null;
      }
      setCopied(false);
    };

    const hide = () => {
      // 让仍在进行中的译文请求失效，避免隐藏后又被写回。
      requestSeq.current += 1;
      closePort();
      setVisible(false);
      setTranslation(null);
      rangeRef.current = null;
      clearCopied();
    };

    const scheduleShow = () => {
      window.requestAnimationFrame(() => {
        const current = window.getSelection();
        if (!current || current.rangeCount === 0 || current.isCollapsed) {
          hide();
          return;
        }
        const selected = current.toString().trim();
        if (!selected) {
          hide();
          return;
        }

        const range = current.getRangeAt(0);
        let rect = range.getBoundingClientRect();
        if (
          current.anchorNode !== current.focusNode ||
          (!rect.width && !rect.height)
        ) {
          const rects = range.getClientRects();
          const last = rects[rects.length - 1];
          if (last) rect = last;
        }
        if (!rect || (!rect.width && !rect.height)) {
          hide();
          return;
        }

        const centered = rect.left + rect.width / 2 - ANCHOR_WIDTH / 2;
        const left = Math.min(
          Math.max(centered, EDGE),
          Math.max(EDGE, window.innerWidth - ANCHOR_WIDTH - EDGE)
        );

        closePort();
        requestSeq.current += 1;
        clearCopied();
        setText(selected);
        rangeRef.current = range.cloneRange();
        setSelection({
          left,
          rect: { top: rect.top, bottom: rect.bottom },
        });
        setTranslation(null);
        setVisible(true);
      });
    };

    const onMouseUp = (event: MouseEvent) => {
      if (isInsideToolbar(event)) return;
      scheduleShow();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (isInsideToolbar(event)) return;
      const selectAll =
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a';
      if (event.key !== 'Shift' && !selectAll) return;
      scheduleShow();
    };

    const onMouseDown = (event: MouseEvent) => {
      if (isInsideToolbar(event)) return;
      hide();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };

    const onViewportChange = () => hide();

    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('mouseup', onMouseUp, true);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
      closePort();
    };
  }, [enabled]);

  const translate = () => {
    if (
      !text.trim() ||
      translation?.status === 'loading' ||
      translation?.status === 'streaming'
    ) {
      return;
    }
    closePort();
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setCopied(false);
    // 点击选项后工具栏立即收起，只保留译文卡片。
    setVisible(false);

    let range = rangeRef.current;
    const currentSelection = window.getSelection();
    if (
      currentSelection &&
      currentSelection.rangeCount > 0 &&
      !currentSelection.isCollapsed
    ) {
      const candidate = currentSelection.getRangeAt(0).cloneRange();
      if (candidate.toString().trim() === text) {
        range = candidate;
      }
    }

    let extracted: ReturnType<typeof extractSelectionContext> | null = null;
    if (range && range.toString().trim() === text) {
      try {
        extracted = extractSelectionContext(
          range,
          translateOptions.useContext ? translateOptions.contextChars : 0
        );
      } catch {
        extracted = null;
      }
    }
    const before = translateOptions.useContext ? extracted?.before ?? '' : '';
    const after = translateOptions.useContext ? extracted?.after ?? '' : '';
    const usedContext = Boolean(before || after);
    const label =
      translateOptions.codeDirect && extracted?.inCodeBlock ? '代码直译' : '译文';

    setTranslation({ status: 'loading', usedContext, label });

    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connect({ name: 'translate' });
    } catch (error) {
      setTranslation({
        status: 'error',
        message: rpc.friendlyRpcError(error),
        usedContext,
        label,
      });
      return;
    }
    portRef.current = port;
    const requestId = `translate-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;
    let finished = false;
    let streamed = '';

    port.onMessage.addListener((message: TranslatePortResponse) => {
      if (
        message?.type !== 'translate:event' ||
        message.requestId !== requestId ||
        requestSeq.current !== seq
      ) {
        return;
      }
      const event = message.event;
      if (event.type === 'delta') {
        streamed += event.text;
        setTranslation({ status: 'streaming', text: streamed, usedContext, label });
      } else if (event.type === 'done') {
        finished = true;
        setTranslation({
          status: 'done',
          text: event.text || streamed,
          usedContext: usedContext || event.usedContext,
          label,
        });
        if (portRef.current === port) closePort();
      } else {
        finished = true;
        setTranslation({
          status: 'error',
          message: event.message || '翻译失败，请重试',
          usedContext,
          label,
        });
        if (portRef.current === port) closePort();
      }
    });
    port.onDisconnect.addListener(() => {
      if (portRef.current === port) {
        portRef.current = null;
      }
      if (finished || requestSeq.current !== seq) return;
      setTranslation({
        status: 'error',
        message: '扩展后台连接已断开，请刷新当前网页后重试',
        usedContext,
        label,
      });
    });
    try {
      port.postMessage({
        type: 'translate:start',
        requestId,
        text,
        ...(usedContext ? { contextBefore: before, contextAfter: after } : {}),
        selectionInCodeBlock: Boolean(extracted?.inCodeBlock),
      });
    } catch (error) {
      finished = true;
      if (portRef.current === port) closePort();
      setTranslation({
        status: 'error',
        message: rpc.friendlyRpcError(error),
        usedContext,
        label,
      });
    }
  };

  const translationOpen = translation !== null;
  const toolbarOpen = visible && !translationOpen;
  if (!enabled || !selection || (!toolbarOpen && !translationOpen)) return null;
  const layout = computeLayout(
    selection,
    translationOpen ? 'result' : 'toolbar',
    window.innerHeight
  );

  const run = (action: SelectionAction | 'copy' | 'excerpt' | 'card') => {
    if (action === 'translate') {
      translate();
      return;
    }
    closePort();
    requestSeq.current += 1;
    setVisible(false);
    setTranslation(null);
    rangeRef.current = null;
    const page = { title: document.title, url: location.href };
    if (action === 'copy') {
      void copyText(text);
    } else if (action === 'excerpt') {
      onExcerpt?.(text, page);
    } else if (action === 'card') {
      onCreateCard?.(text, page);
    } else {
      // 划词翻译已改为页面内显示，其余动作交给外层（侧边栏或浮窗）处理。
      onAction(action, text, page);
    }
    window.getSelection()?.removeAllRanges();
  };

  const copyTranslation = () => {
    if (translation?.status !== 'done') return;
    void copyText(translation.text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
      copiedTimer.current = window.setTimeout(() => {
        copiedTimer.current = null;
        setCopied(false);
      }, 1500);
    });
  };

  const closeTranslation = () => {
    closePort();
    requestSeq.current += 1;
    setVisible(false);
    setTranslation(null);
    rangeRef.current = null;
    if (copiedTimer.current !== null) {
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = null;
    }
    setCopied(false);
  };

  return (
    <div
      className="dst-root"
      data-ds-selection-ui=""
      style={layout.style}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {toolbarOpen ? (
        <div
          className="dst-toolbar"
          role="toolbar"
          aria-label="选中文字操作"
        >
        <button
          type="button"
          className="dst-button"
          onClick={() => run('explain')}
          title="解读选中文字"
        >
          <IconSparkle size={15} />
          <span>解读</span>
        </button>
        <button
          type="button"
          className="dst-button"
          onClick={() => run('translate')}
          title="翻译选中文字，译文显示在下方"
        >
          <IconGlobe size={15} />
          <span>翻译</span>
        </button>
        <button
          type="button"
          className="dst-button"
          onClick={() => run('quote')}
          title="在输入框中引用选中文字"
        >
          <IconQuote size={15} />
          <span>引用</span>
        </button>
        <button
          type="button"
          className="dst-button"
          onClick={() => run('excerpt')}
          title="摘录选中文字（可添加笔记）"
        >
          <IconBookmark size={15} />
          <span>摘录</span>
        </button>
        <button
          type="button"
          className="dst-button"
          onClick={() => run('card')}
          title="用 AI 将选中文字提炼为知识卡片"
        >
          <IconCards size={15} />
          <span>卡片</span>
        </button>
        <span className="dst-divider" aria-hidden="true" />
        <button
          type="button"
          className="dst-icon-button"
          onClick={() => run('copy')}
          title="复制"
          aria-label="复制"
        >
          <IconCopy size={15} />
        </button>
        </div>
      ) : null}

      {translation ? (
        <div
          className="dst-translation"
          role="region"
          aria-label="译文"
          style={{ maxHeight: layout.panelMaxHeight }}
        >
          <div className="dst-translation-head">
            <div className="dst-translation-title-row">
              <span className="dst-translation-title">{translation.label}</span>
              {translation.usedContext ? (
                <span className="dst-translation-meta">已参考上下文</span>
              ) : null}
            </div>
            <div className="dst-translation-actions">
              {translation.status === 'done' ? (
                <button
                  type="button"
                  className="dst-mini-button"
                  onClick={copyTranslation}
                  title="复制译文"
                >
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  <span>{copied ? '已复制' : '复制'}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="dst-mini-icon-button"
                onClick={closeTranslation}
                title="收起译文"
                aria-label="收起译文"
              >
                <IconClose size={14} />
              </button>
            </div>
          </div>
          {translation.status === 'loading' ? (
            <div className="dst-translation-loading" role="status">
              <span className="dst-spinner" aria-hidden="true" />
              <span>正在翻译…</span>
            </div>
          ) : null}
          {translation.status === 'streaming' || translation.status === 'done' ? (
            <div
              className={`dst-translation-body${
                translation.status === 'streaming' ? ' is-streaming' : ''
              }`}
            >
              {translation.text}
            </div>
          ) : null}
          {translation.status === 'error' ? (
            <div className="dst-translation-error" role="alert">
              <span>{translation.message}</span>
              <button
                type="button"
                className="dst-mini-button"
                onClick={() => translate()}
              >
                重试
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

