import { describe, expect, it, vi } from 'vitest';
import {
  ALL_URLS_ORIGIN,
  CONTENT_SCRIPT_FILE,
  CONTENT_SCRIPT_ID,
  PAGE_ORIGINS,
  buildContentScript,
  isPageAccessGranted,
  notifyPageAccessChangeWith,
  permissionsAffectPageAccess,
  resolvePageAccessWith,
  syncPageContentScriptWith,
  type PageAccessDeps,
} from '../src/core/pageAccess';

function makeDeps(overrides: Partial<PageAccessDeps> = {}): PageAccessDeps {
  return {
    contains: vi.fn(async () => true),
    getRegistered: vi.fn(async () => []),
    register: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    unregister: vi.fn(async () => undefined),
    queryTabs: vi.fn(async () => []),
    executeScript: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('page access permissions', () => {
  it('treats page origins or <all_urls> as page access', async () => {
    expect(
      await isPageAccessGranted(async (origins) =>
        origins.includes('http://*/*')
      )
    ).toBe(true);
    expect(
      await isPageAccessGranted(async (origins) =>
        origins.includes(ALL_URLS_ORIGIN)
      )
    ).toBe(true);
    expect(await isPageAccessGranted(async () => false)).toBe(false);
  });

  it('detects permission changes that affect page access', () => {
    expect(permissionsAffectPageAccess({ origins: ['http://*/*'] })).toBe(true);
    expect(permissionsAffectPageAccess({ origins: ['https://*/*'] })).toBe(true);
    expect(permissionsAffectPageAccess({ origins: [ALL_URLS_ORIGIN] })).toBe(
      true
    );
    expect(permissionsAffectPageAccess({ origins: ['*://*/*'] })).toBe(true);
    expect(
      permissionsAffectPageAccess({ origins: ['https://api.deepseek.com/*'] })
    ).toBe(false);
    expect(
      permissionsAffectPageAccess({ origins: ['https://example.com/*'] })
    ).toBe(true);
    expect(permissionsAffectPageAccess({})).toBe(false);
  });

  it('recognizes specific-site permissions and builds matching script matches', async () => {
    const resolve = await resolvePageAccessWith({
      contains: vi.fn(async () => false),
      getAllOrigins: vi.fn(async () => [
        'https://api.deepseek.com/*',
        'https://example.com/*',
        'http://localhost:3000/*',
      ]),
    });
    expect(resolve).toEqual({
      granted: true,
      matches: ['https://example.com/*', 'http://localhost:3000/*'],
    });
  });

  it('does not treat the required API host permission as page access', async () => {
    const resolve = await resolvePageAccessWith({
      contains: vi.fn(async () => false),
      getAllOrigins: vi.fn(async () => ['https://api.deepseek.com/*']),
    });
    expect(resolve).toEqual({ granted: false, matches: [] });
  });
});

describe('syncPageContentScriptWith', () => {
  it('unregisters the content script when page access is not granted', async () => {
    const deps = makeDeps({ contains: vi.fn(async () => false) });
    const result = await syncPageContentScriptWith(deps);

    expect(result).toEqual({
      granted: false,
      registered: false,
      eligibleTabs: 0,
      injectedTabs: 0,
    });
    expect(deps.unregister).toHaveBeenCalledWith([CONTENT_SCRIPT_ID]);
    expect(deps.register).not.toHaveBeenCalled();
    expect(deps.update).not.toHaveBeenCalled();
  });

  it('ignores unregister errors when the script was never registered', async () => {
    const deps = makeDeps({
      contains: vi.fn(async () => false),
      unregister: vi.fn(async () => {
        throw new Error('not registered');
      }),
    });
    await expect(syncPageContentScriptWith(deps)).resolves.toMatchObject({
      granted: false,
      registered: false,
    });
  });

  it('registers only specific-site matches when user granted selected sites', async () => {
    const deps = makeDeps({
      contains: vi.fn(async () => false),
      getAllOrigins: vi.fn(async () => ['https://example.com/*']),
    });
    const result = await syncPageContentScriptWith(deps);

    expect(result.granted).toBe(true);
    expect(deps.register).toHaveBeenCalledWith(
      buildContentScript(['https://example.com/*'])
    );
  });

  it('registers a manifest-independent content script on first grant', async () => {
    const deps = makeDeps();
    const result = await syncPageContentScriptWith(deps);

    expect(result).toEqual({
      granted: true,
      registered: true,
      eligibleTabs: 0,
      injectedTabs: 0,
    });
    expect(buildContentScript()).toEqual({
      id: CONTENT_SCRIPT_ID,
      matches: [...PAGE_ORIGINS],
      js: [CONTENT_SCRIPT_FILE],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    });
    expect(deps.register).toHaveBeenCalledWith(buildContentScript());
    expect(deps.update).not.toHaveBeenCalled();
  });

  it('updates an existing registration instead of registering twice', async () => {
    const deps = makeDeps({
      getRegistered: vi.fn(async () => [{ id: CONTENT_SCRIPT_ID }]),
    });
    const result = await syncPageContentScriptWith(deps);

    expect(result.registered).toBe(true);
    expect(deps.update).toHaveBeenCalledWith(buildContentScript());
    expect(deps.register).not.toHaveBeenCalled();
  });

  it('does not fail when registration throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deps = makeDeps({
      register: vi.fn(async () => {
        throw new Error('no permission');
      }),
    });
    const result = await syncPageContentScriptWith(deps);

    expect(result.granted).toBe(true);
    expect(result.registered).toBe(false);
    warn.mockRestore();
  });

  it('injects open http/https tabs after grant and skips restricted or failing tabs', async () => {
    const deps = makeDeps({
      queryTabs: vi.fn(async () => [
        { id: 1, url: 'https://example.com/a' },
        { id: 2, url: 'http://example.org/' },
        { id: 3, url: 'chrome://extensions' },
        { url: 'https://no-id.example' },
        { id: 4 },
      ]),
      executeScript: vi.fn(async (tabId: number) => {
        if (tabId === 2) {
          throw new Error('Cannot access contents of the page');
        }
      }),
    });
    const result = await syncPageContentScriptWith(deps, {
      injectOpenTabs: true,
    });

    expect(result.eligibleTabs).toBe(2);
    expect(result.injectedTabs).toBe(1);
    expect(deps.executeScript).toHaveBeenCalledTimes(2);
    expect(deps.executeScript).toHaveBeenCalledWith(1, [CONTENT_SCRIPT_FILE]);
    expect(deps.executeScript).toHaveBeenCalledWith(2, [CONTENT_SCRIPT_FILE]);
  });

  it('tolerates failures when querying tabs', async () => {
    const deps = makeDeps({
      queryTabs: vi.fn(async () => {
        throw new Error('tabs failed');
      }),
    });
    const result = await syncPageContentScriptWith(deps, {
      injectOpenTabs: true,
    });

    expect(result.eligibleTabs).toBe(0);
    expect(result.injectedTabs).toBe(0);
  });
});

describe('notifyPageAccessChangeWith', () => {
  it('notifies only http/https tabs and ignores tabs without a content script', async () => {
    const sendMessage = vi.fn(async (tabId: number) => {
      if (tabId === 2) throw new Error('Could not establish connection');
    });
    const notified = await notifyPageAccessChangeWith(
      {
        queryTabs: vi.fn(async () => [
          { id: 1, url: 'https://example.com/a' },
          { id: 2, url: 'http://example.org/' },
          { id: 3, url: 'chrome://extensions' },
          { url: 'https://no-id.example' },
          { id: 4 },
        ]),
        sendMessage,
      },
      false
    );

    expect(notified).toBe(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenCalledWith(1, {
      type: 'page:set-access',
      granted: false,
    });
    expect(sendMessage).toHaveBeenCalledWith(2, {
      type: 'page:set-access',
      granted: false,
    });
  });

  it('returns zero when tabs cannot be queried', async () => {
    const sendMessage = vi.fn(async () => undefined);
    const notified = await notifyPageAccessChangeWith(
      {
        queryTabs: vi.fn(async () => {
          throw new Error('tabs failed');
        }),
        sendMessage,
      },
      true
    );
    expect(notified).toBe(0);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
