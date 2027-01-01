import * as rpc from '../../core/rpc';
import type { DisplayMode, SettingsSavePatch } from '../../core/types';
import type { SidebarState, StoreContext } from './types';

type SettingsActions = Pick<
  SidebarState,
  | 'refreshSettings'
  | 'saveSettings'
  | 'clearKey'
  | 'testKey'
  | 'setThinking'
  | 'setSearch'
  | 'setLocalTools'
  | 'setFollowUpSuggestions'
  | 'setTranslateTarget'
  | 'setDisplayMode'
  | 'setSelectionToolbar'
  | 'setFloatingIcon'
  | 'setTranslateCode'
  | 'setTranslateContext'
  | 'setTranslateContextChars'
>;

export function createSettingsActions({
  set,
  get,
}: StoreContext): SettingsActions {
  const savePatch = async (patch: SettingsSavePatch): Promise<void> => {
    try {
      const settings = await rpc.saveSettings(patch);
      set({
        settings,
        ...(settings.followUpSuggestions === false ? { followUps: [] } : {}),
      });
    } catch (error) {
      get().showToast(error instanceof Error ? error.message : '保存设置失败');
    }
  };

  return {
    refreshSettings: async () => {
      try {
        const settings = await rpc.getSettingsStatus();
        set({
          settings,
          ...(settings.followUpSuggestions === false ? { followUps: [] } : {}),
        });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : '读取设置失败');
      }
    },

    saveSettings: async (patch) => {
      try {
        const settings = await rpc.saveSettings(patch);
        set({
          settings,
          ...(settings.followUpSuggestions === false ? { followUps: [] } : {}),
        });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : '保存设置失败',
        };
      }
    },

    clearKey: async () => {
      try {
        const settings = await rpc.clearApiKey();
        set({ settings });
        get().showToast('已清除 API Key');
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : '清除 API Key 失败';
        get().showToast(message);
        return { ok: false, error: message };
      }
    },

    testKey: async () => {
      try {
        await rpc.testConnection();
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : '连接测试失败',
        };
      }
    },

    setThinking: (value) => savePatch({ thinking: value }),
    setSearch: (value) => savePatch({ search: value }),
    setLocalTools: (value) => savePatch({ localTools: value }),
    setFollowUpSuggestions: (value) =>
      savePatch({ followUpSuggestions: value }),
    setTranslateTarget: (value) => savePatch({ translateTarget: value }),
    setDisplayMode: (value: DisplayMode) => savePatch({ displayMode: value }),
    setSelectionToolbar: (value) => savePatch({ selectionToolbar: value }),
    setFloatingIcon: (value) => savePatch({ floatingIcon: value }),
    setTranslateCode: (value) => savePatch({ translateCode: value }),
    setTranslateContext: (value) => savePatch({ translateContext: value }),
    setTranslateContextChars: (value) => savePatch({ translateContextChars: value }),
  };
}
