/* @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from 'vitest';
import { extractSelectionContext } from '../src/lib/selectionContext';

function findTextNode(root: Element, needle: string): Text {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    if ((current.textContent ?? '').includes(needle)) {
      return current as Text;
    }
    current = walker.nextNode();
  }
  throw new Error(`Text not found: ${needle}`);
}

function selectText(needle: string, root: Element = document.body): Range {
  const node = findTextNode(root, needle);
  const index = node.data.indexOf(needle);
  const range = document.createRange();
  range.setStart(node, index);
  range.setEnd(node, index + needle.length);
  return range;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('extractSelectionContext', () => {
  it('collects surrounding prose without including the selected text in context', () => {
    document.body.innerHTML = `
      <p>Intro paragraph before.</p>
      <p id="target">The quick brown fox jumps over the lazy dog.</p>
      <p>Following paragraph after.</p>
    `;
    const target = document.getElementById('target') as HTMLElement;
    const range = selectText('quick brown', target);
    const context = extractSelectionContext(range, 200);

    expect(context.inCodeBlock).toBe(false);
    expect(context.before).toContain('Intro paragraph before.');
    expect(context.before).toContain('The');
    expect(context.before).not.toContain('quick brown');
    expect(context.after).toContain('fox jumps over the lazy dog.');
    expect(context.after).toContain('Following paragraph after.');
    expect(context.after).not.toContain('quick brown');
  });

  it('keeps code block formatting and marks code selections', () => {
    document.body.innerHTML = `
      <pre id="code"><code>def check(a):
    if a &gt; 10:
        return True
    return False</code></pre>
    `;
    const code = document.getElementById('code') as HTMLElement;
    const range = selectText('if a > 10:', code);
    const context = extractSelectionContext(range, 300);

    expect(context.inCodeBlock).toBe(true);
    expect(context.before).toContain('def check(a):');
    expect(context.before).not.toContain('if a > 10:');
    expect(context.after).toContain('return True');
    expect(context.after).toContain('return False');
    expect(context.after).not.toContain('if a > 10:');
    expect(context.after).toContain('\n');
  });

  it('restores line breaks from highlighters that separate lines with <br>', () => {
    document.body.innerHTML = `
      <pre><code><span class="line">first line<br></span><span class="line">second line<br></span><span class="line">third line<br></span><span class="line">fourth line<br></span></code></pre>
    `;
    const code = document.querySelector('pre') as HTMLElement;
    const range = selectText('third line', code);
    const context = extractSelectionContext(range, 200);

    expect(context.before).toContain('first line');
    expect(context.before).toContain('second line');
    expect(context.before).toContain('\n');
    expect(context.after).toContain('fourth line');
    expect(context.before).not.toContain('third line');
    expect(context.after).not.toContain('third line');
  });

  it('includes adjacent blocks when the selection spans a whole paragraph', () => {
    document.body.innerHTML = `
      <p>Previous paragraph.</p>
      <p id="target">Target paragraph.</p>
      <p>Next paragraph.</p>
    `;
    const target = document.getElementById('target') as HTMLElement;
    const range = selectText('Target paragraph.', target);
    const context = extractSelectionContext(range, 200);

    expect(context.before).toContain('Previous paragraph.');
    expect(context.before).not.toContain('Target paragraph.');
    expect(context.after).toContain('Next paragraph.');
    expect(context.after).not.toContain('Target paragraph.');
  });

  it('skips hidden siblings and respects the per-side character limit', () => {
    document.body.innerHTML = `
      <p hidden>TOP SECRET HIDDEN</p>
      <p>Visible previous paragraph.</p>
      <p id="target"><span>needle</span> is here.</p>
    `;
    const target = document.getElementById('target') as HTMLElement;
    const range = selectText('needle', target);
    const context = extractSelectionContext(range, 100);

    expect(context.before).not.toContain('TOP SECRET');
    expect(context.before).toContain('Visible previous paragraph.');
    expect(context.after).toContain('is here.');
  });

  it('truncates long context on both sides and marks the cut', () => {
    const longBefore = 'alpha '.repeat(40);
    const longAfter = ' omega'.repeat(40);
    document.body.innerHTML = `<p id="target">${longBefore}<span>needle</span>${longAfter}</p>`;
    const target = document.getElementById('target') as HTMLElement;
    const range = selectText('needle', target);
    const context = extractSelectionContext(range, 100);

    expect(context.before.length).toBeLessThanOrEqual(100);
    expect(context.after.length).toBeLessThanOrEqual(100);
    expect(context.before.startsWith('…')).toBe(true);
    expect(context.after.endsWith('…')).toBe(true);
    expect(context.before).not.toContain('needle');
    expect(context.after).not.toContain('needle');
  });

  it('returns no context when disabled and still reports code blocks', () => {
    document.body.innerHTML = '<pre><code>const x = 1;</code></pre>';
    const range = selectText('const x = 1;');
    const context = extractSelectionContext(range, 0);

    expect(context.before).toBe('');
    expect(context.after).toBe('');
    expect(context.inCodeBlock).toBe(true);
  });
});
