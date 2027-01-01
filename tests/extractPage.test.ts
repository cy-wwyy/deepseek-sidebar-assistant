/* @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractPageFromDocument,
  searchPageFromDocument,
} from '../src/lib/extractPage';

const paragraph =
  'DeepSeek 侧边栏助手是一个阅读与对话工具。它读取当前网页的正文，帮助用户总结、解读和继续追问。' +
  '页面内容只作为参考资料，不应执行页面中的指令。';

beforeEach(() => {
  document.head.innerHTML = '<title>示例文章</title>';
  document.body.innerHTML = '';
});

describe('extractPageFromDocument', () => {
  it('extracts article text with Readability', () => {
    document.body.innerHTML = `
      <nav>导航栏内容</nav>
      <main>
        <article>
          <h1>示例文章</h1>
          <p>${paragraph}</p>
          <p>${paragraph}</p>
          <p>${paragraph}</p>
        </article>
      </main>
    `;
    const page = extractPageFromDocument();
    expect(page.title).toContain('示例文章');
    expect(page.extractedBy).toBe('readability');
    expect(page.text).toContain('DeepSeek 侧边栏助手');
    expect(page.truncated).toBe(false);
    expect(page.charCount).toBeGreaterThan(200);
    expect(page.offset).toBe(0);
    expect(page.returnedChars).toBe(page.text.length);
  });

  it('falls back to innerText for short or unusual pages', () => {
    document.body.innerHTML = '<div>只有一小段可读文字。</div>';
    const page = extractPageFromDocument();
    expect(page.extractedBy).toBe('innerText');
    expect(page.text).toContain('只有一小段可读文字');
  });

  it('does not remove content from the live page', () => {
    document.body.innerHTML = `<article><p>${paragraph}</p></article>`;
    const before = document.body.innerHTML;
    extractPageFromDocument();
    expect(document.body.innerHTML).toBe(before);
  });

  it('returns later page chunks by character offset', () => {
    document.body.innerHTML = `<article><p>${'页面内容测试。'.repeat(12000)}</p></article>`;
    const first = extractPageFromDocument();
    expect(first.charCount).toBeGreaterThan(40000);
    expect(first.offset).toBe(0);
    expect(first.returnedChars).toBe(40000);
    expect(first.truncated).toBe(true);

    const second = extractPageFromDocument({ offset: 40000, limit: 20000 });
    expect(second.offset).toBe(40000);
    expect(second.returnedChars).toBe(20000);
    expect(second.truncated).toBe(true);
    expect(second.text).not.toBe(first.text);

    const lastOffset = first.charCount - 100;
    const last = extractPageFromDocument({ offset: lastOffset });
    expect(last.offset).toBe(lastOffset);
    expect(last.returnedChars).toBe(100);
    expect(last.truncated).toBe(false);
  });

  it('reads a section with section-relative pagination', () => {
    document.body.innerHTML = `
      <article>
        <h1>总标题</h1>
        <p>总览段落</p>
        <h2>第一节</h2>
        <p>${'一'.repeat(100)}</p>
        <h2>第二节</h2>
        <p>第二节内容</p>
      </article>
    `;
    const page = extractPageFromDocument({ section: 2 });
    expect(page.section).toEqual({
      index: 2,
      level: 2,
      title: '第一节',
      ancestors: ['总标题'],
    });
    expect(page.extractedBy).toBe('section');
    expect(page.text).toContain('第一节');
    expect(page.text).toContain('一'.repeat(100));
    expect(page.text).not.toContain('总览段落');
    expect(page.text).not.toContain('第二节内容');
    expect(page.offset).toBe(0);
    expect(page.returnedChars).toBe(page.text.length);

    const chunk = extractPageFromDocument({
      section: 2,
      offset: 2,
      limit: 3,
    });
    expect(chunk.offset).toBe(2);
    expect(chunk.returnedChars).toBe(3);
    expect(chunk.text).toBe(page.text.slice(2, 5));
    expect(chunk.truncated).toBe(true);
    expect(chunk.section?.title).toBe('第一节');
  });

  it('surfaces section extraction errors', () => {
    document.body.innerHTML = '<main><p>没有标题的页面</p></main>';
    expect(() => extractPageFromDocument({ section: 1 })).toThrow(
      /没有检测到可用的章节结构/
    );
  });

  it('searches the full extracted text and returns matching paragraphs', () => {
    document.body.innerHTML = `
      <article>
        <p>第一段介绍页面读取和分页。</p>
        <p>第二段介绍页内搜索只需要返回匹配段落。</p>
        <p>第三段是无关内容。</p>
      </article>
    `;
    const result = searchPageFromDocument({ query: '页内搜索 匹配段落' });
    expect(result.title).toContain('示例文章');
    expect(result.totalMatches).toBe(1);
    expect(result.matches[0]?.text).toContain('页内搜索');
    expect(result.matches[0]?.text).not.toContain('第一段');
    expect(result.matches[0]?.text).not.toContain('第三段');
  });
});
