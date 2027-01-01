import { useEffect, useRef, useState } from 'react';
import { createId } from '../core/id';
import { MAX_SELECTION_TEXT_CHARS } from '../core/page';
import * as rpc from '../core/rpc';
import type { UiSettings } from '../core/uiSettings';
import type { PendingSelection, PendingSelectionAction } from '../core/types';
import { FloatingIcon } from './FloatingIcon';
import { FloatingWindow } from './FloatingWindow';
import { SelectionToolbar } from './SelectionToolbar';

export function ContentOverlay() {
  const [uiSettings, setUiSettings] = useState<UiSettings | null>(null);
  const [windowOpen, setWindowOpen] = useState(false);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const previousMode = useRef<UiSettings['displayMode'] | null>(null);
  const noticeTimer = useRef<number | null>(null);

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
    };
  }, []);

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
        translateOptions={{
          codeDirect: uiSettings.translateCode,
          useContext: uiSettings.translateContext,
          contextChars: uiSettings.translateContextChars,
        }}
      />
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
