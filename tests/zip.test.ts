import { describe, expect, it } from 'vitest';
import { createStoredZip, crc32 } from '../src/core/zip';
import { readStoredZip } from './zipReader';

describe('createStoredZip', () => {
  it('writes stored entries that can be read back', () => {
    const encoder = new TextEncoder();
    const zip = createStoredZip(
      [
        { name: 'manifest.json', data: encoder.encode('{"a":1}') },
        { name: 'chat_sessions/图片.txt', data: new Uint8Array([1, 2, 3, 255]) },
      ],
      new Date(Date.UTC(2027, 0, 1))
    );
    const entries = readStoredZip(zip);
    expect([...entries.keys()]).toEqual([
      'manifest.json',
      'chat_sessions/图片.txt',
    ]);
    expect(new TextDecoder().decode(entries.get('manifest.json'))).toBe(
      '{"a":1}'
    );
    expect([...(entries.get('chat_sessions/图片.txt') ?? [])]).toEqual([
      1, 2, 3, 255,
    ]);
  });

  it('rejects duplicate and unsafe entry names', () => {
    const empty = new Uint8Array(0);
    expect(() =>
      createStoredZip([
        { name: 'a.txt', data: empty },
        { name: 'a.txt', data: empty },
      ])
    ).toThrow(/重复/);
    expect(() =>
      createStoredZip([{ name: '../a.txt', data: empty }])
    ).toThrow(/无效/);
    expect(() =>
      createStoredZip([{ name: '/a.txt', data: empty }])
    ).toThrow(/无效/);
  });

  it('computes standard CRC32 values', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});
