import { createSerialQueue } from './serialQueue';

export const PAGE_ORIGINS = ['http://*/*', 'https://*/*'];
export const ALL_URLS_ORIGIN = '<all_urls>';
export const CONTENT_SCRIPT_ID = 'deepseek-page-assistant';
export const CONTENT_SCRIPT_FILE = 'content-scripts/content.js';

export type PageContentScript = {
  id: string;
  matches: string[];
  js: string[];
  runAt: 'document_idle';
  persistAcrossSessions: boolean;
};

export type PageAccessSyncResult = {
  granted: boolean;
  registered: boolean;
  eligibleTabs: number;
  injectedTabs: number;
};

export type PageAccessDeps = {
  contains: (origins: string[]) => Promise<boolean>;
  getRegistered: (ids: string[]) => Promise<Array<{ id: string }>>;
  register: (script: PageContentScript) => Promise<void>;
  update: (script: PageContentScript) => Promise<void>;
  unregister: (ids: string[]) => Promise<void>;
  queryTabs: () => Promise<Array<{ id?: number; url?: string }>>;
  executeScript: (tabId: number, files: string[]) => Promise<void>;
};

export type PageAccessNotifyDeps = {
  queryTabs: () => Promise<Array<{ id?: number; url?: string }>>;
  sendMessage: (tabId: number, message: unknown) => Promise<unknown>;
};

function httpTabs(
  tabs: Array<{ id?: number; url?: string }>
): Array<{ id: number; url: string }> {
  return tabs.filter(
    (tab): tab is { id: number; url: string } =>
      typeof tab.id === 'number' &&
      typeof tab.url === 'string' &&
      /^https?:\/\//i.test(tab.url)
  );
}

export function permissionsAffectPageAccess(permissions: {
  origins?: string[];
}): boolean {
  const origins = permissions.origins ?? [];
  return origins.some(
    (origin) =>
      origin === ALL_URLS_ORIGIN ||
      origin === '*://*/*' ||
      origin === 'http://*/*' ||
      origin === 'https://*/*'
  );
}

/** 页面访问已授权：显式授权 http/https，或授予了包含它们的 <all_urls>（截图权限）。 */
export function isPageAccessGranted(
  contains: (origins: string[]) => Promise<boolean>
): Promise<boolean> {
  return Promise.all([
    contains(PAGE_ORIGINS).catch(() => false),
    contains([ALL_URLS_ORIGIN]).catch(() => false),
  ]).then(([page, all]) => page || all);
}

export function buildContentScript(): PageContentScript {
  return {
    id: CONTENT_SCRIPT_ID,
    matches: [...PAGE_ORIGINS],
    js: [CONTENT_SCRIPT_FILE],
    runAt: 'document_idle',
    persistAcrossSessions: true,
  };
}

/**
 * 根据页面访问权限同步动态内容脚本的注册状态；授权后可选地为已打开的
 * http/https 标签页主动注入一次（失败不影响后续刷新后的动态注入）。
 */
export async function syncPageContentScriptWith(
  deps: PageAccessDeps,
  options: { injectOpenTabs?: boolean; script?: PageContentScript } = {}
): Promise<PageAccessSyncResult> {
  const granted = await isPageAccessGranted(deps.contains);
  if (!granted) {
    try {
      await deps.unregister([CONTENT_SCRIPT_ID]);
    } catch {
      // 尚未注册或已被移除，忽略
    }
    return {
      granted: false,
      registered: false,
      eligibleTabs: 0,
      injectedTabs: 0,
    };
  }

  const script = options.script ?? buildContentScript();
  let registered = false;
  try {
    const existing = await deps.getRegistered([CONTENT_SCRIPT_ID]);
    if (existing.length > 0) {
      await deps.update(script);
    } else {
      await deps.register(script);
    }
    registered = true;
  } catch (error) {
    console.warn('Failed to register page content script', error);
  }

  let eligibleTabs = 0;
  let injectedTabs = 0;
  if (options.injectOpenTabs) {
    let tabs: Array<{ id?: number; url?: string }> = [];
    try {
      tabs = await deps.queryTabs();
    } catch {
      tabs = [];
    }
    const targets = httpTabs(tabs);
    eligibleTabs = targets.length;
    for (const tab of targets) {
      try {
        await deps.executeScript(tab.id, [CONTENT_SCRIPT_FILE]);
        injectedTabs += 1;
      } catch {
        // 受限页面或注入失败，刷新后由动态注册接管
      }
    }
  }

  return { granted: true, registered, eligibleTabs, injectedTabs };
}

export function getChromePageAccessDeps(): PageAccessDeps {
  return {
    contains: (origins) => chrome.permissions.contains({ origins }),
    getRegistered: (ids) =>
      chrome.scripting.getRegisteredContentScripts({ ids }),
    register: async (script) => {
      await chrome.scripting.registerContentScripts([script]);
    },
    update: async (script) => {
      await chrome.scripting.updateContentScripts([script]);
    },
    unregister: (ids) => chrome.scripting.unregisterContentScripts({ ids }),
    queryTabs: () => chrome.tabs.query({}),
    executeScript: (tabId, files) =>
      chrome.scripting
        .executeScript({ target: { tabId }, files })
        .then(() => undefined),
  };
}

const syncSerial = createSerialQueue();

/** 串行化同步，避免并发注册/更新互相覆盖或抛 Duplicate script ID。 */
export function syncPageContentScript(
  options: { injectOpenTabs?: boolean } = {}
): Promise<PageAccessSyncResult> {
  return syncSerial.enqueue(() =>
    syncPageContentScriptWith(getChromePageAccessDeps(), options)
  );
}

/**
 * 通知已注入脚本的 http/https 页面启用或停用扩展 UI。
 * 页面可能没有注入脚本（未授权、受限页面、已刷新失效），发送失败直接忽略。
 */
export async function notifyPageAccessChangeWith(
  deps: PageAccessNotifyDeps,
  granted: boolean
): Promise<number> {
  let tabs: Array<{ id?: number; url?: string }> = [];
  try {
    tabs = await deps.queryTabs();
  } catch {
    return 0;
  }
  let notified = 0;
  for (const tab of httpTabs(tabs)) {
    try {
      await deps.sendMessage(tab.id, { type: 'page:set-access', granted });
      notified += 1;
    } catch {
      // 没有 content script 或页面已卸载
    }
  }
  return notified;
}

export function notifyPageAccessChange(granted: boolean): Promise<number> {
  return notifyPageAccessChangeWith(
    {
      queryTabs: () => chrome.tabs.query({}),
      sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
    },
    granted
  );
}

export function hasPageAccess(): Promise<boolean> {
  return isPageAccessGranted((origins) =>
    chrome.permissions.contains({ origins })
  );
}
