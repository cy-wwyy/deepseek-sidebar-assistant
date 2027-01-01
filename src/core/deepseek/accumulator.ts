import type { BlockDelta, ReplyBlock } from '../types';

/** 把流式增量应用到内容块，返回更新后的块（不修改原对象）。 */
export function applyBlockDelta(
  block: ReplyBlock,
  delta: BlockDelta
): ReplyBlock {
  if (delta.type === 'text_delta' && block.type === 'text') {
    return { ...block, text: block.text + delta.text };
  }
  if (delta.type === 'thinking_delta' && block.type === 'thinking') {
    return { ...block, thinking: block.thinking + delta.thinking };
  }
  if (delta.type === 'signature_delta' && block.type === 'thinking') {
    return {
      ...block,
      signature: (block.signature ?? '') + delta.signature,
    };
  }
  if (delta.type === 'citations_delta' && block.type === 'text') {
    return {
      ...block,
      citations: [...(block.citations ?? []), delta.citation],
    };
  }
  return block;
}

/** 缺少 content_block_start 时的兜底块类型。 */
export function createFallbackBlock(delta: BlockDelta): ReplyBlock {
  return delta.type === 'thinking_delta' || delta.type === 'signature_delta'
    ? { type: 'thinking', thinking: '' }
    : { type: 'text', text: '' };
}
