import { describe, expect, it } from 'vitest';
import { safeHostname, safeHttpUrl } from '../src/lib/url';

describe('safeHttpUrl', () => {
  it('accepts http and https URLs', () => {
    expect(safeHttpUrl('https://example.com/a?b=1')).toBe(
      'https://example.com/a?b=1'
    );
    expect(safeHttpUrl(' http://example.com ')).toBe('http://example.com/');
  });

  it('rejects non-http protocols and malformed URLs', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('file:///etc/passwd')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(safeHttpUrl('')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl(undefined)).toBeNull();
    expect(safeHttpUrl(42)).toBeNull();
  });
});

describe('safeHostname', () => {
  it('extracts hostname or returns an empty string', () => {
    expect(safeHostname('https://example.com/path')).toBe('example.com');
    expect(safeHostname('javascript:alert(1)')).toBe('');
    expect(safeHostname('bad')).toBe('');
  });
});
