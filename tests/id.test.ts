import { describe, expect, it } from 'vitest';
import { createId } from '../src/core/id';

describe('createId', () => {
  it('uses crypto.randomUUID when available', () => {
    const id = createId('msg', { randomUUID: () => '00000000-0000-4000-8000-000000000000' });
    expect(id).toBe('msg-00000000-0000-4000-8000-000000000000');
  });

  it('falls back when randomUUID is unavailable (insecure http page)', () => {
    const first = createId('msg', {});
    const second = createId('msg', {});
    expect(first).toMatch(/^msg-/);
    expect(second).toMatch(/^msg-/);
    expect(first.length).toBeGreaterThan('msg-'.length);
    expect(first).not.toBe(second);
  });

  it('falls back when randomUUID throws', () => {
    const id = createId('request', {
      randomUUID: () => {
        throw new Error('not available');
      },
    });
    expect(id).toMatch(/^request-.+/);
  });

  it('supports an empty prefix', () => {
    const id = createId('', { randomUUID: () => 'uuid' });
    expect(id).toBe('uuid');
  });
});
