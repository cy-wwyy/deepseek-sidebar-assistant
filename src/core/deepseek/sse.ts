export type SseEvent = {
  event: string;
  data: string;
};

function parseBlock(raw: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];

  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      data.push(value);
    }
  }

  if (data.length === 0) {
    return null;
  }
  return { event, data: data.join('\n') };
}

/** 解析 DeepSeek/Anthropic 风格的 SSE 流；不做业务判断。 */
export async function* readSse(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<SseEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const parsed = parseBlock(raw);
        if (parsed) {
          yield parsed;
        }
        boundary = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n');
    const tail = parseBlock(buffer);
    if (tail) {
      yield tail;
    }
  } finally {
    // 提前结束（例如收到 message_stop 或业务报错）时取消底层响应流，
    // 避免连接与解码缓冲一直保留到服务端关闭。
    try {
      await reader.cancel();
    } catch {
      // 流已关闭或取消失败，忽略
    }
    reader.releaseLock();
  }
}
