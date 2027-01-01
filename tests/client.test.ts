import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
} from '../src/core/deepseek/client';
import type { ChatEvent } from '../src/core/types';

const sse = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"m1","model":"deepseek-flash","usage":{"input_tokens":12,"output_tokens":1}}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先分析"}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"你好"}}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
].join('\n');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('streamDeepSeekResponse', () => {
  it('normalizes Anthropic SSE events into text/thinking events', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      )
    );

    const events: ChatEvent[] = [];
    for await (const event of streamDeepSeekResponse(
      [
        {
          id: 'u1',
          role: 'user',
          content: '你好',
          blocks: [],
          createdAt: 1,
        },
      ],
      { thinking: true, search: false },
      new AbortController().signal,
      'sk-test'
    )) {
      events.push(event);
    }

    expect(events.map((event) => event.type)).toEqual([
      'start',
      'block_start',
      'block_delta',
      'block_stop',
      'block_start',
      'block_delta',
      'message_delta',
      'done',
    ]);
    expect(events).toContainEqual({
      type: 'start',
      messageId: 'm1',
      model: 'deepseek-flash',
      usage: { input_tokens: 12, output_tokens: 1 },
    });
    expect(events).toContainEqual({
      type: 'block_delta',
      index: 1,
      delta: { type: 'text_delta', text: '你好' },
    });

    const fetchMock = vi.mocked(fetch);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('sk-test');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.model).toBe('deepseek-flash');
    expect(body.stream).toBe(true);
  });

  it('throws a readable error for a non-2xx response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const stream = streamDeepSeekResponse(
      [],
      { thinking: false, search: false },
      new AbortController().signal,
      'sk-bad'
    );

    await expect(stream.next()).rejects.toMatchObject({
      message: 'invalid api key',
      status: 401,
      kind: 'http',
    } satisfies Partial<DeepSeekRequestError>);
  });
});
