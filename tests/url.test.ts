import { describe, expect, it } from 'vitest';
import {
  isSamePageUrl,
  normalizePageUrl,
  safeHostname,
  safeHttpUrl,
  uniqueHttpUrls,
} from '../src/lib/url';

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

describe('uniqueHttpUrls', () => {
  it('filters non-http urls, dedupes and limits results', () => {
    expect(
      uniqueHttpUrls([
        'https://example.com/a',
        'javascript:alert(1)',
        'https://example.com/a',
        ' http://example.com/b ',
        'file:///etc/passwd',
      ])
    ).toEqual(['https://example.com/a', 'http://example.com/b']);
    expect(uniqueHttpUrls(['https://example.com/a', 'https://example.com/b'], 1)).toEqual([
      'https://example.com/a',
    ]);
    expect(uniqueHttpUrls('not-an-array')).toEqual([]);
  });
});

describe('page URL comparison', () => {
  it('normalizes http urls and ignores hashes', () => {
    expect(normalizePageUrl('https://example.com/a?x=1#top')).toBe(
      'https://example.com/a?x=1'
    );
    expect(normalizePageUrl('javascript:alert(1)')).toBeNull();
    expect(isSamePageUrl('https://example.com/a#one', 'https://example.com/a#two')).toBe(true);
    expect(isSamePageUrl('https://example.com/a', 'https://example.com/b')).toBe(false);
    expect(isSamePageUrl('bad', 'bad')).toBe(false);
  });
});
