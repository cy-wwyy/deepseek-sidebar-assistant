import { describe, expect, it } from 'vitest';
import { readSse } from '../src/core/deepseek/sse';

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('readSse', () => {
  it('parses events split across chunks and ignores comments', async () => {
    const stream = streamOf([
      ': keepalive\n\n',
      'event: message_start\nda',
      'ta: {"type":"message_start"}\n\n',
      'event: ping\r\ndata: {}\r\n\r\n',
      'data: line-1\ndata: line-2\n\n',
    ]);
    const events = [];
    for await (const event of readSse(stream)) {
      events.push(event);
    }

    expect(events).toEqual([
      { event: 'message_start', data: '{"type":"message_start"}' },
      { event: 'ping', data: '{}' },
      { event: 'message', data: 'line-1\nline-2' },
    ]);
  });

  it('flushes a final block without a trailing blank line', async () => {
    const stream = streamOf(['event: error\ndata: {"error":{"message":"bad"}}']);
    const events = [];
    for await (const event of readSse(stream)) {
      events.push(event);
    }
    expect(events).toEqual([
      { event: 'error', data: '{"error":{"message":"bad"}}' },
    ]);
  });
});
