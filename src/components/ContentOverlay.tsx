import { useEffect, useRef, useState } from 'react';
import { MAX_CARD_SOURCE_CHARS } from '../core/cards';
import { MAX_EXCERPT_NOTE_CHARS } from '../core/excerpts';
import { createId } from '../core/id';
import { MAX_SELECTION_TEXT_CHARS } from '../core/page';
import * as rpc from '../core/rpc';
import type { UiSettings } from '../core/uiSettings';
import type {
  ExcerptAddResult,
  KnowledgeCard,
  PendingSelection,
  PendingSelectionAction,
} from '../core/types';
import { FloatingIcon } from './FloatingIcon';
import { FloatingWindow } from './FloatingWindow';
import { IconBookmark, IconCards, IconClose } from './icons';
import { SelectionToolbar } from './SelectionToolbar';

export function ContentOverlay() {
  const [uiSettings, setUiSettings] = useState<UiSettings | null>(null);
  const [windowOpen, setWindowOpen] = useState(false);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const previousMode = useRef<UiSettings['displayMode'] | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const [excerptResult, setExcerptResult] = useState<ExcerptAddResult | null>(
    null
  );
  const [excerptNoteOpen, setExcerptNoteOpen] = useState(false);
  const [excerptNoteDraft, setExcerptNoteDraft] = useState('');
  const [excerptNoteSaving, setExcerptNoteSaving] = useState(false);
  const excerptTimer = useRef<number | null>(null);
  const excerptRequestSeq = useRef(0);
  const excerptSavingSeqRef = useRef<number | null>(null);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardResult, setCardResult] = useState<KnowledgeCard | null>(null);
  const cardTimer = useRef<number | null>(null);
  const cardRequestSeq = useRef(0);

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current !== null) {
      window.clearTimeout(noticeTimer.current);
    }
    noticeTimer.current = window.setTimeout(() => {
      noticeTimer.current = null;
      setNotice(null);
    }, 3200);
  };

  useEffect(() => {
    const applyUiSettings = (next: UiSettings) => {
      const modeChanged = next.displayMode !== previousMode.current;
      previousMode.current = next.displayMode;
      setUiSettings(next);
      if (next.displayMode === 'sidepanel') {
        setWindowOpen(false);
        setPending(null);
      } else if (
        modeChanged &&
        next.displayMode === 'floating' &&
        !next.floatingIcon
      ) {
        setWindowOpen(true);
      }
    };

    // content script 不允许直接读取扩展存储，UI 设置通过 background RPC 获取。
    void rpc
      .getUiSettings()
      .then((settings) => {
        previousMode.current = settings.displayMode;
        setUiSettings(settings);
        if (settings.displayMode === 'floating' && !settings.floatingIcon) {
          setWindowOpen(true);
        }
      })
      .catch(() => undefined);

    const onMessage = (message: {
      type?: string;
      settings?: UiSettings;
    }) => {
      if (message?.type === 'floating:toggle') {
        setWindowOpen((open) => !open);
        return;
      }
      if (message?.type === 'ui:settings-changed' && message.settings) {
        applyUiSettings(message.settings);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      if (noticeTimer.current !== null) {
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = null;
      }
      if (excerptTimer.current !== null) {
        window.clearTimeout(excerptTimer.current);
        excerptTimer.current = null;
      }
      if (cardTimer.current !== null) {
        window.clearTimeout(cardTimer.current);
        cardTimer.current = null;
      }
    };
  }, []);

  const clearExcerptTimer = () => {
    if (excerptTimer.current !== null) {
      window.clearTimeout(excerptTimer.current);
      excerptTimer.current = null;
    }
  };

  const scheduleExcerptDismiss = (delay: number) => {
    clearExcerptTimer();
    excerptTimer.current = window.setTimeout(() => {
      excerptTimer.current = null;
      setExcerptResult(null);
      setExcerptNoteOpen(false);
      setExcerptNoteDraft('');
      setExcerptNoteSaving(false);
    }, delay);
  };

  const dismissExcerptCard = () => {
    excerptRequestSeq.current += 1;
    clearExcerptTimer();
    setExcerptResult(null);
    setExcerptNoteOpen(false);
    setExcerptNoteDraft('');
    setExcerptNoteSaving(false);
    excerptSavingSeqRef.current = null;
  };

  const handleExcerpt = (text: string, page: { title: string; url: string }) => {
    if (!text.trim()) return;
    if (text.length > MAX_SELECTION_TEXT_CHARS) {
      showNotice(
        `选中的文字过长（最多 ${MAX_SELECTION_TEXT_CHARS} 字），请分段后重试`
      );
      return;
    }
    dismissCardPreview();
    const seq = ++excerptRequestSeq.current;
    void rpc
      .addExcerpt({ text, page })
      .then((result) => {
        if (seq !== excerptRequestSeq.current) return;
        setExcerptResult(result);
        setExcerptNoteOpen(false);
        setExcerptNoteDraft('');
        setExcerptNoteSaving(false);
        excerptSavingSeqRef.current = null;
        scheduleExcerptDismiss(result.created ? 6000 : 5000);
      })
      .catch((error: unknown) => {
        if (seq !== excerptRequestSeq.current) return;
        showNotice(rpc.friendlyRpcError(error));
      });
  };

  const openExcerptNoteEditor = () => {
    clearExcerptTimer();
    setExcerptNoteOpen(true);
    setExcerptNoteDraft('');
  };

  const saveExcerptNote = async () => {
    if (!excerptResult) return;
    const seq = excerptRequestSeq.current;
    // 保存锁绑定到当前摘录卡片序号：旧卡片的保存不会阻塞或误解锁新卡片。
    if (excerptSavingSeqRef.current === seq) return;
    const text = excerptNoteDraft.trim();
    if (!text) return;
    const target = excerptResult;
    excerptSavingSeqRef.current = seq;
    setExcerptNoteSaving(true);
    try {
      const updated = await rpc.addExcerptNote(target.excerpt.id, text);
      if (seq !== excerptRequestSeq.current) return;
      setExcerptResult((current) =>
        current ? { ...current, excerpt: updated } : current
      );
      setExcerptNoteOpen(false);
      setExcerptNoteDraft('');
      scheduleExcerptDismiss(4500);
    } catch (error) {
      if (seq === excerptRequestSeq.current) {
        showNotice(rpc.friendlyRpcError(error));
      }
    } finally {
      if (excerptSavingSeqRef.current === seq) {
        excerptSavingSeqRef.current = null;
        if (seq === excerptRequestSeq.current) {
          setExcerptNoteSaving(false);
        }
      }
    }
  };

  const clearCardTimer = () => {
    if (cardTimer.current !== null) {
      window.clearTimeout(cardTimer.current);
      cardTimer.current = null;
    }
  };

  const scheduleCardDismiss = (delay: number) => {
    clearCardTimer();
    cardTimer.current = window.setTimeout(() => {
      cardTimer.current = null;
      setCardResult(null);
    }, delay);
  };

  const dismissCardPreview = () => {
    cardRequestSeq.current += 1;
    clearCardTimer();
    setCardLoading(false);
    setCardResult(null);
  };

  const handleCreateCard = (
    text: string,
    page: { title: string; url: string }
  ) => {
    if (!text.trim()) return;
    if (text.length > MAX_CARD_SOURCE_CHARS) {
      showNotice(
        `选中内容过长（最多 ${MAX_CARD_SOURCE_CHARS} 字），请分段后生成知识卡片`
      );
      return;
    }
    dismissExcerptCard();
    const seq = ++cardRequestSeq.current;
    clearCardTimer();
    setCardResult(null);
    setCardLoading(true);
    void rpc
      .generateCard({ kind: 'selection', text, page })
      .then((card) => {
        if (seq !== cardRequestSeq.current) return;
        setCardLoading(false);
        setCardResult(card);
        scheduleCardDismiss(15000);
      })
      .catch((error: unknown) => {
        if (seq !== cardRequestSeq.current) return;
        setCardLoading(false);
        showNotice(rpc.friendlyRpcError(error));
      });
  };

  const handleSelectionAction = (
    action: PendingSelectionAction,
    text: string,
    page: { title: string; url: string }
  ) => {
    if (!text.trim()) return;
    if (text.length > MAX_SELECTION_TEXT_CHARS) {
      showNotice(
        `选中的文字过长（最多 ${MAX_SELECTION_TEXT_CHARS} 字），请分段后重试`
      );
      return;
    }
    if (!uiSettings || uiSettings.displayMode === 'sidepanel') {
      void chrome.runtime
        .sendMessage({ type: 'selection:action', action, text, page })
        .then((response: unknown) => {
          if (
            response &&
            typeof response === 'object' &&
            'ok' in response &&
            (response as { ok?: unknown }).ok === false
          ) {
            const error = (response as { error?: unknown }).error;
            showNotice(
              typeof error === 'string' && error ? error : '操作失败，请重试'
            );
          }
        })
        .catch((error: unknown) => showNotice(rpc.friendlyRpcError(error)));
      return;
    }
    setPending({
      id: createId('pending'),
      action,
      text,
      page,
      createdAt: Date.now(),
    });
    setWindowOpen(true);
  };

  if (!uiSettings) return null;

  const floating = uiSettings.displayMode === 'floating';
  return (
    <>
      <SelectionToolbar
        enabled={uiSettings.selectionToolbar}
        onAction={handleSelectionAction}
        onExcerpt={handleExcerpt}
        onCreateCard={handleCreateCard}
        translateOptions={{
          codeDirect: uiSettings.translateCode,
          useContext: uiSettings.translateContext,
          contextChars: uiSettings.translateContextChars,
        }}
      />
      {excerptResult ? (
        <div className="ds-excerpt-card" role="status">
          <div className="ds-excerpt-card-head">
            <span className="ds-excerpt-card-icon" aria-hidden="true">
              <IconBookmark size={13} />
            </span>
            <span className="ds-excerpt-card-title">
              {excerptResult.created ? '已摘录' : '这段内容已摘录'}
              {excerptResult.excerpt.notes.length > 0
                ? ` · 共 ${excerptResult.excerpt.notes.length} 条笔记`
                : ''}
            </span>
            <button
              type="button"
              className="ds-excerpt-card-close"
              aria-label="关闭"
              disabled={excerptNoteSaving}
              onClick={dismissExcerptCard}
            >
              <IconClose size={12} />
            </button>
          </div>
          {excerptNoteOpen ? (
            <div className="ds-excerpt-note-editor">
              <textarea
                className="ds-excerpt-note-input"
                rows={3}
                autoFocus
                maxLength={MAX_EXCERPT_NOTE_CHARS}
                value={excerptNoteDraft}
                placeholder="写下你的笔记（可选）"
                aria-label="摘录笔记"
                onChange={(event) => setExcerptNoteDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    void saveExcerptNote();
                  } else if (event.key === 'Escape') {
                    if (excerptSavingSeqRef.current === excerptRequestSeq.current) return;
                    event.preventDefault();
                    setExcerptNoteOpen(false);
                    setExcerptNoteDraft('');
                    scheduleExcerptDismiss(3000);
                  }
                }}
              />
              <div className="ds-excerpt-card-actions">
                <button
                  type="button"
                  className="ds-button ds-button-small"
                  disabled={excerptNoteSaving}
                  onClick={() => {
                    if (excerptSavingSeqRef.current === excerptRequestSeq.current) return;
                    setExcerptNoteOpen(false);
                    setExcerptNoteDraft('');
                    scheduleExcerptDismiss(3000);
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ds-button ds-button-small ds-button-primary"
                  disabled={excerptNoteSaving || !excerptNoteDraft.trim()}
                  onClick={() => void saveExcerptNote()}
                >
                  {excerptNoteSaving ? '保存中…' : '保存笔记'}
                </button>
              </div>
            </div>
          ) : (
            <div className="ds-excerpt-card-actions">
              <button
                type="button"
                className="ds-button ds-button-small"
                onClick={openExcerptNoteEditor}
              >
                {excerptResult.excerpt.notes.length > 0
                  ? '再写一条笔记'
                  : '写笔记'}
              </button>
              <button
                type="button"
                className="ds-button ds-button-small"
                onClick={() => {
                  dismissExcerptCard();
                  void rpc.openExcerptsPage().catch((error: unknown) => {
                    showNotice(rpc.friendlyRpcError(error));
                  });
                }}
              >
                查看全部
              </button>
            </div>
          )}
        </div>
      ) : null}
      {cardLoading ? (
        <div className="ds-excerpt-card ds-card-result-card" role="status">
          <div className="ds-excerpt-card-head">
            <span className="ds-excerpt-card-icon" aria-hidden="true">
              <IconCards size={13} />
            </span>
            <span className="ds-excerpt-card-title">正在生成知识卡片…</span>
          </div>
        </div>
      ) : null}
      {cardResult ? (
        <div
          className="ds-excerpt-card ds-card-result-card"
          role="status"
          onMouseEnter={clearCardTimer}
          onMouseLeave={() => scheduleCardDismiss(6000)}
        >
          <div className="ds-excerpt-card-head">
            <span className="ds-excerpt-card-icon" aria-hidden="true">
              <IconCards size={13} />
            </span>
            <span className="ds-excerpt-card-title">已生成知识卡片</span>
            <button
              type="button"
              className="ds-excerpt-card-close"
              aria-label="关闭"
              onClick={dismissCardPreview}
            >
              <IconClose size={12} />
            </button>
          </div>
          <div className="ds-card-result-title">{cardResult.title}</div>
          <div className="ds-card-result-summary">{cardResult.summary}</div>
          <ul className="ds-card-result-points">
            {cardResult.points.slice(0, 3).map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ul>
          <div className="ds-excerpt-card-actions">
            <button
              type="button"
              className="ds-button ds-button-small"
              onClick={dismissCardPreview}
            >
              关闭
            </button>
            <button
              type="button"
              className="ds-button ds-button-small ds-button-primary"
              onClick={() => {
                dismissCardPreview();
                void rpc.openCardsPage().catch((error: unknown) => {
                  showNotice(rpc.friendlyRpcError(error));
                });
              }}
            >
              查看知识卡片
            </button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <div className="ds-toast" role="status">
          {notice}
        </div>
      ) : null}
      {floating && uiSettings.floatingIcon && !windowOpen ? (
        <FloatingIcon onOpen={() => setWindowOpen(true)} />
      ) : null}
      {floating ? (
        <FloatingWindow
          open={windowOpen}
          onClose={() => setWindowOpen(false)}
          pending={pending}
          onConsumePending={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
