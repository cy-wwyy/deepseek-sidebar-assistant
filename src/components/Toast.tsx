import { useSidebarStore } from '../ui/store';

export function Toast() {
  const toast = useSidebarStore((state) => state.toast);
  if (!toast) return null;
  return (
    <div className="ds-toast" role="status">
      {toast}
    </div>
  );
}
