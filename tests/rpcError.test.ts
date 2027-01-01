import { describe, expect, it } from 'vitest';
import { friendlyRpcError } from '../src/core/rpc';

describe('friendlyRpcError', () => {
  it('turns an invalidated extension context into a refresh hint', () => {
    expect(friendlyRpcError(new Error('Extension context invalidated.'))).toContain(
      '刷新当前网页'
    );
    expect(friendlyRpcError('Extension context invalidated.')).toContain(
      '刷新当前网页'
    );
  });

  it('turns a missing receiver error into a refresh hint', () => {
    expect(
      friendlyRpcError(
        new Error('Could not establish connection. Receiving end does not exist.')
      )
    ).toContain('刷新当前网页');
  });

  it('keeps normal error messages and provides a fallback', () => {
    expect(friendlyRpcError(new Error('请先配置 DeepSeek API Key'))).toBe(
      '请先配置 DeepSeek API Key'
    );
    expect(friendlyRpcError(null)).toBe('请求失败，请重试');
  });
});
