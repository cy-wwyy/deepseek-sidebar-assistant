/** 只接受可安全用于链接的 http/https URL，其余返回 null。 */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // 非法或相对 URL
  }
  return null;
}

/** 规范化 http/https 页面 URL（去除 hash）；非法 URL 返回 null。 */
export function normalizePageUrl(value: unknown): string | null {
  const safe = safeHttpUrl(value);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/** 判断两个 URL 是否指向同一个 http/https 页面（忽略 hash）。 */
export function isSamePageUrl(left: unknown, right: unknown): boolean {
  const a = normalizePageUrl(left);
  const b = normalizePageUrl(right);
  return a !== null && b !== null && a === b;
}

/** 安全提取主机名；URL 非法时返回空字符串而不是抛错。 */
export function safeHostname(value: unknown): string {
  const safe = safeHttpUrl(value);
  if (!safe) return '';
  try {
    return new URL(safe).hostname;
  } catch {
    return '';
  }
}

/** 过滤、规范化并去重一组待打开的 http/https URL。 */
export function uniqueHttpUrls(value: unknown, limit = 10): string[] {
  if (!Array.isArray(value)) return [];
  const urls: string[] = [];
  for (const item of value) {
    const safe = safeHttpUrl(item);
    if (!safe || urls.includes(safe)) continue;
    urls.push(safe);
    if (urls.length >= limit) break;
  }
  return urls;
}
