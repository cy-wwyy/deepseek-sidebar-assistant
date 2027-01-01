import { useEffect, useRef, useState } from 'react';
import { getUiSettings, UI_SETTINGS_KEY, type UiSettings } from '../core/uiSettings';
import type { PendingSelection, SelectionAction } from '../core/types';
import { FloatingIcon } from './FloatingIcon';
import { FloatingWindow } from './FloatingWindow';
import { SelectionToolbar } from './SelectionToolbar';

function makePendingId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ContentOverlay() {
  const [uiSettings, setUiSettings] = useState<UiSettings | null>(null);
  const [windowOpen, setWindowOpen] = useState(false);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const previousMode = useRef<UiSettings['displayMode'] | null>(null);

  useEffect(() => {
    void getUiSettings()
      .then((settings) => {
        previousMode.current = settings.displayMode;
        setUiSettings(settings);
        if (settings.displayMode === 'floating' && !settings.floatingIcon) {
          setWindowOpen(true);
        }
      })
      .catch(() => undefined);

    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local' || !changes[UI_SETTINGS_KEY]) return;
      const next = changes[UI_SETTINGS_KEY].newValue as UiSettings | undefined;
      if (!next) return;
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
    chrome.storage.onChanged.addListener(onStorageChanged);

    const onMessage = (message: { type?: string }) => {
      if (message?.type === 'floating:toggle') {
        setWindowOpen((open) => !open);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.storage.onChanged.removeListener(onStorageChanged);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, []);

  const handleSelectionAction = (
    action: Exclude<SelectionAction, 'copy'>,
    text: string,
    page: { title: string; url: string }
  ) => {
    if (!uiSettings || uiSettings.displayMode === 'sidepanel') {
      void chrome.runtime
        .sendMessage({ type: 'selection:action', action, text, page })
        .catch(() => undefined);
      return;
    }
    setPending({
      id: makePendingId(),
      action,
      text,
      page,
      tabId: 0,
      windowId: 0,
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
