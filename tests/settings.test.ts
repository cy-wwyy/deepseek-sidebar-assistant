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
      displayMode: 'floating',
      translateContextChars: 99999,
    });

    expect(status.configured).toBe(true);
    expect(status.thinking).toBe(true);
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

  it('clamps context length into the allowed range', async () => {
    const ui = await saveUiSettings({ translateContextChars: 1 });
    expect(ui.translateContextChars).toBe(100);
  });
});
