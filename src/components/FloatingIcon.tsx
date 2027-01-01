import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { FLOATING_ICON_KEY } from '../core/uiSettings';

const ICON_SIZE = 48;
const ICON_EDGE = 8;
const ICON_IMAGE_URL = chrome.runtime.getURL('icon/float.png');

type Point = { y: number };

function defaultPoint(): Point {
  return {
    y: Math.max(ICON_EDGE, (window.innerHeight - ICON_SIZE) / 2),
  };
}

function clampPoint(point: Point): Point {
  return {
    y: Math.min(
      Math.max(point.y, ICON_EDGE),
      Math.max(ICON_EDGE, window.innerHeight - ICON_SIZE - ICON_EDGE)
    ),
  };
}

function shortcutLabel(): string {
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ||
    navigator.platform ||
    '';
  return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘⇧K' : 'Ctrl+Shift+K';
}

export function FloatingIcon({ onOpen }: { onOpen: () => void }) {
  const [point, setPoint] = useState<Point>(defaultPoint);
  const pointRef = useRef(point);
  pointRef.current = point;
  const shortcut = shortcutLabel();

  useEffect(() => {
    let cancelled = false;
    void chrome.storage.local
      .get(FLOATING_ICON_KEY)
      .then((stored) => {
        if (cancelled) return;
        const saved = stored[FLOATING_ICON_KEY] as
          | { y?: unknown }
          | undefined;
        if (saved && typeof saved.y === 'number' && Number.isFinite(saved.y)) {
          const next = clampPoint({ y: saved.y });
          pointRef.current = next;
          setPoint(next);
        }
      })
      .catch(() => undefined);
    const onResize = () => {
      const next = clampPoint(pointRef.current);
      pointRef.current = next;
      setPoint(next);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const originY = pointRef.current.y;
    let moved = false;

    const onMove = (moveEvent: PointerEvent) => {
      if (
        Math.abs(moveEvent.clientX - startX) > 4 ||
        Math.abs(moveEvent.clientY - startY) > 4
      ) {
        moved = true;
      }
      if (!moved) return;
      const next = clampPoint({
        y: originY + moveEvent.clientY - startY,
      });
      pointRef.current = next;
      setPoint(next);
    };
    const detach = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
    const onUp = () => {
      detach();
      if (moved) {
        void chrome.storage.local
          .set({ [FLOATING_ICON_KEY]: { y: pointRef.current.y } })
          .catch(() => undefined);
      } else {
        onOpen();
      }
    };
    const onCancel = () => detach();

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen();
    }
  };

  return (
    <button
      type="button"
      className="ds-float-icon"
      style={{ top: point.y, right: ICON_EDGE }}
      title={`点击打开 DeepSeek 助手 · 上下拖动调整位置（${shortcut}）`}
      aria-label="打开 DeepSeek 助手"
      onPointerDown={beginDrag}
      onKeyDown={onKeyDown}
    >
      <img
        className="ds-float-icon-logo"
        src={ICON_IMAGE_URL}
        alt=""
        draggable={false}
      />
    </button>
  );
}
