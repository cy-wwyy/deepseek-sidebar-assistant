import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearApiKey,
  getSettings,
  getSettingsStatus,
  SETTINGS_KEY,
  saveSettings,
} from '../src/core/settings';
import {
  getUiSettings,
  saveUiSettings,
  UI_SETTINGS_KEY,
} from '../src/core/uiSettings';

let stored: Record<string, unknown> = {};

function createStorageMock() {
  return {
    get: vi.fn(async (key: string | string[]) => {
      await Promise.resolve();
      const keys = Array.isArray(key) ? key : [key];
      const result: Record<string, unknown> = {};
      for (const item of keys) {
        if (item in stored) {
          result[item] = structuredClone(stored[item]);
        }
      }
      return result;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      await Promise.resolve();
      for (const [key, value] of Object.entries(items)) {
        stored[key] = structuredClone(value);
      }
    }),
  };
}

beforeEach(() => {
  stored = {};
  vi.stubGlobal('chrome', {
    storage: { local: createStorageMock() },
  });
});

describe('settings write serialization', () => {
  it('keeps both concurrent boolean toggles', async () => {
    await Promise.all([
      saveSettings({ thinking: true }),
      saveSettings({ search: true }),
    ]);

    const settings = await getSettings();
    expect(settings.thinking).toBe(true);
    expect(settings.search).toBe(true);
  });

  it('does not resurrect a cleared API key during a concurrent save', async () => {
    await saveSettings({ apiKey: 'sk-test' });
    await Promise.all([
      clearApiKey(),
      saveSettings({ thinking: true }),
    ]);

    const settings = await getSettings();
    expect(settings.apiKey).toBeUndefined();
    expect(settings.thinking).toBe(true);
    expect(stored[SETTINGS_KEY]).not.toHaveProperty('apiKey');
  });

  it('keeps both concurrent UI setting updates', async () => {
    await Promise.all([
      saveUiSettings({ selectionToolbar: false }),
      saveUiSettings({ floatingIcon: false }),
    ]);

    const ui = await getUiSettings();
    expect(ui.selectionToolbar).toBe(false);
    expect(ui.floatingIcon).toBe(false);
  });

  it('persists deep settings and UI patches together', async () => {
    const status = await saveSettings({
      apiKey: '  sk-abc  ',
      thinking: true,
      localTools: false,
      displayMode: 'floating',
      translateContextChars: 99999,
    });

    expect(status.configured).toBe(true);
    expect(status.thinking).toBe(true);
    expect(status.localTools).toBe(false);
    expect(status.followUpSuggestions).toBe(true);
    await saveSettings({ followUpSuggestions: false });
    expect((await getSettingsStatus()).followUpSuggestions).toBe(false);
    expect(status.displayMode).toBe('floating');
    expect(status.translateContextChars).toBe(3000);
    expect(stored[UI_SETTINGS_KEY]).toMatchObject({
      displayMode: 'floating',
      translateContextChars: 3000,
    });
  });

  it('waits for pending writes before reading', async () => {
    const pending = saveSettings({ thinking: true });
    const status = await getSettingsStatus();
    await pending;

    expect(status.thinking).toBe(true);
  });

  it('uses preset templates until the user explicitly saves templates', async () => {
    const initial = await getSettingsStatus();
    expect(initial.promptTemplates.length).toBeGreaterThanOrEqual(3);
    expect(initial.promptTemplates.map((template) => template.name)).toContain(
      '总结当前页面'
    );

    await saveSettings({ promptTemplates: [] });
    expect((await getSettingsStatus()).promptTemplates).toEqual([]);

    await chrome.storage.local.set({
      [SETTINGS_KEY]: {
        thinking: false,
        search: false,
        localTools: true,
        translateTarget: '简体中文',
        promptTemplates: [{ id: 'mine', name: '我的', content: '内容' }],
      },
    });
    expect((await getSettingsStatus()).promptTemplates).toEqual([
      { id: 'mine', name: '我的', content: '内容' },
    ]);
  });

  it('saves custom instructions and prompt templates with sanitization', async () => {
    const status = await saveSettings({
      customInstructions: '  请简洁回答  ',
      promptTemplates: [
        { id: 't1', name: ' 总结 ', content: ' 总结要点 ' },
        { id: '', name: '自动 ID', content: '内容' },
        { id: 'bad', name: '   ', content: '无效' },
      ],
    });
    expect(status.customInstructions).toBe('请简洁回答');
    expect(status.promptTemplates).toEqual([
      { id: 't1', name: '总结', content: '总结要点' },
      { id: 'tpl-2', name: '自动 ID', content: '内容' },
    ]);
    expect((await getSettings()).promptTemplates).toHaveLength(2);

    const cleared = await saveSettings({
      customInstructions: '   ',
      promptTemplates: [],
    });
    expect(cleared.customInstructions).toBe('');
    expect(cleared.promptTemplates).toEqual([]);
    expect((await getSettingsStatus()).customInstructions).toBe('');
  });

  it('defaults local page tools to enabled for older stored settings', async () => {
    await chrome.storage.local.set({
      deepseekSidebarSettings: { thinking: false, search: false, translateTarget: '简体中文' },
    });
    const status = await getSettingsStatus();
    expect(status.localTools).toBe(true);
    await saveSettings({ localTools: false });
    expect((await getSettings()).localTools).toBe(false);
  });

  it('clamps context length into the allowed range', async () => {
    const ui = await saveUiSettings({ translateContextChars: 1 });
    expect(ui.translateContextChars).toBe(100);
  });
});
