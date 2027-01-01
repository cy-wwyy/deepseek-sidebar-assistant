import { describe, expect, it } from 'vitest';
import {
  detectImageMediaType,
  normalizeSupportedImageType,
} from '../src/background/imageReader';

describe('detectImageMediaType', () => {
  it('detects supported image signatures', () => {
    expect(detectImageMediaType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe(
      'image/png'
    );
    expect(detectImageMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      'image/jpeg'
    );
    expect(detectImageMediaType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39]))).toBe(
      'image/gif'
    );
    expect(
      detectImageMediaType(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
        ])
      )
    ).toBe('image/webp');
  });

  it('returns null for unsupported content', () => {
    expect(detectImageMediaType(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull();
    expect(detectImageMediaType(new Uint8Array([]))).toBeNull();
  });
});

describe('normalizeSupportedImageType', () => {
  it('normalizes headers and rejects unsupported types', () => {
    expect(normalizeSupportedImageType('image/jpeg; charset=binary')).toBe(
      'image/jpeg'
    );
    expect(normalizeSupportedImageType('image/jpg')).toBe('image/jpeg');
    expect(normalizeSupportedImageType('image/webp')).toBe('image/webp');
    expect(normalizeSupportedImageType('image/svg+xml')).toBeNull();
    expect(normalizeSupportedImageType(null)).toBeNull();
  });
});
