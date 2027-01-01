import { describe, expect, it } from 'vitest';
import {
  clampFloatingGeometry,
  defaultFloatingGeometry,
  resizeFloatingGeometry,
  FLOAT_EDGE,
  MIN_FLOAT_HEIGHT,
  MIN_FLOAT_WIDTH,
  type FloatingGeometry,
} from '../src/lib/floatingGeometry';

const viewport = { width: 1200, height: 900 };
const origin: FloatingGeometry = { x: 200, y: 100, width: 400, height: 500 };

describe('floating window geometry', () => {
  it('creates a default window inside the viewport', () => {
    const geometry = defaultFloatingGeometry(viewport.width, viewport.height);
    expect(geometry).toEqual({ x: 746, y: 24, width: 430, height: 660 });
    expect(geometry.x + geometry.width).toBeLessThanOrEqual(viewport.width - FLOAT_EDGE);
    expect(geometry.y + geometry.height).toBeLessThanOrEqual(viewport.height - FLOAT_EDGE);
  });

  it('clamps size and position to the viewport', () => {
    const clamped = clampFloatingGeometry(
      { x: -100, y: -100, width: 5000, height: 5000 },
      viewport.width,
      viewport.height
    );
    expect(clamped).toEqual({
      x: FLOAT_EDGE,
      y: FLOAT_EDGE,
      width: viewport.width - 16,
      height: viewport.height - 16,
    });
  });

  it('resizes width from the east and west edges', () => {
    const east = resizeFloatingGeometry(origin, 'e', 80, 40, viewport.width, viewport.height);
    expect(east).toMatchObject({ x: 200, y: 100, width: 480, height: 500 });

    const west = resizeFloatingGeometry(origin, 'w', -120, 40, viewport.width, viewport.height);
    expect(west).toMatchObject({ x: 80, y: 100, width: 520, height: 500 });
  });

  it('resizes height from the north and south edges', () => {
    const south = resizeFloatingGeometry(origin, 's', 30, 90, viewport.width, viewport.height);
    expect(south).toMatchObject({ x: 200, y: 100, width: 400, height: 590 });

    const north = resizeFloatingGeometry(origin, 'n', 30, -80, viewport.width, viewport.height);
    expect(north).toMatchObject({ x: 200, y: 20, width: 400, height: 580 });
  });

  it('resizes from corners and keeps the opposite corner fixed', () => {
    const se = resizeFloatingGeometry(origin, 'se', 60, 70, viewport.width, viewport.height);
    expect(se).toEqual({ x: 200, y: 100, width: 460, height: 570 });

    const nw = resizeFloatingGeometry(origin, 'nw', 50, 40, viewport.width, viewport.height);
    expect(nw).toEqual({ x: 250, y: 140, width: 350, height: 460 });

    const ne = resizeFloatingGeometry(origin, 'ne', 60, 40, viewport.width, viewport.height);
    expect(ne).toEqual({ x: 200, y: 140, width: 460, height: 460 });

    const sw = resizeFloatingGeometry(origin, 'sw', -60, 40, viewport.width, viewport.height);
    expect(sw).toEqual({ x: 140, y: 100, width: 460, height: 540 });
  });

  it('enforces minimum size when shrinking', () => {
    const shrunk = resizeFloatingGeometry(origin, 'se', -1000, -1000, viewport.width, viewport.height);
    expect(shrunk.width).toBe(MIN_FLOAT_WIDTH);
    expect(shrunk.height).toBe(MIN_FLOAT_HEIGHT);
    expect(shrunk.x).toBe(200);
    expect(shrunk.y).toBe(100);

    const fromWest = resizeFloatingGeometry(origin, 'w', 1000, 0, viewport.width, viewport.height);
    expect(fromWest.width).toBe(MIN_FLOAT_WIDTH);
    expect(fromWest.x + fromWest.width).toBe(origin.x + origin.width);
  });

  it('does not grow past the viewport edges', () => {
    const east = resizeFloatingGeometry(
      { x: 800, y: 100, width: 320, height: 500 },
      'e',
      1000,
      0,
      viewport.width,
      viewport.height
    );
    expect(east.x + east.width).toBe(viewport.width - FLOAT_EDGE);

    const north = resizeFloatingGeometry(origin, 'n', 0, -1000, viewport.width, viewport.height);
    expect(north.y).toBe(FLOAT_EDGE);
    expect(north.height).toBe(500 + 100 - FLOAT_EDGE);

    const south = resizeFloatingGeometry(
      { x: 200, y: 300, width: 400, height: 500 },
      's',
      0,
      1000,
      viewport.width,
      viewport.height
    );
    expect(south.y + south.height).toBe(viewport.height - FLOAT_EDGE);
  });
});
