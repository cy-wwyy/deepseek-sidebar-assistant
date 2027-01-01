export type ZipEntryInput = {
  name: string;
  data: Uint8Array;
};

const LOCAL_FILE_SIGNATURE = 0x04034b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const UTF8_FLAG = 0x0800;
const VERSION = 20;
const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = date.getUTCSeconds();
  return {
    dosTime: (hours << 11) | (minutes << 5) | Math.floor(seconds / 2),
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  };
}

function writeUint16(
  view: DataView,
  offset: number,
  value: number
): void {
  view.setUint16(offset, value, true);
}

function writeUint32(
  view: DataView,
  offset: number,
  value: number
): void {
  view.setUint32(offset, value >>> 0, true);
}

/**
 * 生成只使用 stored（不压缩）方式的 ZIP；DSH 的会话导入只接受合法 ZIP，
 * 其中 stored 与 deflated 均可，stored 可避免浏览器端缺少同步压缩实现。
 */
export function createStoredZip(
  entries: readonly ZipEntryInput[],
  date: Date = new Date()
): Uint8Array {
  if (entries.length > MAX_UINT16) {
    throw new Error('ZIP 文件条目过多');
  }
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = toDosDateTime(date);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  const names = new Set<string>();
  let offset = 0;

  for (const entry of entries) {
    if (!entry.name) {
      throw new Error('ZIP 条目名称不能为空');
    }
    if (
      entry.name.startsWith('/') ||
      entry.name.includes('\\') ||
      entry.name.split('/').includes('..')
    ) {
      throw new Error(`ZIP 条目名称无效：${entry.name}`);
    }
    if (names.has(entry.name)) {
      throw new Error(`ZIP 条目名称重复：${entry.name}`);
    }
    names.add(entry.name);

    const nameBytes = encoder.encode(entry.name);
    if (nameBytes.length > MAX_UINT16) {
      throw new Error('ZIP 条目名称过长');
    }
    if (entry.data.length > MAX_UINT32) {
      throw new Error('ZIP 条目过大');
    }
    const checksum = crc32(entry.data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    writeUint32(localView, 0, LOCAL_FILE_SIGNATURE);
    writeUint16(localView, 4, VERSION);
    writeUint16(localView, 6, UTF8_FLAG);
    writeUint16(localView, 8, 0);
    writeUint16(localView, 10, dosTime);
    writeUint16(localView, 12, dosDate);
    writeUint32(localView, 14, checksum);
    writeUint32(localView, 18, entry.data.length);
    writeUint32(localView, 22, entry.data.length);
    writeUint16(localView, 26, nameBytes.length);
    writeUint16(localView, 28, 0);
    localHeader.set(nameBytes, 30);

    if (offset + localHeader.length + entry.data.length > MAX_UINT32) {
      throw new Error('ZIP 文件超过 4 GB 上限');
    }

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    writeUint32(centralView, 0, CENTRAL_DIRECTORY_SIGNATURE);
    writeUint16(centralView, 4, VERSION);
    writeUint16(centralView, 6, VERSION);
    writeUint16(centralView, 8, UTF8_FLAG);
    writeUint16(centralView, 10, 0);
    writeUint16(centralView, 12, dosTime);
    writeUint16(centralView, 14, dosDate);
    writeUint32(centralView, 16, checksum);
    writeUint32(centralView, 20, entry.data.length);
    writeUint32(centralView, 24, entry.data.length);
    writeUint16(centralView, 28, nameBytes.length);
    writeUint16(centralView, 30, 0);
    writeUint16(centralView, 32, 0);
    writeUint16(centralView, 34, 0);
    writeUint16(centralView, 36, 0);
    writeUint32(centralView, 38, 0);
    writeUint32(centralView, 42, offset);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + entry.data.length;
  }

  const centralSize = centralParts.reduce(
    (size, part) => size + part.length,
    0
  );
  if (offset + centralSize + 22 > MAX_UINT32) {
    throw new Error('ZIP 文件超过 4 GB 上限');
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  writeUint32(endView, 0, END_OF_CENTRAL_DIRECTORY_SIGNATURE);
  writeUint16(endView, 4, 0);
  writeUint16(endView, 6, 0);
  writeUint16(endView, 8, entries.length);
  writeUint16(endView, 10, entries.length);
  writeUint32(endView, 12, centralSize);
  writeUint32(endView, 16, offset);
  writeUint16(endView, 20, 0);

  const zip = new Uint8Array(offset + centralSize + end.length);
  let position = 0;
  for (const part of localParts) {
    zip.set(part, position);
    position += part.length;
  }
  for (const part of centralParts) {
    zip.set(part, position);
    position += part.length;
  }
  zip.set(end, position);
  return zip;
}
