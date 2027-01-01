import { describe, expect, it } from 'vitest';
import {
  clampMaximizedWidth,
  defaultMaximizedWidth,
} from '../src/lib/maximizedSidebar';

describe('maximized floating window width', () => {
  it('uses 360px by default when there is enough room', () => {
    expect(defaultMaximizedWidth(1200)).toBe(360);
  });

  it('keeps the panel inside the viewport', () => {
    expect(defaultMaximizedWidth(320)).toBe(320);
    expect(defaultMaximizedWidth(280)).toBe(280);
  });

  it('clamps dragging to the allowed width range', () => {
    expect(clampMaximizedWidth(120, 1200)).toBe(320);
    expect(clampMaximizedWidth(900, 1200)).toBe(560);
    expect(clampMaximizedWidth(900, 500)).toBe(500);
  });
});
