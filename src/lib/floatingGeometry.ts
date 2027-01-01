export type FloatingGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const MIN_FLOAT_WIDTH = 320;
export const MIN_FLOAT_HEIGHT = 420;
export const FLOAT_EDGE = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function defaultFloatingGeometry(
  viewportWidth: number,
  viewportHeight: number
): FloatingGeometry {
  const width = Math.min(
    430,
    Math.max(MIN_FLOAT_WIDTH, viewportWidth - 32)
  );
  const height = Math.min(
    660,
    Math.max(MIN_FLOAT_HEIGHT, viewportHeight - 48)
  );
  return {
    x: Math.max(FLOAT_EDGE, viewportWidth - width - 24),
    y: Math.max(
      FLOAT_EDGE,
      Math.min(24, viewportHeight - height - FLOAT_EDGE)
    ),
    width,
    height,
  };
}

export function clampFloatingGeometry(
  value: FloatingGeometry,
  viewportWidth: number,
  viewportHeight: number
): FloatingGeometry {
  const maxWidth = Math.max(MIN_FLOAT_WIDTH, viewportWidth - 16);
  const maxHeight = Math.max(MIN_FLOAT_HEIGHT, viewportHeight - 16);
  const width = Math.min(Math.max(value.width, MIN_FLOAT_WIDTH), maxWidth);
  const height = Math.min(Math.max(value.height, MIN_FLOAT_HEIGHT), maxHeight);
  const x = clamp(
    value.x,
    FLOAT_EDGE,
    Math.max(FLOAT_EDGE, viewportWidth - width - FLOAT_EDGE)
  );
  const y = clamp(
    value.y,
    FLOAT_EDGE,
    Math.max(FLOAT_EDGE, viewportHeight - height - FLOAT_EDGE)
  );
  return { x, y, width, height };
}

/**
 * 按拖动的边/角计算新尺寸：
 * - 东/南边只改变宽高；西/北边同时移动位置并改变宽高；
 * - 最小 320×420；始终限制在视口内并保留 8px 边距。
 */
export function resizeFloatingGeometry(
  origin: FloatingGeometry,
  direction: ResizeDirection,
  deltaX: number,
  deltaY: number,
  viewportWidth: number,
  viewportHeight: number
): FloatingGeometry {
  const right = origin.x + origin.width;
  const bottom = origin.y + origin.height;
  let left = origin.x;
  let top = origin.y;
  let nextRight = right;
  let nextBottom = bottom;

  if (direction.includes('e')) {
    const minRight = origin.x + MIN_FLOAT_WIDTH;
    const maxRight = Math.max(minRight, viewportWidth - FLOAT_EDGE);
    nextRight = clamp(origin.x + origin.width + deltaX, minRight, maxRight);
  }
  if (direction.includes('w')) {
    const maxLeft = Math.max(FLOAT_EDGE, right - MIN_FLOAT_WIDTH);
    left = clamp(origin.x + deltaX, FLOAT_EDGE, maxLeft);
  }
  if (direction.includes('s')) {
    const minBottom = origin.y + MIN_FLOAT_HEIGHT;
    const maxBottom = Math.max(minBottom, viewportHeight - FLOAT_EDGE);
    nextBottom = clamp(
      origin.y + origin.height + deltaY,
      minBottom,
      maxBottom
    );
  }
  if (direction.includes('n')) {
    const maxTop = Math.max(FLOAT_EDGE, bottom - MIN_FLOAT_HEIGHT);
    top = clamp(origin.y + deltaY, FLOAT_EDGE, maxTop);
  }

  return clampFloatingGeometry(
    {
      x: left,
      y: top,
      width: nextRight - left,
      height: nextBottom - top,
    },
    viewportWidth,
    viewportHeight
  );
}
