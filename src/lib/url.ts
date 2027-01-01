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
