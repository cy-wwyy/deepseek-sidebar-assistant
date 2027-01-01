import { useEffect, useState } from 'react';
import {
  DEFAULT_TRANSLATE_CONTEXT_CHARS,
  MAX_TRANSLATE_CONTEXT_CHARS,
  MIN_TRANSLATE_CONTEXT_CHARS,
} from '../core/uiSettings';
import { hasPageAccess, PAGE_ORIGINS } from '../core/pageAccess';
import { useSidebarStore } from '../ui/store';

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

export function SettingsPanel() {
  const settings = useSidebarStore((state) => state.settings);
  const saveSettings = useSidebarStore((state) => state.saveSettings);
  const testKey = useSidebarStore((state) => state.testKey);
  const clearKey = useSidebarStore((state) => state.clearKey);
  const setThinking = useSidebarStore((state) => state.setThinking);
  const setSearch = useSidebarStore((state) => state.setSearch);
  const setTranslateTarget = useSidebarStore((state) => state.setTranslateTarget);
  const setDisplayMode = useSidebarStore((state) => state.setDisplayMode);
  const setSelectionToolbar = useSidebarStore((state) => state.setSelectionToolbar);
  const setFloatingIcon = useSidebarStore((state) => state.setFloatingIcon);
  const setTranslateCode = useSidebarStore((state) => state.setTranslateCode);
  const setTranslateContext = useSidebarStore((state) => state.setTranslateContext);
  const setTranslateContextChars = useSidebarStore(
    (state) => state.setTranslateContextChars
  );
  const conversations = useSidebarStore((state) => state.conversations);
  const refreshConversations = useSidebarStore(
    (state) => state.refreshConversations
  );
  const exportConversationMarkdown = useSidebarStore(
    (state) => state.exportConversationMarkdown
  );
  const exportAllJson = useSidebarStore((state) => state.exportAllJson);
  const clearAllHistory = useSidebarStore((state) => state.clearAllHistory);
  const [exportId, setExportId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [translateTarget, setTranslateTargetInput] = useState('简体中文');
  const [contextCharsInput, setContextCharsInput] = useState(
    String(DEFAULT_TRANSLATE_CONTEXT_CHARS)
  );
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pageAccess, setPageAccess] = useState<boolean | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const [screenshotAccess, setScreenshotAccess] = useState<boolean | null>(null);
  const [screenshotBusy, setScreenshotBusy] = useState(false);

  const configured = Boolean(settings?.configured);
  const selectedExportId =
    exportId && conversations.some((item) => item.id === exportId)
      ? exportId
      : conversations[0]?.id ?? '';

  const refreshPermissions = () => {
    void hasPageAccess()
      .then((granted) => setPageAccess(granted))
      .catch(() => setPageAccess(false));
    void chrome.permissions
      .contains({ origins: ['<all_urls>'] })
      .then((granted) => setScreenshotAccess(granted))
      .catch(() => setScreenshotAccess(false));
  };

  useEffect(() => {
    refreshPermissions();
    const onPermissionsChanged = () => refreshPermissions();
    chrome.permissions.onAdded.addListener(onPermissionsChanged);
    chrome.permissions.onRemoved.addListener(onPermissionsChanged);
    return () => {
      chrome.permissions.onAdded.removeListener(onPermissionsChanged);
      chrome.permissions.onRemoved.removeListener(onPermissionsChanged);
    };
  }, []);

  useEffect(() => {
    void refreshConversations();
  }, [refreshConversations]);

  useEffect(() => {
    if (settings?.translateTarget) {
      setTranslateTargetInput(settings.translateTarget);
    }
  }, [settings?.translateTarget]);

  useEffect(() => {
    if (settings?.translateContextChars) {
      setContextCharsInput(String(settings.translateContextChars));
    }
  }, [settings?.translateContextChars]);

  const handleSave = async () => {
    if (!apiKey.trim()) {
      if (configured) {
        setFeedback({ kind: 'ok', text: '未输入新的 API Key，保持不变' });
      } else {
        setFeedback({ kind: 'error', text: '请输入 DeepSeek API Key' });
      }
      return;
    }
    setBusy('save');
    setFeedback(null);
    const result = await saveSettings({ apiKey });
    setBusy(null);
    if (result.ok) {
      setApiKey('');
      setFeedback({ kind: 'ok', text: 'API Key 已保存到本机' });
    } else {
      setFeedback({ kind: 'error', text: result.error || '保存失败' });
    }
  };

  const handleTest = async () => {
    if (!configured) {
      setFeedback({ kind: 'error', text: '请先保存 API Key' });
      return;
    }
    setBusy('test');
    setFeedback(null);
    const result = await testKey();
    setBusy(null);
    setFeedback(
      result.ok
        ? { kind: 'ok', text: '连接正常，API Key 可用' }
        : { kind: 'error', text: result.error || '连接测试失败' }
    );
  };

  const handleClearKey = async () => {
    if (!window.confirm('清除本机保存的 DeepSeek API Key？')) return;
    setBusy('clear');
    setFeedback(null);
    const result = await clearKey();
    setBusy(null);
    setFeedback(
      result.ok
        ? { kind: 'ok', text: '已清除本机 API Key' }
        : { kind: 'error', text: result.error || '清除 API Key 失败' }
    );
  };

  const handleSaveContextChars = async () => {
    if (!contextCharsInput.trim()) {
      setFeedback({
        kind: 'error',
        text: `请输入 ${MIN_TRANSLATE_CONTEXT_CHARS}–${MAX_TRANSLATE_CONTEXT_CHARS} 之间的数字`,
      });
      return;
    }
    const parsed = Number(contextCharsInput);
    if (!Number.isFinite(parsed)) {
      setFeedback({
        kind: 'error',
        text: `请输入 ${MIN_TRANSLATE_CONTEXT_CHARS}–${MAX_TRANSLATE_CONTEXT_CHARS} 之间的数字`,
      });
      return;
    }
    const value = Math.min(
      MAX_TRANSLATE_CONTEXT_CHARS,
      Math.max(MIN_TRANSLATE_CONTEXT_CHARS, Math.round(parsed))
    );
    setContextCharsInput(String(value));
    await setTranslateContextChars(value);
    setFeedback({ kind: 'ok', text: `上下文长度已保存：选区前后各最多 ${value} 个字符` });
  };

  return (
    <div className="ds-settings">
      <section className="ds-settings-section">
        <div className="ds-settings-label-row">
          <h3>DeepSeek API Key</h3>
          <span className={`ds-config-badge ${configured ? 'is-on' : ''}`}>
            {configured ? '已配置' : '未配置'}
          </span>
        </div>
        <p className="ds-settings-hint">
          Key 只保存在本机扩展存储中（明文），请求只发送到 https://api.deepseek.com。
        </p>
        <div className="ds-key-row">
          <input
            className="ds-input"
            type="password"
            value={apiKey}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              configured ? '输入新的 API Key（留空保持不变）' : 'sk-...'
            }
            onChange={(event) => setApiKey(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void handleSave();
              }
            }}
          />
          <button
            type="button"
            className="ds-button ds-button-primary"
            disabled={busy !== null}
            onClick={() => void handleSave()}
          >
            {busy === 'save' ? '保存中…' : '保存'}
          </button>
        </div>
        <div className="ds-settings-actions">
          <button
            type="button"
            className="ds-button"
            disabled={busy !== null}
            onClick={() => void handleTest()}
          >
            {busy === 'test' ? '测试中…' : '测试连接'}
          </button>
          {configured ? (
            <button
              type="button"
              className="ds-button ds-button-danger"
              disabled={busy !== null}
              onClick={() => void handleClearKey()}
            >
              {busy === 'clear' ? '清除中…' : '清除 Key'}
            </button>
          ) : null}
          <a
            className="ds-link"
            href="https://platform.deepseek.com/api_keys"
            target="_blank"
            rel="noreferrer"
          >
            获取 API Key
          </a>
        </div>
        {feedback ? (
          <div
            className={`ds-feedback ${feedback.kind === 'error' ? 'is-error' : 'is-ok'}`}
            role="status"
          >
            {feedback.text}
          </div>
        ) : null}
      </section>

      <section className="ds-settings-section">
        <h3>模型与接口</h3>
        <div className="ds-readonly-row">
          <span>模型</span>
          <code>{settings?.model ?? 'deepseek-flash'}</code>
        </div>
        <div className="ds-readonly-row">
          <span>接口地址</span>
          <code>https://api.deepseek.com</code>
        </div>
        <p className="ds-settings-hint">
          首版为 DeepSeek 专属，协议使用 Anthropic 兼容 Messages / Files API。
        </p>
      </section>

      <section className="ds-settings-section">
        <h3>显示形态</h3>
        <p className="ds-settings-hint">
          只在设置中切换；不提供面板内快捷切换。保存后页面内的悬浮图标、浮窗与工具栏入口按所选形态工作。
        </p>
        <div className="ds-radio-group" role="radiogroup" aria-label="显示形态">
          <label
            className={`ds-radio ${
              settings?.displayMode === 'sidepanel' ? 'is-selected' : ''
            }`}
          >
            <input
              type="radio"
              name="display-mode"
              checked={settings?.displayMode === 'sidepanel'}
              onChange={() => void setDisplayMode('sidepanel')}
            />
            <span>
              <strong>原生侧边栏</strong>
              <small>使用 Chrome / Edge 原生 Side Panel。</small>
            </span>
          </label>
          <label
            className={`ds-radio ${
              settings?.displayMode === 'floating' ? 'is-selected' : ''
            }`}
          >
            <input
              type="radio"
              name="display-mode"
              checked={settings?.displayMode === 'floating'}
              onChange={() => void setDisplayMode('floating')}
            />
            <span>
              <strong>页面浮窗</strong>
              <small>
                在网页内显示可拖动、可调整大小的对话窗口；拖动标题栏移动，拖动四边或四角调整宽高。标题栏可最大化贴边显示，并可恢复浮窗。
              </small>
            </span>
          </label>
        </div>
        <label className="ds-switch-row">
          <span>
            <strong>划词工具条</strong>
            <small>选中文字后显示“解读 / 翻译 / 引用 / 复制”。</small>
          </span>
          <input
            type="checkbox"
            checked={settings?.selectionToolbar ?? true}
            onChange={(event) => void setSelectionToolbar(event.target.checked)}
          />
        </label>
        <label className="ds-switch-row">
          <span>
            <strong>页面悬浮图标</strong>
            <small>
              仅浮窗模式生效；窗口关闭时显示在页面右侧，点击展开，可上下拖动调整位置。
            </small>
          </span>
          <input
            type="checkbox"
            checked={settings?.floatingIcon ?? true}
            onChange={(event) => void setFloatingIcon(event.target.checked)}
          />
        </label>
      </section>

      <section className="ds-settings-section">
        <div className="ds-settings-label-row">
          <h3>页面访问权限</h3>
          <span className={`ds-config-badge ${pageAccess ? 'is-on' : ''}`}>
            {pageAccess === null ? '检查中' : pageAccess ? '已授权' : '未授权'}
          </span>
        </div>
        <p className="ds-settings-hint">
          用于读取当前页正文、显示划词工具条、页面悬浮图标/浮窗和截图提问；
          仅限 http/https 页面。API Key 不会下发给 content script。
        </p>
        <div className="ds-settings-actions">
          <button
            type="button"
            className="ds-button ds-button-primary"
            disabled={pageBusy || pageAccess === true}
            onClick={() => {
              setPageBusy(true);
              void chrome.permissions
                .request({ origins: PAGE_ORIGINS })
                .then((granted) => {
                  if (!granted) {
                    setPageAccess(false);
                    setFeedback({ kind: 'error', text: '未授予页面访问权限' });
                    return;
                  }
                  setPageAccess(true);
                  // background 会监听 permissions.onAdded 动态注册脚本并尝试注入已打开的网页。
                  setFeedback({
                    kind: 'ok',
                    text: '已授权页面访问，页面工具已启用（无法注入的已开网页刷新后生效）',
                  });
                })
                .catch((error: unknown) => {
                  setFeedback({
                    kind: 'error',
                    text: error instanceof Error ? error.message : '授权失败',
                  });
                })
                .finally(() => setPageBusy(false));
            }}
          >
            {pageBusy ? '等待授权…' : pageAccess ? '已授权' : '授权页面访问'}
          </button>
          <button
            type="button"
            className="ds-button"
            onClick={() => refreshPermissions()}
          >
            重新检查
          </button>
        </div>
        <p className="ds-settings-hint" style={{ marginTop: 10, marginBottom: 0 }}>
          页面权限是可选授权；未授权时不会向任何网页注入脚本，扩展仍可使用侧边栏聊天，但无法读取页面或显示页面内工具。
          授权后弹出 Chrome 权限确认即可；之后无需再次授权。授权成功后会立即尝试为已打开的普通网页注入页面脚本，无法注入的页面刷新后生效。
        </p>
      </section>

      <section className="ds-settings-section">
        <div className="ds-settings-label-row">
          <h3>截图权限</h3>
          <span className={`ds-config-badge ${screenshotAccess ? 'is-on' : ''}`}>
            {screenshotAccess === null
              ? '检查中'
              : screenshotAccess
                ? '已授权'
                : '未授权'}
          </span>
        </div>
        <p className="ds-settings-hint">
          截图需要浏览器级“所有网站”访问权限（&lt;all_urls&gt;），因为 Chrome 的
          captureVisibleTab 只接受 &lt;all_urls&gt; 或由用户手势授予的
          activeTab，而侧边栏内的按钮不会授予 activeTab。首次授权后即可使用截图提问，之后无需重复授权。
        </p>
        <div className="ds-settings-actions">
          <button
            type="button"
            className="ds-button ds-button-primary"
            disabled={screenshotBusy || screenshotAccess === true}
            onClick={() => {
              setScreenshotBusy(true);
              void chrome.permissions
                .request({ origins: ['<all_urls>'] })
                .then((granted) => {
                  setScreenshotAccess(granted);
                  if (granted) {
                    // <all_urls> 同时覆盖页面访问，background 会监听授权变化并注册页面脚本。
                    setPageAccess(true);
                  }
                })
                .catch(() => setScreenshotAccess(false))
                .finally(() => setScreenshotBusy(false));
            }}
          >
            {screenshotBusy
              ? '等待授权…'
              : screenshotAccess
                ? '已授权'
                : '授权截图访问'}
          </button>
          <button
            type="button"
            className="ds-button"
            onClick={() => refreshPermissions()}
          >
            重新检查
          </button>
        </div>
      </section>

      <section className="ds-settings-section">
        <h3>对话功能</h3>
        <p className="ds-settings-hint">
          以下功能统一在设置页控制；输入框下方不再显示快捷开关。受 DeepSeek API 限制，关闭“深度思考”且开启“智能搜索”时，本地页面读取/页内搜索工具不可用。
        </p>
        <label className="ds-switch-row">
          <span>
            <strong>深度思考</strong>
            <small>发送请求时开启 thinking；不再在输入框下方提供临时开关。</small>
          </span>
          <input
            type="checkbox"
            checked={Boolean(settings?.thinking)}
            onChange={(event) => void setThinking(event.target.checked)}
          />
        </label>
        <label className="ds-switch-row">
          <span>
            <strong>智能搜索</strong>
            <small>声明 deepseek_web_search；阅读链接始终启用。不再在输入框下方提供临时开关。</small>
          </span>
          <input
            type="checkbox"
            checked={Boolean(settings?.search)}
            onChange={(event) => void setSearch(event.target.checked)}
          />
        </label>
      </section>

      <section className="ds-settings-section">
        <h3>划词翻译</h3>
        <p className="ds-settings-hint">
          选中文字后显示选项工具条；点击任一选项后工具条立即收起。译文卡片显示在选区下方，不打开侧边栏，也不写入对话历史。
        </p>
        <label className="ds-switch-row">
          <span>
            <strong>代码直译</strong>
            <small>
              选中代码、命令或配置时，用目标语言逐句说明它实际做什么；关闭后只做普通翻译，代码保持原样。
            </small>
          </span>
          <input
            type="checkbox"
            checked={settings?.translateCode ?? true}
            onChange={(event) => void setTranslateCode(event.target.checked)}
          />
        </label>
        <label className="ds-switch-row">
          <span>
            <strong>参考上下文</strong>
            <small>
              翻译时附带选区前后的页面文字作为参考，帮助模型理解语言和语义。上下文只作参考，不会出现在结果中。
            </small>
          </span>
          <input
            type="checkbox"
            checked={settings?.translateContext ?? true}
            onChange={(event) => void setTranslateContext(event.target.checked)}
          />
        </label>
        <p className="ds-settings-hint" style={{ marginTop: 10, marginBottom: 6 }}>
          上下文长度（选区前后各最多取多少字符，
          {MIN_TRANSLATE_CONTEXT_CHARS}–{MAX_TRANSLATE_CONTEXT_CHARS}）
        </p>
        <div className="ds-key-row">
          <input
            className="ds-input"
            type="number"
            min={MIN_TRANSLATE_CONTEXT_CHARS}
            max={MAX_TRANSLATE_CONTEXT_CHARS}
            step={100}
            disabled={!(settings?.translateContext ?? true)}
            value={contextCharsInput}
            onChange={(event) => setContextCharsInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void handleSaveContextChars();
              }
            }}
          />
          <button
            type="button"
            className="ds-button"
            disabled={!(settings?.translateContext ?? true)}
            onClick={() => void handleSaveContextChars()}
          >
            保存
          </button>
        </div>
        <p className="ds-settings-hint" style={{ marginTop: 8 }}>
          开启上下文后，选区前后最多各{' '}
          {settings?.translateContextChars ?? DEFAULT_TRANSLATE_CONTEXT_CHARS}{' '}
          个字符会随翻译请求发送给 DeepSeek；关闭时只发送选中内容。长度修改后，对之后发起的翻译生效。
        </p>
        <h3 style={{ marginTop: 16 }}>翻译目标语言</h3>
        <p className="ds-settings-hint">
          划词“翻译”默认英译中；目标语言可自定义（如“简体中文”“English”“日本語”）。代码直译的人话说明也使用该语言。
        </p>
        <div className="ds-key-row">
          <input
            className="ds-input"
            value={translateTarget}
            placeholder="简体中文"
            onChange={(event) => setTranslateTargetInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (translateTarget.trim()) {
                  void setTranslateTarget(translateTarget.trim());
                  setFeedback({ kind: 'ok', text: '翻译目标语言已保存' });
                }
              }
            }}
          />
          <button
            type="button"
            className="ds-button"
            disabled={!translateTarget.trim() || busy !== null}
            onClick={() => {
              if (!translateTarget.trim()) return;
              void setTranslateTarget(translateTarget.trim());
              setFeedback({ kind: 'ok', text: '翻译目标语言已保存' });
            }}
          >
            保存
          </button>
        </div>
      </section>

      <section className="ds-settings-section">
        <h3>历史管理</h3>
        <p className="ds-settings-hint">
          对话与截图只保存在本机 IndexedDB。导出内容可能包含页面正文、截图和引用来源，请妥善保管。
        </p>
        <div className="ds-key-row">
          <select
            className="ds-input"
            aria-label="选择要导出的对话"
            value={selectedExportId}
            disabled={conversations.length === 0}
            onChange={(event) => setExportId(event.target.value)}
          >
            {conversations.length === 0 ? (
              <option value="">暂无对话</option>
            ) : (
              conversations.map((conversation) => (
                <option key={conversation.id} value={conversation.id}>
                  {conversation.title || '新对话'}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            className="ds-button"
            disabled={!selectedExportId}
            onClick={() => void exportConversationMarkdown(selectedExportId)}
          >
            导出对话（Markdown）
          </button>
        </div>
        <div className="ds-settings-actions">
          <button
            type="button"
            className="ds-button"
            onClick={() => void refreshConversations()}
          >
            刷新列表
          </button>
          <button
            type="button"
            className="ds-button"
            onClick={() => void exportAllJson()}
          >
            导出全部（JSON）
          </button>
          <button
            type="button"
            className="ds-button ds-button-danger"
            onClick={() => {
              if (window.confirm('清空本机全部对话历史？清空后不可恢复。')) {
                void clearAllHistory();
              }
            }}
          >
            清空全部历史
          </button>
        </div>
      </section>

      <section className="ds-settings-section">
        <h3>当前版本</h3>
        <p className="ds-settings-hint">
          v1.1.28：修复稳定性、权限与数据一致性问题（页面权限撤销即时生效、会话增量写入、设置并发保护、界面与提示完善）。
        </p>
      </section>
    </div>
  );
}
