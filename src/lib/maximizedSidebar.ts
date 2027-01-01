export const DEFAULT_MAXIMIZED_WIDTH = 360;
export const MIN_MAXIMIZED_WIDTH = 320;
export const MAX_MAXIMIZED_WIDTH = 560;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** 浮窗最大化后贴着网页右侧，宽度按视口和拖动值调整。 */
export function clampMaximizedWidth(width: number, viewportWidth: number): number {
  const viewport = Math.max(1, finiteOr(viewportWidth, DEFAULT_MAXIMIZED_WIDTH));
  const maxWidth = Math.min(MAX_MAXIMIZED_WIDTH, viewport);
  const minWidth = Math.min(MIN_MAXIMIZED_WIDTH, maxWidth);
  return Math.min(
    Math.max(Math.round(finiteOr(width, DEFAULT_MAXIMIZED_WIDTH)), minWidth),
    maxWidth
  );
}

export function defaultMaximizedWidth(viewportWidth: number): number {
  return clampMaximizedWidth(DEFAULT_MAXIMIZED_WIDTH, viewportWidth);
}
