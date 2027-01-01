import {
  DEEPSEEK_ORIGIN,
  type AppMessage,
  type BlockDelta,
  type ChatEvent,
  type Citation,
  type ReplyBlock,
} from '../types';
import {
  buildMessagesRequest,
  needsFilesBeta,
  type BuildRequestOptions,
} from './request';
import { readSse } from './sse';

export type DeepSeekErrorKind =
  | 'http'
  | 'stream'
  | 'network'
  | 'interrupted'
  | 'protocol'
  | 'no-key';

export class DeepSeekRequestError extends Error {
  readonly kind: DeepSeekErrorKind;
  readonly status?: number;

  constructor(message: string, kind: DeepSeekErrorKind, status?: number) {
    super(message);
    this.name = 'DeepSeekRequestError';
    this.kind = kind;
    this.status = status;
  }
}

/** 从 DeepSeek 风格的错误 JSON 中提取 `error.message`。 */
export function parseApiErrorMessage(body: unknown): string | null {
  if (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof (body as { error?: { message?: unknown } }).error?.message === 'string'
  ) {
    return (body as { error: { message: string } }).error.message;
  }
  return null;
}

async function readError(response: Response): Promise<DeepSeekRequestError> {
  const text = await response.text().catch(() => '');
  let message = text || response.statusText || '请求失败';
  try {
    const body: unknown = JSON.parse(text);
    message = parseApiErrorMessage(body) ?? message;
  } catch {
    // 非 JSON 错误体，直接使用文本
  }
  return new DeepSeekRequestError(message, 'http', response.status);
}

const VERIFY_TIMEOUT_MS = 15000;

export async function verifyApiKey(apiKey: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${DEEPSEEK_ORIGIN}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new DeepSeekRequestError('连接测试超时，请检查网络后重试', 'network');
    }
    throw new DeepSeekRequestError(
      error instanceof Error ? error.message : '网络请求失败',
      'network'
    );
  }

  if (!response.ok) {
    throw await readError(response);
  }
}

function normalizeDelta(delta: Record<string, unknown>): BlockDelta | null {
  switch (delta.type) {
    case 'text_delta':
      return { type: 'text_delta', text: String(delta.text ?? '') };
    case 'thinking_delta':
      return { type: 'thinking_delta', thinking: String(delta.thinking ?? '') };
    case 'signature_delta':
      return { type: 'signature_delta', signature: String(delta.signature ?? '') };
    case 'citations_delta': {
      const citation = delta.citation as Citation | undefined;
      return citation ? { type: 'citations_delta', citation } : null;
    }
    case 'input_json_delta':
      return { type: 'input_json_delta', partial_json: String(delta.partial_json ?? '') };
    default:
      return null;
  }
}

export async function* streamDeepSeekResponse(
  messages: AppMessage[],
  options: BuildRequestOptions,
  signal: AbortSignal,
  apiKey: string
): AsyncGenerator<ChatEvent> {
  if (!apiKey.trim()) {
    throw new DeepSeekRequestError('请先配置 DeepSeek API Key', 'no-key');
  }

  let response: Response;
  try {
    const body = buildMessagesRequest(messages, options);
    const headers: Record<string, string> = {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (needsFilesBeta(body)) {
      headers['anthropic-beta'] = 'files-api-2025-04-14';
    }
    response = await fetch(`${DEEPSEEK_ORIGIN}/anthropic/v1/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    throw new DeepSeekRequestError(
      error instanceof Error ? error.message : '网络请求失败',
      'network'
    );
  }

  if (!response.ok) {
    throw await readError(response);
  }

  const contentType = response.headers.get('Content-Type') ?? '';
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw new DeepSeekRequestError('服务端没有返回 SSE 流', 'protocol');
  }

  let done = false;
  for await (const sse of readSse(response.body)) {
    if (sse.event === 'ping') {
      continue;
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(sse.data) as Record<string, unknown>;
    } catch {
      if (sse.event === 'error') {
        throw new DeepSeekRequestError(sse.data || '流式响应错误', 'stream');
      }
      continue;
    }

    const streamError = parseApiErrorMessage(payload);
    if (streamError) {
      throw new DeepSeekRequestError(streamError, 'stream');
    }
    if (sse.event === 'error') {
      throw new DeepSeekRequestError(sse.data || '流式响应错误', 'stream');
    }

    const type = String(payload.type ?? sse.event);
    switch (type) {
      case 'message_start': {
        const message = payload.message as Record<string, unknown> | undefined;
        const usage =
          typeof message?.usage === 'object' && message.usage !== null
            ? (message.usage as Record<string, unknown>)
            : undefined;
        yield {
          type: 'start',
          messageId: typeof message?.id === 'string' ? message.id : undefined,
          model: typeof message?.model === 'string' ? message.model : undefined,
          ...(usage ? { usage } : {}),
        };
        break;
      }
      case 'content_block_start': {
        const index = Number(payload.index);
        const block = payload.content_block as ReplyBlock | undefined;
        if (Number.isInteger(index) && block && typeof block === 'object') {
          yield { type: 'block_start', index, block };
        }
        break;
      }
      case 'content_block_delta': {
        const index = Number(payload.index);
        const delta = normalizeDelta(
          (payload.delta ?? {}) as Record<string, unknown>
        );
        if (Number.isInteger(index) && delta) {
          yield { type: 'block_delta', index, delta };
        }
        break;
      }
      case 'content_block_stop': {
        const index = Number(payload.index);
        if (Number.isInteger(index)) {
          yield { type: 'block_stop', index };
        }
        break;
      }
      case 'message_delta': {
        const delta = (payload.delta ?? {}) as Record<string, unknown>;
        yield {
          type: 'message_delta',
          stopReason: typeof delta.stop_reason === 'string' ? delta.stop_reason : undefined,
          stopDetails: delta.stop_details,
          usage:
            typeof payload.usage === 'object' && payload.usage !== null
              ? (payload.usage as Record<string, unknown>)
              : undefined,
        };
        break;
      }
      case 'message_stop': {
        done = true;
        yield { type: 'done' };
        return;
      }
      default:
        break;
    }
  }

  if (!done) {
    throw new DeepSeekRequestError('响应在 message_stop 之前中断', 'interrupted');
  }
}
