import { describe, expect, it } from 'vitest';
import {
  applyBlockDelta,
  createFallbackBlock,
} from '../src/core/deepseek/accumulator';
import type { ReplyBlock } from '../src/core/types';

describe('applyBlockDelta', () => {
  it('appends text, thinking, signature and citations deltas without mutating input', () => {
    const text: ReplyBlock = { type: 'text', text: '你' };
    const nextText = applyBlockDelta(text, { type: 'text_delta', text: '好' });
    expect(nextText).toEqual({ type: 'text', text: '你好' });
    expect(text).toEqual({ type: 'text', text: '你' });

    const thinking: ReplyBlock = {
      type: 'thinking',
      thinking: '先',
      signature: 'sig',
    };
    const nextThinking = applyBlockDelta(thinking, {
      type: 'thinking_delta',
      thinking: '想',
    });
    expect(nextThinking).toEqual({
      type: 'thinking',
      thinking: '先想',
      signature: 'sig',
    });
    const signed = applyBlockDelta(nextThinking, {
      type: 'signature_delta',
      signature: '2',
    });
    expect(signed).toEqual({
      type: 'thinking',
      thinking: '先想',
      signature: 'sig2',
    });

    const citation = {
      type: 'web_search_result_location',
      url: 'https://example.com',
      title: 'Example',
      cited_text: 'x',
    };
    const cited = applyBlockDelta(
      { type: 'text', text: 'a' },
      { type: 'citations_delta', citation }
    );
    expect(cited).toEqual({ type: 'text', text: 'a', citations: [citation] });
  });

  it('ignores deltas that do not match the block type', () => {
    const text: ReplyBlock = { type: 'text', text: 'a' };
    expect(
      applyBlockDelta(text, { type: 'thinking_delta', thinking: 'b' })
    ).toBe(text);
    expect(
      applyBlockDelta(text, { type: 'input_json_delta', partial_json: '{}' })
    ).toBe(text);
  });
});

describe('createFallbackBlock', () => {
  it('creates thinking or text blocks for missing content_block_start', () => {
    expect(
      createFallbackBlock({ type: 'thinking_delta', thinking: '' })
    ).toEqual({ type: 'thinking', thinking: '' });
    expect(
      createFallbackBlock({ type: 'signature_delta', signature: '' })
    ).toEqual({ type: 'thinking', thinking: '' });
    expect(createFallbackBlock({ type: 'text_delta', text: '' })).toEqual({
      type: 'text',
      text: '',
    });
    expect(
      createFallbackBlock({
        type: 'citations_delta',
        citation: {
          type: 'web_search_result_location',
          url: 'https://example.com',
          title: null,
          cited_text: '',
        },
      })
    ).toEqual({ type: 'text', text: '' });
  });
});
