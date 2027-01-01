import { describe, expect, it } from 'vitest';
import {
  addUsage,
  createUsageAccumulator,
  formatTokenUsage,
  formatUsageDetails,
  hasUsage,
  mergeUsageSnapshot,
  normalizeUsage,
} from '../src/core/usage';

describe('usage helpers', () => {
  it('normalizes Anthropic usage fields and common aliases', () => {
    expect(
      normalizeUsage({
        input_tokens: 1200,
        output_tokens: 80,
        cache_creation_input_tokens: 30,
        cache_read_input_tokens: 900,
      })
    ).toEqual({
      inputTokens: 1200,
      outputTokens: 80,
      cacheCreationInputTokens: 30,
      cacheReadInputTokens: 900,
    });
    expect(
      normalizeUsage({
        prompt_tokens: 50,
        completion_tokens: 10,
        prompt_cache_hit_tokens: 20,
      })
    ).toEqual({
      inputTokens: 50,
      outputTokens: 10,
      cacheReadInputTokens: 20,
    });
    expect(
      normalizeUsage({ inputTokens: 5, outputTokens: 6 })
    ).toEqual({ inputTokens: 5, outputTokens: 6 });
    expect(normalizeUsage({})).toBeNull();
    expect(normalizeUsage(null)).toBeNull();
    expect(normalizeUsage({ input_tokens: -1, output_tokens: 'x' })).toBeNull();
  });

  it('merges cumulative snapshots within a round and sums across rounds', () => {
    const first =
      normalizeUsage({ input_tokens: 100, output_tokens: 1 }) ?? undefined;
    const merged = mergeUsageSnapshot(first, {
      outputTokens: 25,
    });
    expect(merged).toEqual({ inputTokens: 100, outputTokens: 25 });
    expect(mergeUsageSnapshot(merged, null)).toEqual(merged);
    expect(mergeUsageSnapshot(undefined, null)).toBeUndefined();
    expect(addUsage(merged, { inputTokens: 150, outputTokens: 30 })).toEqual({
      inputTokens: 250,
      outputTokens: 55,
    });
    expect(hasUsage({})).toBe(false);
    expect(hasUsage({ inputTokens: 0 })).toBe(true);
  });

  it('accumulates multi-round streaming usage', () => {
    const accumulator = createUsageAccumulator();
    expect(accumulator.merge({ input_tokens: 100, output_tokens: 1 })).toEqual({
      inputTokens: 100,
      outputTokens: 1,
    });
    expect(accumulator.merge({ output_tokens: 20 })).toEqual({
      inputTokens: 100,
      outputTokens: 20,
    });
    accumulator.foldRound();
    expect(accumulator.total()).toEqual({ inputTokens: 100, outputTokens: 20 });
    accumulator.merge({ input_tokens: 150, output_tokens: 2 });
    expect(accumulator.merge({ output_tokens: 30 })).toEqual({
      inputTokens: 250,
      outputTokens: 50,
    });
    expect(accumulator.finish()).toEqual({
      inputTokens: 250,
      outputTokens: 50,
    });
    expect(accumulator.finish()).toEqual({
      inputTokens: 250,
      outputTokens: 50,
    });
    expect(accumulator.total()).toEqual({ inputTokens: 250, outputTokens: 50 });
  });

  it('formats compact usage text and detailed tooltips', () => {
    const usage = {
      inputTokens: 12345,
      outputTokens: 678,
      cacheReadInputTokens: 900,
    };
    expect(formatTokenUsage(usage)).toBe('输入 12,345 · 输出 678 tokens');
    expect(formatUsageDetails(usage)).toBe(
      '输入 12,345 tokens · 输出 678 tokens · 缓存命中 900 tokens'
    );
    expect(formatTokenUsage(undefined)).toBeNull();
    expect(formatUsageDetails(undefined)).toBeNull();
    expect(
      formatTokenUsage({ cacheCreationInputTokens: 12, cacheReadInputTokens: 3 })
    ).toBe('缓存写入 12 tokens · 缓存命中 3 tokens');
  });
});
