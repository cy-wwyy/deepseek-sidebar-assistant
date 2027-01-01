type CryptoLike = { randomUUID?: () => string };

function fallbackSuffix(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 生成带前缀的本地唯一 ID。
 * `crypto.randomUUID` 只在安全上下文可用：浮窗运行在 content script 中，
 * 普通 http:// 页面下它是 undefined，因此必须提供降级实现。
 */
export function createId(prefix: string, cryptoLike?: CryptoLike): string {
  let suffix = '';
  const source =
    cryptoLike ??
    (typeof globalThis !== 'undefined'
      ? (globalThis.crypto as CryptoLike | undefined)
      : undefined);
  if (source && typeof source.randomUUID === 'function') {
    try {
      suffix = source.randomUUID();
    } catch {
      suffix = '';
    }
  }
  if (!suffix) {
    suffix = fallbackSuffix();
  }
  return prefix ? `${prefix}-${suffix}` : suffix;
}
