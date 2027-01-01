import { crc32 } from '../src/core/zip';

/** 测试辅助：解析只使用 stored 方式的 ZIP，校验签名、大小和 CRC。 */
export function readStoredZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  if (eocdOffset < 0 || view.getUint32(eocdOffset, true) !== 0x06054b50) {
    throw new Error('missing end of central directory');
  }
  const count = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (centralOffset + centralSize !== eocdOffset) {
    throw new Error('central directory size mismatch');
  }
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('missing central directory header');
    }
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength)
    );
    if (method !== 0) throw new Error(`unsupported compression ${method}`);
    if (compressedSize !== uncompressedSize) {
      throw new Error('stored entry size mismatch');
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('missing local file header');
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(dataStart, dataStart + uncompressedSize);
    if (crc32(data) !== expectedCrc) throw new Error('crc mismatch');
    if (entries.has(name)) throw new Error(`duplicate entry ${name}`);
    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function readJsonEntry(
  entries: Map<string, Uint8Array>,
  name: string
): unknown {
  const bytes = entries.get(name);
  if (!bytes) throw new Error(`missing entry ${name}`);
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}
