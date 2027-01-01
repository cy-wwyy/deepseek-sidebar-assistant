/* @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_PAGE_IMAGES,
  extractPageImages,
  findPageImage,
  resolveInlineImageDataUrl,
} from '../src/lib/pageImages';

function mockRect(
  img: HTMLImageElement,
  width: number,
  height: number
): void {
  vi.spyOn(img, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

afterEach(() => {
  document.body.innerHTML = '';
  document.title = '';
  vi.restoreAllMocks();
});

describe('extractPageImages', () => {
  it('filters small/hidden/header images and prefers main-content images', () => {
    document.title = '图片文章';
    document.body.innerHTML = `
      <header><img id="logo" src="/logo.png" alt="logo"></header>
      <aside><img id="side" src="/side.png" alt="侧栏图"></aside>
      <p><img id="inline" src="https://example.com/a.jpg" alt="示意图"></p>
      <article>
        <figure>
          <img id="hero" src="/hero.png" alt="架构图">
          <figcaption>系统架构</figcaption>
        </figure>
        <img id="icon" src="/icon.png" alt="小图标">
        <img id="hidden" src="/hidden.png" alt="隐藏" hidden>
        <img id="svg" src="/diagram.svg" alt="矢量图">
        <img id="hero-dup" src="/hero.png" alt="重复图">
      </article>
    `;
    const configs: Record<string, [number, number]> = {
      logo: [600, 100],
      side: [300, 200],
      inline: [400, 200],
      hero: [800, 500],
      icon: [32, 32],
      hidden: [800, 500],
      svg: [800, 500],
      'hero-dup': [800, 500],
    };
    for (const [id, [width, height]] of Object.entries(configs)) {
      mockRect(document.getElementById(id) as HTMLImageElement, width, height);
    }

    const result = extractPageImages(document, 'https://example.com/post');
    expect(result.title).toBe('图片文章');
    expect(result.url).toBe('https://example.com/post');
    expect(result.totalImages).toBe(2);
    expect(result.images.map((image) => image.index)).toEqual([1, 2]);
    // 正文区域图片排在前面
    expect(result.images[0]).toMatchObject({
      index: 1,
      url: 'https://example.com/hero.png',
      alt: '架构图',
      caption: '系统架构',
      width: 800,
      height: 500,
      inMainContent: true,
    });
    expect(result.images[1]).toMatchObject({
      index: 2,
      url: 'https://example.com/a.jpg',
      alt: '示意图',
      inMainContent: false,
    });
  });

  it('caps the returned list at MAX_PAGE_IMAGES while keeping totalImages', () => {
    document.body.innerHTML = Array.from(
      { length: MAX_PAGE_IMAGES + 3 },
      (_, index) => `<img id="img${index}" src="/img${index}.jpg">`
    ).join('');
    for (let index = 0; index < MAX_PAGE_IMAGES + 3; index += 1) {
      mockRect(
        document.getElementById(`img${index}`) as HTMLImageElement,
        400,
        300
      );
    }
    const result = extractPageImages(document, 'https://example.com/gallery');
    expect(result.totalImages).toBe(MAX_PAGE_IMAGES + 3);
    expect(result.images).toHaveLength(MAX_PAGE_IMAGES);
  });

  it('reads lazy data-src and srcset fallbacks', () => {
    document.body.innerHTML = `
      <img id="lazy" data-src="/lazy.jpg">
      <img id="srcset" srcset="/small.jpg 400w, /large.jpg 1200w">
    `;
    mockRect(document.getElementById('lazy') as HTMLImageElement, 500, 300);
    mockRect(document.getElementById('srcset') as HTMLImageElement, 500, 300);
    const result = extractPageImages(document, 'https://example.com/');
    expect(result.images.map((image) => image.url)).toEqual([
      'https://example.com/lazy.jpg',
      'https://example.com/small.jpg',
    ]);
  });
});

describe('findPageImage', () => {
  it('locates images by 1-based index or URL and rejects invalid locators', () => {
    document.body.innerHTML = `
      <img id="a" src="/a.jpg" alt="A">
      <img id="b" src="https://cdn.example.com/b.jpg" alt="B">
    `;
    mockRect(document.getElementById('a') as HTMLImageElement, 400, 300);
    mockRect(document.getElementById('b') as HTMLImageElement, 400, 300);

    expect(findPageImage(document, 'https://example.com/', { index: 2 })).toMatchObject({
      index: 2,
      url: 'https://cdn.example.com/b.jpg',
      alt: 'B',
    });
    expect(
      findPageImage(document, 'https://example.com/', {
        url: 'https://example.com/a.jpg',
      })
    ).toMatchObject({ index: 1, alt: 'A' });
    expect(findPageImage(document, 'https://example.com/', { index: 0 })).toBeNull();
    expect(findPageImage(document, 'https://example.com/', { index: 99 })).toBeNull();
    expect(
      findPageImage(document, 'https://example.com/', { url: '/missing.jpg' })
    ).toBeNull();
  });

  it('keeps data: URLs intact for inline images', () => {
    document.body.innerHTML = `<img id="inline" src="data:image/png;base64,AAAA">`;
    mockRect(document.getElementById('inline') as HTMLImageElement, 400, 300);
    const found = findPageImage(document, 'https://example.com/', { index: 1 });
    expect(found?.url).toBe('data:image/png;base64,AAAA');
  });
});

describe('resolveInlineImageDataUrl', () => {
  it('returns data URLs as-is and skips http URLs', async () => {
    await expect(resolveInlineImageDataUrl('data:image/png;base64,AAAA')).resolves.toBe(
      'data:image/png;base64,AAAA'
    );
    await expect(
      resolveInlineImageDataUrl('https://example.com/a.png')
    ).resolves.toBeUndefined();
  });
});
