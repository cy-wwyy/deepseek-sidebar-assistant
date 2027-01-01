import {
  createPresetPromptTemplates,
  sanitizeCustomInstructions,
  sanitizePromptTemplates,
} from './prompts';
import { settingsWriteQueue } from './settingsQueue';
import {
  DEEPSEEK_MODEL,
  type DeepSeekSettings,
  type SettingsSavePatch,
  type SettingsStatus,
} from './types';
import {
  applyUiSettingsPatch,
  getUiSettings,
  readUiSettingsRaw,
  UI_SETTINGS_KEY,
  type UiSettings,
} from './uiSettings';

export const SETTINGS_KEY = 'deepseekSidebarSettings';

const DEFAULT_SETTINGS: DeepSeekSettings = {
  thinking: false,
  search: false,
  localTools: true,
  followUpSuggestions: true,
  customInstructions: '',
  promptTemplates: [],
  translateTarget: '简体中文',
};

async function readSettingsRaw(): Promise<DeepSeekSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const value = stored[SETTINGS_KEY] as Partial<DeepSeekSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    // 旧版本没有该字段时默认开启本地页面工具。
    localTools: value?.localTools !== false,
    followUpSuggestions: value?.followUpSuggestions !== false,
    customInstructions: sanitizeCustomInstructions(value?.customInstructions),
    // 尚未保存过模板字段时使用内置预设；用户主动清空保存的 [] 会继续保持为空。
    promptTemplates:
      value?.promptTemplates === undefined
        ? createPresetPromptTemplates()
        : sanitizePromptTemplates(value.promptTemplates),
  };
}

export async function getSettings(): Promise<DeepSeekSettings> {
  await settingsWriteQueue.idle();
  return readSettingsRaw();
}

function toSettingsStatus(
  settings: DeepSeekSettings,
  ui: UiSettings
): SettingsStatus {
  return {
    configured: Boolean(settings.apiKey?.trim()),
    thinking: settings.thinking,
    search: settings.search,
    localTools: settings.localTools !== false,
    followUpSuggestions: settings.followUpSuggestions !== false,
    customInstructions: settings.customInstructions,
    promptTemplates: settings.promptTemplates,
    translateTarget: settings.translateTarget,
    displayMode: ui.displayMode,
    selectionToolbar: ui.selectionToolbar,
    floatingIcon: ui.floatingIcon,
    translateCode: ui.translateCode,
    translateContext: ui.translateContext,
    translateContextChars: ui.translateContextChars,
    model: DEEPSEEK_MODEL,
  };
}

export async function getSettingsStatus(): Promise<SettingsStatus> {
  const [settings, ui] = await Promise.all([getSettings(), getUiSettings()]);
  return toSettingsStatus(settings, ui);
}

export function saveSettings(patch: SettingsSavePatch): Promise<SettingsStatus> {
  return settingsWriteQueue.enqueue(async () => {
    const current = await readSettingsRaw();
    const next: DeepSeekSettings = { ...current };

    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      next.apiKey = patch.apiKey.trim();
    }
    if (typeof patch.thinking === 'boolean') {
      next.thinking = patch.thinking;
    }
    if (typeof patch.search === 'boolean') {
      next.search = patch.search;
    }
    if (typeof patch.localTools === 'boolean') {
      next.localTools = patch.localTools;
    }
    if (typeof patch.followUpSuggestions === 'boolean') {
      next.followUpSuggestions = patch.followUpSuggestions;
    }
    if (typeof patch.customInstructions === 'string') {
      next.customInstructions = sanitizeCustomInstructions(
        patch.customInstructions
      );
    }
    if (Array.isArray(patch.promptTemplates)) {
      next.promptTemplates = sanitizePromptTemplates(patch.promptTemplates);
    }
    if (typeof patch.translateTarget === 'string' && patch.translateTarget.trim()) {
      next.translateTarget = patch.translateTarget.trim();
    }

    await chrome.storage.local.set({ [SETTINGS_KEY]: next });

    const uiPatch: Partial<UiSettings> = {
      ...(patch.displayMode !== undefined ? { displayMode: patch.displayMode } : {}),
      ...(patch.selectionToolbar !== undefined
        ? { selectionToolbar: patch.selectionToolbar }
        : {}),
      ...(patch.floatingIcon !== undefined ? { floatingIcon: patch.floatingIcon } : {}),
      ...(patch.translateCode !== undefined ? { translateCode: patch.translateCode } : {}),
      ...(patch.translateContext !== undefined
        ? { translateContext: patch.translateContext }
        : {}),
      ...(patch.translateContextChars !== undefined
        ? { translateContextChars: patch.translateContextChars }
        : {}),
    };
    const hasUiPatch = Object.keys(uiPatch).length > 0;
    const currentUi = await readUiSettingsRaw();
    const ui = hasUiPatch ? applyUiSettingsPatch(currentUi, uiPatch) : currentUi;
    if (hasUiPatch) {
      await chrome.storage.local.set({ [UI_SETTINGS_KEY]: ui });
    }
    return toSettingsStatus(next, ui);
  });
}

export function clearApiKey(): Promise<SettingsStatus> {
  return settingsWriteQueue.enqueue(async () => {
    const current = await readSettingsRaw();
    const { apiKey: _removed, ...rest } = current;
    await chrome.storage.local.set({ [SETTINGS_KEY]: rest });
    return toSettingsStatus(rest, await readUiSettingsRaw());
  });
}
