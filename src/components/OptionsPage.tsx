import { useEffect } from 'react';
import { useSidebarStore } from '../ui/store';
import { SettingsPanel } from './SettingsPanel';

export function OptionsPage() {
  const ready = useSidebarStore((state) => state.ready);
  const init = useSidebarStore((state) => state.init);

  useEffect(() => {
    // 设置页不需要恢复侧边栏上一次打开的会话。
    void init({ restoreActive: false });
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
    </div>
  );
}
