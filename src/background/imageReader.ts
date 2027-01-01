import { safeHttpUrl } from '../lib/url';
import { parseImageDataUrl, uploadImageBytes } from './screenshot';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 20000;

function startsWithBytes(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

/** 通过文件头识别图片类型，只接受 deepseek-flash 支持的 JPEG/PNG/GIF/WebP。 */
export function detectImageMediaType(bytes: Uint8Array): string | null {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes.length >= 12 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function normalizeSupportedImageType(
  value: string | null | undefined
): string | null {
  const type = (value ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/png' || type === 'image/gif' || type === 'image/webp') {
    return type;
  }
  return null;
}

export async function fetchImageBytes(
  url: string
): Promise<{ bytes: Uint8Array; mediaType: string }> {
  const safe = safeHttpUrl(url);
  if (!safe) {
    throw new Error('不支持的图片地址');
  }
  let response: Response;
  try {
    response = await fetch(safe, {
      credentials: 'include',
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('获取图片超时，请重试');
    }
    throw new Error(
      error instanceof Error ? `获取图片失败：${error.message}` : '获取图片失败'
    );
  }
  if (!response.ok) {
    throw new Error(`获取图片失败（HTTP ${response.status}）`);
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    throw new Error('图片过大（最多 8MB）');
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('图片过大（最多 8MB）');
  }
  const bytes = new Uint8Array(buffer);
  const mediaType =
    detectImageMediaType(bytes) ??
    normalizeSupportedImageType(response.headers.get('content-type'));
  if (!mediaType) {
    throw new Error('不支持的图片格式（仅支持 JPEG/PNG/GIF/WebP）');
  }
  return { bytes, mediaType };
}

export async function uploadPageImage(
  source: { url: string; dataUrl?: string },
  cache?: Map<string, { fileId: string; mediaType: string }>
): Promise<{ fileId: string; mediaType: string }> {
  const cacheKey = safeHttpUrl(source.url);
  if (cacheKey) {
    const cached = cache?.get(cacheKey);
    if (cached) return cached;
  }
  let bytes: Uint8Array;
  let mediaType: string;
  if (source.dataUrl) {
    const parsed = parseImageDataUrl(source.dataUrl);
    bytes = parsed.bytes;
    const detected =
      detectImageMediaType(bytes) ??
      normalizeSupportedImageType(parsed.mediaType);
    if (!detected) {
      throw new Error('不支持的图片格式（仅支持 JPEG/PNG/GIF/WebP）');
    }
    mediaType = detected;
  } else {
    const fetched = await fetchImageBytes(source.url);
    bytes = fetched.bytes;
    mediaType = fetched.mediaType;
  }
  if (bytes.byteLength === 0) {
    throw new Error('图片内容为空');
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('图片过大（最多 8MB）');
  }
  const uploaded = await uploadImageBytes(bytes, mediaType, '上传图片');
  if (cacheKey) {
    cache?.set(cacheKey, uploaded);
  }
  return uploaded;
}
