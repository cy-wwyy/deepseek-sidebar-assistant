/* @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractPageOutline,
  extractPageSection,
  extractVisiblePageContext,
  findOutlineHeading,
  sectionOutlineError,
} from '../src/lib/pageStructure';

function setRect(
  element: Element,
  rect: { top: number; bottom: number; left?: number; right?: number }
): void {
  const left = rect.left ?? 0;
  const right = rect.right ?? 800;
  const width = Math.max(0, right - left);
  const height = Math.max(0, rect.bottom - rect.top);
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: rect.top,
    top: rect.top,
    left,
    bottom: rect.bottom,
    right,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.title = '';
});

describe('extractPageOutline', () => {
  it('collects visible h1-h6 and aria headings in DOM order', () => {
    document.title = '文章标题';
    document.body.innerHTML = `
      <h1>一级标题</h1>
      <div role="heading" aria-level="3">ARIA 三级</div>
      <div role="heading">默认 ARIA 标题</div>
      <h2 hidden>隐藏标题</h2>
      <h2>  </h2>
      <h2>二级标题</h2>
    `;

    const outline = extractPageOutline(document, 'https://example.com/a');
    expect(outline.title).toBe('文章标题');
    expect(outline.url).toBe('https://example.com/a');
    expect(outline.headings).toEqual([
      { index: 1, level: 1, text: '一级标题' },
      { index: 2, level: 3, text: 'ARIA 三级' },
      { index: 3, level: 2, text: '默认 ARIA 标题' },
      { index: 4, level: 2, text: '二级标题' },
    ]);
    expect(outline.totalHeadings).toBe(4);
    expect(outline.truncated).toBe(false);
  });

  it('clamps ARIA heading levels above 6 and excludes hidden heading text', () => {
    document.body.innerHTML = `
      <div role="heading" aria-level="7">超深标题</div>
      <h2>标题<span aria-hidden="true">#</span><script>evil</script></h2>
    `;
    const outline = extractPageOutline(document, 'https://example.com');
    expect(outline.headings).toEqual([
      { index: 1, level: 6, text: '超深标题' },
      { index: 2, level: 2, text: '标题' },
    ]);
  });

  it('caps the returned heading list but keeps total count', () => {
    document.body.innerHTML = Array.from(
      { length: 130 },
      (_, index) => `<h2>标题 ${index}</h2>`
    ).join('');
    const outline = extractPageOutline(document, 'https://example.com');
    expect(outline.headings).toHaveLength(120);
    expect(outline.headings[0]?.index).toBe(1);
    expect(outline.headings[119]?.index).toBe(120);
    expect(outline.totalHeadings).toBe(130);
    expect(outline.truncated).toBe(true);
  });

  it('excludes navigation, footer, sidebar, and site-level header headings', () => {
    document.body.innerHTML = `
      <header><h1>站点名称</h1></header>
      <nav><h2>导航菜单</h2></nav>
      <main>
        <article>
          <header><h1>文章总标题</h1></header>
          <h2>第一节</h2>
          <h2>第二节</h2>
        </article>
      </main>
      <section><header><h2>卡片标题</h2></header><p>卡片正文</p></section>
      <div role="banner"><h2>横幅标题</h2></div>
      <aside><h2>侧栏推荐</h2></aside>
      <footer><h2>页脚链接</h2></footer>
    `;
    const outline = extractPageOutline(document, 'https://example.com');
    expect(outline.headings.map((heading) => heading.text)).toEqual([
      '文章总标题',
      '第一节',
      '第二节',
      '卡片标题',
    ]);
    expect(outline.headings.map((heading) => heading.index)).toEqual([
      1, 2, 3, 4,
    ]);
  });
});

describe('extractPageSection', () => {
  function setupArticle(): void {
    document.title = '章节测试';
    document.body.innerHTML = `
      <header><h1>站点页头</h1></header>
      <nav><h2>站点导航</h2></nav>
      <main>
        <article>
          <header><h1>文章总标题</h1></header>
          <p>开场段落。</p>
          <h2>第一节</h2>
          <p>第一段 <strong>强调内容</strong></p>
          <aside><p>文章内补充说明</p></aside>
          <pre>line1
line2</pre>
          <h3>小节</h3>
          <p>小节正文</p>
          <h2>第二节</h2>
          <p>第二段</p>
          <script>var hiddenText = "脚本内容";</script>
        </article>
      </main>
      <aside><h2>侧栏</h2><p>侧栏文字</p></aside>
      <footer><h2>页脚</h2><p>页脚文字</p></footer>
    `;
  }

  it('reads a section with its subsections until the next same-or-higher heading', () => {
    setupArticle();
    const result = extractPageSection(
      document,
      'https://example.com/article',
      2
    );
    expect(result.title).toBe('章节测试');
    expect(result.url).toBe('https://example.com/article');
    expect(result.section).toEqual({
      index: 2,
      level: 2,
      title: '第一节',
      ancestors: ['文章总标题'],
    });
    expect(result.text).toContain('第一节');
    expect(result.text).toContain('第一段 强调内容');
    expect(result.text).toContain('文章内补充说明');
    expect(result.text).toContain('line1\nline2');
    expect(result.text).toContain('小节');
    expect(result.text).toContain('小节正文');
    expect(result.text).not.toContain('第二段');
    expect(result.text).not.toContain('开场段落');
    expect(result.text).not.toContain('脚本内容');
    expect(result.text).not.toContain('站点导航');
  });

  it('stops a subsection at the next sibling heading and reports ancestors', () => {
    setupArticle();
    const result = extractPageSection(
      document,
      'https://example.com/article',
      3
    );
    expect(result.section).toEqual({
      index: 3,
      level: 3,
      title: '小节',
      ancestors: ['文章总标题', '第一节'],
    });
    expect(result.text).toContain('小节正文');
    expect(result.text).not.toContain('第一段');
    expect(result.text).not.toContain('文章内补充说明');
    expect(result.text).not.toContain('第二段');
  });

  it('reads the top-level section to the end of the article', () => {
    setupArticle();
    const result = extractPageSection(
      document,
      'https://example.com/article',
      1
    );
    expect(result.section).toEqual({
      index: 1,
      level: 1,
      title: '文章总标题',
    });
    expect(result.text).toContain('开场段落');
    expect(result.text).toContain('第二段');
    expect(result.text).not.toContain('页脚文字');
    expect(result.text).not.toContain('侧栏文字');
    expect(result.text).not.toContain('站点页头');
  });

  it('supports pages with only h2-h6 headings', () => {
    document.body.innerHTML = '<h2>一</h2><p>甲</p><h2>二</h2><p>乙</p>';
    const result = extractPageSection(document, 'https://example.com', 2);
    expect(result.section).toEqual({ index: 2, level: 2, title: '二' });
    expect(result.text).toContain('二');
    expect(result.text).toContain('乙');
    expect(result.text).not.toContain('甲');
  });

  it('rejects pages without headings and invalid section numbers', () => {
    document.body.innerHTML = '<main><p>没有标题的正文</p></main>';
    expect(() =>
      extractPageSection(document, 'https://example.com', 1)
    ).toThrow(/没有检测到可用的章节结构/);
    expect(() =>
      extractPageSection(document, 'https://example.com', 1)
    ).toThrow(/get_visible_page_context/);
    expect(() =>
      extractPageSection(document, 'https://example.com', 0)
    ).toThrow(/正整数/);
    document.body.innerHTML = '<h1>标题</h1><p>正文</p>';
    expect(() =>
      extractPageSection(document, 'https://example.com', 2)
    ).toThrow(/章节编号 2 不存在/);
    expect(() =>
      extractPageSection(document, 'https://example.com', 0)
    ).toThrow(/正整数/);
  });

  it('keeps inline text together and returns the full ancestor chain', () => {
    document.body.innerHTML = `
      <article>
        <h1>一</h1>
        <h2>二</h2>
        <h3>三</h3>
        <h4>四</h4>
        <h5>五</h5>
        Hello <a href="#x">world</a><br>more
      </article>
    `;
    const result = extractPageSection(document, 'https://example.com', 5);
    expect(result.section.ancestors).toEqual(['一', '二', '三', '四']);
    expect(result.text).toContain('五');
    expect(result.text).toContain('Hello world\nmore');
    expect(result.text).not.toContain('Hello\nworld');
  });

  it('excludes site footer text when no article or main root exists', () => {
    document.body.innerHTML = `
      <h2>章节</h2>
      <p>章节正文</p>
      <footer><p>页脚文字</p></footer>
    `;
    const result = extractPageSection(document, 'https://example.com', 1);
    expect(result.text).toContain('章节正文');
    expect(result.text).not.toContain('页脚文字');
  });

  it('ignores hidden text inside section headings', () => {
    document.body.innerHTML = `
      <article>
        <h2>标题<span aria-hidden="true">#</span><script>evil</script></h2>
        <p>正文</p>
      </article>
    `;
    const outline = extractPageOutline(document, 'https://example.com');
    expect(outline.headings[0]?.text).toBe('标题');
    const result = extractPageSection(document, 'https://example.com', 1);
    expect(result.section.title).toBe('标题');
    expect(result.text).not.toContain('evil');
    expect(result.text).not.toContain('#');
  });

  it('bounds sections correctly even when the outline is truncated', () => {
    document.body.innerHTML = Array.from(
      { length: 130 },
      (_, index) => `<h2>标题 ${index + 1}</h2><p>段落 ${index + 1}</p>`
    ).join('');
    expect(() =>
      extractPageSection(document, 'https://example.com', 121)
    ).toThrow(/1–120/);
    const result = extractPageSection(document, 'https://example.com', 120);
    expect(result.section.title).toBe('标题 120');
    expect(result.text).toContain('段落 120');
    expect(result.text).not.toContain('段落 121');
  });
});

describe('findOutlineHeading', () => {
  it('matches by index and title, and falls back to searching by title', () => {
    document.body.innerHTML = `
      <h1 id="title">总标题</h1>
      <h2 id="first">重复</h2>
      <p>甲</p>
      <h2 id="second">重复</h2>
      <p>乙</p>
    `;
    expect(findOutlineHeading(document, 1, '总标题')?.id).toBe('title');
    expect(findOutlineHeading(document, 2, '重复')?.id).toBe('first');
    expect(findOutlineHeading(document, 3, '重复')?.id).toBe('second');
    expect(findOutlineHeading(document, 99, '总标题')?.id).toBe('title');
    expect(findOutlineHeading(document, 1, '不存在')).toBeNull();
    expect(findOutlineHeading(document, 1, '   ')).toBeNull();
  });
});

describe('sectionOutlineError', () => {
  it('detects changed page URL and changed heading structure', () => {
    document.body.innerHTML = '<h1>总标题</h1><h2>第一节</h2><p>甲</p>';
    const initial = extractPageOutline(document, 'https://example.com/a');
    const snapshot = {
      url: 'https://example.com/a',
      headings: initial.headings,
    };
    expect(
      sectionOutlineError(
        document,
        'https://example.com/a#part',
        1,
        snapshot
      )
    ).toBeNull();
    expect(
      sectionOutlineError(document, 'https://example.com/b', 1, snapshot)
    ).toContain('当前页面已变化');
    document.body.innerHTML = '<h1>总标题</h1><h2>改名后的第一节</h2><p>甲</p>';
    expect(
      sectionOutlineError(document, 'https://example.com/a', 2, snapshot)
    ).toContain('页面结构已变化');
  });
});

describe('extractVisiblePageContext', () => {
  it('returns visible blocks, current section breadcrumb and scroll progress', () => {
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 300,
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 1200,
    });
    document.title = '阅读测试';
    document.body.innerHTML = `
      <h1 id="title">总标题</h1>
      <h2 id="section">第一节</h2>
      <p id="above">上方段落</p>
      <p id="visible">当前视口中的段落</p>
      <p id="below">下方段落</p>
      <script>var hidden = "脚本";</script>
    `;
    const rects: Record<string, { top: number; bottom: number }> = {
      title: { top: -280, bottom: -250 },
      section: { top: -20, bottom: 10 },
      above: { top: -10, bottom: 20 },
      visible: { top: 120, bottom: 180 },
      below: { top: 700, bottom: 760 },
    };
    for (const [id, rect] of Object.entries(rects)) {
      setRect(document.getElementById(id)!, rect);
    }

    const result = extractVisiblePageContext(document, 'https://example.com');
    expect(result.progress).toBe(50);
    expect(result.atTop).toBe(false);
    expect(result.atBottom).toBe(false);
    expect(result.currentSection).toEqual({
      level: 2,
      text: '第一节',
      ancestors: ['总标题'],
    });
    expect(result.visibleText).toContain('上方段落');
    expect(result.visibleText).toContain('当前视口中的段落');
    expect(result.visibleText).not.toContain('下方段落');
    expect(result.visibleText).not.toContain('脚本');
  });

  it('skips fixed/sticky blocks and handles pages without headings', () => {
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 600,
    });
    document.body.innerHTML = `
      <div id="nav" style="position: fixed"><p>固定导航</p></div>
      <p id="content">正文内容</p>
    `;
    setRect(document.getElementById('nav')!, { top: 0, bottom: 40 });
    setRect(document.getElementById('content')!, { top: 80, bottom: 120 });

    const result = extractVisiblePageContext(document, 'https://example.com');
    expect(result.currentSection).toBeUndefined();
    expect(result.progress).toBe(100);
    expect(result.atBottom).toBe(true);
    expect(result.visibleText).toBe('正文内容');
    expect(result.visibleText).not.toContain('固定导航');
  });
});
