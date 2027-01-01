import type { PendingSelection } from '../core/types';

const PENDING_SELECTION_KEY = 'deepseekSidebarPendingSelection';

export async function takePendingSelection(): Promise<PendingSelection | null> {
  const stored = await chrome.storage.session.get(PENDING_SELECTION_KEY);
  const pending = stored[PENDING_SELECTION_KEY] as PendingSelection | undefined;
  if (pending) {
    await chrome.storage.session.remove(PENDING_SELECTION_KEY);
  }
  return pending ?? null;
}

/** 暂存待处理划词并通知已打开的侧边栏；失败时保持静默（例如没有被打开的扩展页面）。 */
export async function storePendingSelection(pending: PendingSelection): Promise<void> {
  await chrome.storage.session.set({ [PENDING_SELECTION_KEY]: pending });
  await chrome.runtime
    .sendMessage({ type: 'pending:available' })
    .catch(() => undefined);
}
