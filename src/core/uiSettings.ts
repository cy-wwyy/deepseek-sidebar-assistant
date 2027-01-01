import { settingsWriteQueue } from './settingsQueue';
import type { DisplayMode } from './types';

export const UI_SETTINGS_KEY = 'deepseekSidebarUiSettings';
export const FLOATING_GEOMETRY_KEY = 'deepseekSidebarFloatingGeometry';
/** 沿用旧键以保留已保存的贴边宽度。 */
export const MAXIMIZED_WIDTH_KEY = 'deepseekSidebarDockedWidth';
export const FLOATING_MAXIMIZED_KEY = 'deepseekSidebarFloatingMaximized';
export const FLOATING_ICON_KEY = 'deepseekSidebarFloatingIcon';
export const LAST_CONVERSATION_KEY = 'deepseekSidebarLastConversationId';
export const MIN_TRANSLATE_CONTEXT_CHARS = 100;
export const MAX_TRANSLATE_CONTEXT_CHARS = 3000;
export const DEFAULT_TRANSLATE_CONTEXT_CHARS = 800;

export type UiSettings = {
  displayMode: DisplayMode;
  selectionToolbar: boolean;
  floatingIcon: boolean;
  /** 划词翻译时，把代码/命令/配置用人话直译。 */
  translateCode: boolean;
  /** 划词翻译时，是否附带选区前后的页面文字作为参考。 */
  translateContext: boolean;
  /** 上下文长度：选区前后各最多取多少字符。 */
  translateContextChars: number;
};

export const DEFAULT_UI_SETTINGS: UiSettings = {
  displayMode: 'sidepanel',
  selectionToolbar: true,
  floatingIcon: true,
  translateCode: true,
  translateContext: true,
  translateContextChars: DEFAULT_TRANSLATE_CONTEXT_CHARS,
};

/** 把设置补丁合并到当前 UI 设置上，不进行存储读写。 */
export function applyUiSettingsPatch(
  current: UiSettings,
  patch: Partial<UiSettings>
): UiSettings {
  const next: UiSettings = { ...current };
  if (patch.displayMode === 'sidepanel' || patch.displayMode === 'floating') {
    next.displayMode = patch.displayMode;
  }
  if (typeof patch.selectionToolbar === 'boolean') {
    next.selectionToolbar = patch.selectionToolbar;
  }
  if (typeof patch.floatingIcon === 'boolean') {
    next.floatingIcon = patch.floatingIcon;
  }
  if (typeof patch.translateCode === 'boolean') {
    next.translateCode = patch.translateCode;
  }
  if (typeof patch.translateContext === 'boolean') {
    next.translateContext = patch.translateContext;
  }
  if (typeof patch.translateContextChars === 'number' && Number.isFinite(patch.translateContextChars)) {
    next.translateContextChars = Math.min(
      MAX_TRANSLATE_CONTEXT_CHARS,
      Math.max(MIN_TRANSLATE_CONTEXT_CHARS, Math.round(patch.translateContextChars))
    );
  }
  return next;
}

/**
 * 读取 UI 设置并兼容旧版本数据；调用方需确保已等待写队列空闲，
 * 或本身正处于写队列中执行。
 */
export async function readUiSettingsRaw(): Promise<UiSettings> {
  const stored = await chrome.storage.local.get(UI_SETTINGS_KEY);
  const value = stored[UI_SETTINGS_KEY] as Record<string, unknown> | undefined;
  const legacyDocked = value?.displayMode === 'docked';
  const next: UiSettings = {
    ...DEFAULT_UI_SETTINGS,
    ...(value as Partial<UiSettings> | undefined),
  };
  if (legacyDocked) {
    // v1.1.14 的独立贴边模式并入浮窗，并记住“最大化”状态。
    next.displayMode = 'floating';
    await chrome.storage.local.set({
      [UI_SETTINGS_KEY]: next,
      [FLOATING_MAXIMIZED_KEY]: true,
    });
  }
  return next;
}

export async function getUiSettings(): Promise<UiSettings> {
  await settingsWriteQueue.idle();
  return readUiSettingsRaw();
}

export function saveUiSettings(patch: Partial<UiSettings>): Promise<UiSettings> {
  return settingsWriteQueue.enqueue(async () => {
    const next = applyUiSettingsPatch(await readUiSettingsRaw(), patch);
    await chrome.storage.local.set({ [UI_SETTINGS_KEY]: next });
    return next;
  });
}
