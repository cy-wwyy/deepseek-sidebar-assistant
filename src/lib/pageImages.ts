import type { PageImageInfo, PageImageListResult } from '../core/types';
import { isElementVisible } from './pageStructure';

export const MAX_PAGE_IMAGES = 12;

type ImageCandidate = {
  info: Omit<PageImageInfo, 'index'>;
};

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function resolveImageUrl(
  img: HTMLImageElement,
  pageUrl: string
): string | null {
  const rawSrc = img.getAttribute('src') || '';
  const lazySrc =
    img.getAttribute('data-src') ||
    img.getAttribute('data-original') ||
    img.getAttribute('data-lazy-src') ||
    '';
  let raw = '';
  if (
    lazySrc &&
    (!rawSrc || (rawSrc.startsWith('data:') && img.naturalWidth <= 1))
  ) {
    raw = lazySrc;
  }
  if (!raw) raw = rawSrc;
  if (!raw) {
    const srcset = img.getAttribute('srcset') || '';
    const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
    raw = first || '';
  }
  if (!raw) raw = img.currentSrc || '';
  raw = raw.trim();
  if (!raw) return null;
  if (/^(data|blob):/i.test(raw)) return raw;
  try {
    return new URL(raw, pageUrl).href;
  } catch {
    return null;
  }
}

function normalizeInputUrl(value: string, pageUrl: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(data|blob):/i.test(trimmed)) return trimmed;
  try {
    return new URL(trimmed, pageUrl).href;
  } catch {
    return null;
  }
}

function isUnsupportedFormat(url: string): boolean {
  return /^data:image\/svg/i.test(url) || /\.svg(?:$|[?#])/i.test(url);
}

function collectCandidates(doc: Document, pageUrl: string): ImageCandidate[] {
  const seen = new Set<string>();
  const candidates: ImageCandidate[] = [];
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    if (img.closest('header, nav, footer, aside')) continue;
    if (!isElementVisible(img)) continue;
    const url = resolveImageUrl(img, pageUrl);
    if (!url || seen.has(url) || isUnsupportedFormat(url)) continue;
    const rect = img.getBoundingClientRect();
    const naturalWidth = img.naturalWidth || 0;
    const naturalHeight = img.naturalHeight || 0;
    const width = Math.round(Math.max(naturalWidth, rect.width || 0));
    const height = Math.round(Math.max(naturalHeight, rect.height || 0));
    if (width < 120 || height < 60) continue;

    const alt = cleanText(img.getAttribute('alt') ?? img.getAttribute('aria-label') ?? '');
    const figure = img.closest('figure');
    const caption = cleanText(
      figure?.querySelector('figcaption')?.textContent ?? ''
    );
    const container = figure ?? img.closest('p, li, div, section');
    let nearby = cleanText(container?.textContent ?? '');
    if (nearby.length > 200) nearby = `${nearby.slice(0, 200)}…`;

    seen.add(url);
    candidates.push({
      info: {
        url,
        ...(alt ? { alt } : {}),
        ...(caption ? { caption } : {}),
        ...(nearby && nearby !== caption ? { nearbyText: nearby } : {}),
        width,
        height,
        inMainContent: Boolean(
          img.closest('article, main, [role="main"]')
        ),
      },
    });
  }
  // 正文区域图片优先，组内保持 DOM 顺序
  candidates.sort(
    (a, b) => Number(b.info.inMainContent) - Number(a.info.inMainContent)
  );
  return candidates;
}

/** 提取当前页面中适合作为文章插图的图片列表（最多返回 12 张，仅元数据）。 */
export function extractPageImages(
  doc: Document,
  pageUrl: string
): PageImageListResult {
  const all = collectCandidates(doc, pageUrl);
  const selected = all.slice(0, MAX_PAGE_IMAGES);
  return {
    title: cleanText(doc.title ?? '') || '未命名页面',
    url: pageUrl,
    totalImages: all.length,
    images: selected.map((candidate, index) => ({
      ...candidate.info,
      index: index + 1,
    })),
  };
}

/** 按 list_page_images 的序号或图片 URL 定位候选图片。 */
export function findPageImage(
  doc: Document,
  pageUrl: string,
  locator: { index?: number; url?: string }
): PageImageInfo | null {
  const all = collectCandidates(doc, pageUrl);
  if (typeof locator.index === 'number') {
    if (
      !Number.isInteger(locator.index) ||
      locator.index < 1 ||
      locator.index > Math.min(MAX_PAGE_IMAGES, all.length)
    ) {
      return null;
    }
    const candidate = all[locator.index - 1];
    return candidate ? { ...candidate.info, index: locator.index } : null;
  }
  if (typeof locator.url === 'string') {
    const normalized = normalizeInputUrl(locator.url, pageUrl);
    if (!normalized) return null;
    const position = all.findIndex(
      (candidate) =>
        candidate.info.url === normalized || candidate.info.url === locator.url
    );
    if (position < 0) return null;
    const candidate = all[position];
    return candidate
      ? { ...candidate.info, index: position + 1 }
      : null;
  }
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

/** data:/blob: 图片可在 content script 内直接转换为 data URL；http(s) 交给后台获取。 */
export async function resolveInlineImageDataUrl(
  url: string
): Promise<string | undefined> {
  if (/^data:/i.test(url)) return url;
  if (!/^blob:/i.test(url)) return undefined;
  try {
    const response = await fetch(url);
    const blob = await response.blob();
    return await blobToDataUrl(blob);
  } catch {
    return undefined;
  }
}
