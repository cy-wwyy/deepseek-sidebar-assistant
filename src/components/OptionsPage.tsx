import { useEffect } from 'react';
import { useSidebarStore } from '../ui/store';
import { SettingsPanel } from './SettingsPanel';
import { Toast } from './Toast';

export function OptionsPage() {
  const ready = useSidebarStore((state) => state.ready);
  const init = useSidebarStore((state) => state.init);

  useEffect(() => {
    // 设置页不恢复上次会话，也不能消费发给侧边栏/浮窗的待处理划词。
    void init({ restoreActive: false, consumePending: false });
  }, [init]);

  return (
    <div className="ds-options-page">
      <div className="ds-options-card">
        <div className="ds-options-head">
          <div>
            <h1>DeepSeek 侧边栏助手</h1>
            <p>设置</p>
          </div>
        </div>
        {!ready ? (
          <div className="ds-loading-inline">正在加载…</div>
        ) : (
          <SettingsPanel />
        )}
      </div>
      <Toast />
    </div>
  );
}
