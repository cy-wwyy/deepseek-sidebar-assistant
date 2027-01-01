/* @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findTextRange,
  locateTextInDocument,
  revealElementInDocument,
} from '../src/lib/pageLocate';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('findTextRange', () => {
  it('finds text case-insensitively across inline nodes and collapses whitespace', () => {
    document.body.innerHTML = `
      <p>Intro <strong>Hello</strong>
        <em>World</em> again</p>
    `;
    const range = findTextRange(document, 'hello world');
    expect(range).not.toBeNull();
    expect(range?.toString().replace(/\s+/g, ' ').trim().toLowerCase()).toBe(
      'hello world'
    );
  });

  it('keeps indices aligned when lowercasing expands a character', () => {
    document.body.innerHTML = '<p>İstanbul 城市</p>';
    const range = findTextRange(document, 'İstanbul');
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('İstanbul');
  });

  it('ignores script/style/aria-hidden content and returns null when absent', () => {
    document.body.innerHTML = `
      <script>secret token</script>
      <div aria-hidden="true">secret token</div>
      <p>Visible token</p>
    `;
    const range = findTextRange(document, 'secret token');
    expect(range).toBeNull();
    expect(findTextRange(document, 'visible token')).not.toBeNull();
    expect(findTextRange(document, 'missing')).toBeNull();
  });
});

describe('locateTextInDocument', () => {
  it('highlights and scrolls to the matched text when supported', () => {
    document.body.innerHTML = '<p id="p">定位目标句子在这里</p>';
    const scrollIntoView = vi.fn();
    document.getElementById('p')!.scrollIntoView = scrollIntoView;
    const set = vi.fn();
    const del = vi.fn();
    class FakeHighlight {
      constructor(public ranges: Range[]) {}
    }
    vi.stubGlobal('CSS', { highlights: { set, delete: del } });
    vi.stubGlobal('Highlight', FakeHighlight);

    const result = locateTextInDocument(document, '定位目标句子');
    expect(result).toEqual({ found: true });
    expect(del).toHaveBeenCalledWith('ds-locate');
    expect(set).toHaveBeenCalledWith('ds-locate', expect.any(FakeHighlight));
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'center', behavior: 'smooth' })
    );
    vi.unstubAllGlobals();
  });

  it('does not inject highlight styles when Highlight API is unavailable', () => {
    document.head
      .querySelectorAll('style[data-ds-locate-style]')
      .forEach((node) => node.remove());
    document.body.innerHTML = '<p id="p">目标文字</p>';
    const scrollIntoView = vi.fn();
    document.getElementById('p')!.scrollIntoView = scrollIntoView;
    vi.stubGlobal('CSS', undefined);
    vi.stubGlobal('Highlight', undefined);

    const result = locateTextInDocument(document, '目标文字');
    expect(result).toEqual({ found: true });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(
      document.head.querySelector('style[data-ds-locate-style]')
    ).toBeNull();
    vi.unstubAllGlobals();
  });

  it('returns found false without scrolling when text is missing', () => {
    document.body.innerHTML = '<p>只有这些文字</p>';
    const result = locateTextInDocument(document, '不存在');
    expect(result).toEqual({ found: false });
  });
});

describe('revealElementInDocument', () => {
  it('scrolls a heading into view and highlights its contents', () => {
    document.body.innerHTML = '<h2 id="heading">目标章节</h2>';
    const heading = document.getElementById('heading')!;
    const scrollIntoView = vi.fn();
    heading.scrollIntoView = scrollIntoView;
    const set = vi.fn();
    const del = vi.fn();
    class FakeHighlight {
      constructor(public ranges: Range[]) {}
    }
    vi.stubGlobal('CSS', { highlights: { set, delete: del } });
    vi.stubGlobal('Highlight', FakeHighlight);

    revealElementInDocument(document, heading);
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'center', behavior: 'smooth' })
    );
    expect(set).toHaveBeenCalledWith('ds-locate', expect.any(FakeHighlight));
    vi.unstubAllGlobals();
  });
});
