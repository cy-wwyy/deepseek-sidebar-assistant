import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as rpc from '../core/rpc';
import type { PendingSelection } from '../core/types';
import {
  clampFloatingGeometry,
  defaultFloatingGeometry,
  resizeFloatingGeometry,
  type FloatingGeometry,
  type ResizeDirection,
} from '../lib/floatingGeometry';
import {
  clampMaximizedWidth,
  defaultMaximizedWidth,
} from '../lib/maximizedSidebar';
import { containWheelScroll } from '../lib/scrollGuard';
import { useSidebarStore } from '../ui/store';
import { SidebarApp } from './SidebarApp';

const RESIZE_HANDLES: ResizeDirection[] = [
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw',
];

function isInteractiveTarget(target: Element): boolean {
  return Boolean(
    target.closest('button, a, input, textarea, summary, [role="button"]')
  );
}

export function FloatingWindow({
  open,
  onClose,
  pending,
  onConsumePending,
}: {
  open: boolean;
  onClose: () => void;
  pending?: PendingSelection | null;
  onConsumePending?: () => void;
}) {
  const ready = useSidebarStore((state) => state.ready);
  const applyPending = useSidebarStore((state) => state.applyPending);
  const [geometry, setGeometry] = useState<FloatingGeometry>(() =>
    defaultFloatingGeometry(window.innerWidth, window.innerHeight)
  );
  const [maximized, setMaximized] = useState(false);
  const [maximizedWidth, setMaximizedWidth] = useState(() =>
    defaultMaximizedWidth(window.innerWidth)
  );
  const geometryRef = useRef(geometry);
  const maximizedWidthRef = useRef(maximizedWidth);
  const rootRef = useRef<HTMLDivElement>(null);
  geometryRef.current = geometry;
  maximizedWidthRef.current = maximizedWidth;

  useEffect(() => {
    if (!open || !rootRef.current) return;
    return containWheelScroll(rootRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void rpc
      .getFloatingState()
      .then((stored) => {
        if (cancelled) return;
        const savedGeometry = stored.geometry as
          | Partial<FloatingGeometry>
          | undefined;
        if (savedGeometry) {
          setGeometry(
            clampFloatingGeometry(
              {
                ...defaultFloatingGeometry(window.innerWidth, window.innerHeight),
                ...savedGeometry,
              },
              window.innerWidth,
              window.innerHeight
            )
          );
        }
        setMaximized(stored.maximized);
        setMaximizedWidth(
          clampMaximizedWidth(
            typeof stored.maximizedWidth === 'number'
              ? stored.maximizedWidth
              : defaultMaximizedWidth(window.innerWidth),
            window.innerWidth
          )
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    const onResize = () => {
      setGeometry((current) =>
        clampFloatingGeometry(current, window.innerWidth, window.innerHeight)
      );
      setMaximizedWidth((current) =>
        clampMaximizedWidth(current, window.innerWidth)
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!open || !ready || !pending) return;
    const next = pending;
    onConsumePending?.();
    void applyPending(next);
  }, [open, pending, ready, applyPending, onConsumePending]);

  if (!open) return null;

  const persist = (value: FloatingGeometry) => {
    void rpc.saveFloatingGeometry(value).catch(() => undefined);
  };

  const persistMaximizedWidth = (value: number) => {
    void rpc.saveMaximizedWidth(value).catch(() => undefined);
  };

  const toggleMaximized = () => {
    const next = !maximized;
    setMaximized(next);
    void rpc.saveFloatingMaximized(next).catch(() => undefined);
  };

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as Element;
    if (!target.closest('.ds-header') || isInteractiveTarget(target)) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...geometryRef.current };
    let latest = origin;

    const onMove = (moveEvent: PointerEvent) => {
      latest = clampFloatingGeometry(
        {
          ...origin,
          x: origin.x + moveEvent.clientX - startX,
          y: origin.y + moveEvent.clientY - startY,
        },
        window.innerWidth,
        window.innerHeight
      );
      geometryRef.current = latest;
      setGeometry(latest);
    };
    const detach = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
    const onUp = () => {
      detach();
      persist(latest);
    };
    const onCancel = () => detach();

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  };

  const beginResize = (
    event: ReactPointerEvent<HTMLDivElement>,
    direction: ResizeDirection
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...geometryRef.current };
    let latest = origin;

    const onMove = (moveEvent: PointerEvent) => {
      latest = resizeFloatingGeometry(
        origin,
        direction,
        moveEvent.clientX - startX,
        moveEvent.clientY - startY,
        window.innerWidth,
        window.innerHeight
      );
      geometryRef.current = latest;
      setGeometry(latest);
    };
    const detach = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
    const onUp = () => {
      detach();
      persist(latest);
    };
    const onCancel = () => detach();

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  };

  const beginMaximizedResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const origin = maximizedWidthRef.current;
    let latest = origin;

    const onMove = (moveEvent: PointerEvent) => {
      latest = clampMaximizedWidth(
        origin + (startX - moveEvent.clientX),
        window.innerWidth
      );
      maximizedWidthRef.current = latest;
      setMaximizedWidth(latest);
    };
    const detach = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
    const onUp = () => {
      detach();
      persistMaximizedWidth(latest);
    };
    const onCancel = () => {
      detach();
      persistMaximizedWidth(latest);
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  };

  return (
    <div
      className={`ds-float-window${maximized ? ' is-maximized' : ''}`}
      ref={rootRef}
      style={
        maximized
          ? { width: maximizedWidth }
          : {
              left: geometry.x,
              top: geometry.y,
              width: geometry.width,
              height: geometry.height,
            }
      }
      onPointerDown={maximized ? undefined : beginDrag}
      role="dialog"
      aria-label={maximized ? 'DeepSeek 贴边侧栏' : 'DeepSeek 对话浮窗'}
      tabIndex={-1}
    >
      <div className="ds-float-body">
        <SidebarApp
          surface="floating"
          onClose={onClose}
          maximized={maximized}
          onToggleMaximize={toggleMaximized}
        />
      </div>
      {maximized ? (
        <div
          className="ds-maximized-resize-handle"
          onPointerDown={beginMaximizedResize}
          title="拖动调整侧栏宽度"
          aria-hidden="true"
        />
      ) : (
        <>
          {RESIZE_HANDLES.map((direction) => (
            <div
              key={direction}
              className={`ds-float-resize-handle is-${direction}`}
              onPointerDown={(event) => beginResize(event, direction)}
              aria-hidden="true"
            />
          ))}
          <div className="ds-float-resize-grip" aria-hidden="true" />
        </>
      )}
    </div>
  );
}
